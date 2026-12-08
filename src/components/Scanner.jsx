import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchScanner, connectLivePrices } from '../lib/api';
const API = import.meta.env.VITE_API_URL || '';
function Badge({ children, tone }) {
  const c = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    amber: 'bg-[#FEF9E7] text-[#8A6D1B] border-[#F3D97A]/60',
    gray: 'bg-[#FBF9F6] text-zinc-500 border-[#EDE6D6]',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-1 text-[11px] font-bold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
}
const ALLOWED = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'GBPUSD', 'EURUSD', 'AUDUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const CACHE_KEY = 'smc-scanner-cache-v4'; const ALERT_KEY = 'smc-alert-history-v2'; const ALERT_TTL_MS = 24 * 60 * 60 * 1000;
function fmt(symbol, price) { if (price === null || price === undefined || isNaN(Number(price))) return '—'; return Number(price).toFixed(DECIMALS[symbol] ?? 2); }
function gradeFromScore20(score20) { const s = Number(score20 ?? 0); if (s >= 18) return 'A+'; if (s >= 15) return 'A'; if (s >= 12) return 'B'; return 'C'; }
function pickReason(d) { return d?.aiExplanation || d?.alertReason || d?.reasoningFor || d?.reason || ''; }
function isPendingStatus(st) { return String(st || '').toUpperCase().startsWith('PENDING_'); }
function isGeminiOffReason(d) { return /gemini\s+off/i.test(pickReason(d) || ''); }
function parseSMC(d) {
  const raw = d.geminiSMC || d.smc || {}; const byTitle = {};
  if (Array.isArray(raw)) raw.forEach(s => { if (s?.title) byTitle[s.title] = s.items || []; });
  else if (raw && typeof raw === 'object') { if (raw.liquidity) byTitle['Liquidity'] = [{ label: raw.liquidity.swept || raw.liquidity.label || '', ok: !!raw.liquidity.liquiditySwept }]; if (raw.structure) byTitle['Market Structure'] = [{ label: raw.structure.type || raw.structure, ok: true }]; }
  return byTitle;
}
function shortLiquidity(d) {
  const byTitle = parseSMC(d); const liq = byTitle['Liquidity'] || []; const ok = liq.find(i => i?.ok);
  const label = ok?.label || liq[0]?.label || d.liquidityLabel || d.liquidity?.swept || d.liquidity?.sweep || '';
  if (/buy/i.test(label)) return 'Buy Sweep'; if (/sell/i.test(label)) return 'Sell Sweep'; if (label && label !== '—') return label;
  const sr = d.liquidity?.sweepReversal || d.geminiSMC?.sweepReversal; if (sr?.isReversal) return sr.type; return '—';
}
function signalSideFrom(d) {
  const v = String(d?.side || d?.direction || d?.finalDecision || d?.bias || d?.htfBias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long')) return 'LONG'; if (v.includes('sell') || v.includes('bear') || v.includes('short')) return 'SHORT'; return null;
}
function lifecycleOf(d) {
  const st = String(d.validatedStatus || d.status || '').toUpperCase();
  if (isPendingStatus(st)) return 'LIVE';
  if (d._movedToInvalidated) return 'PREVIOUSLY_INVALIDATED';
  if (d.lifecycle === 'CLOSED') return 'PREVIOUSLY_INVALIDATED';
  if (d.lifecycle) return d.lifecycle;
  return 'LIVE';
}
function loadLocalAlerts() {
  try { const raw = JSON.parse(localStorage.getItem(ALERT_KEY) || '[]'); if (!Array.isArray(raw)) return []; const now = Date.now(); const fresh = raw.filter(a => { const t = new Date(a.savedAt || a.time || 0).getTime(); return now - t < ALERT_TTL_MS; }); if (fresh.length !== raw.length) localStorage.setItem(ALERT_KEY, JSON.stringify(fresh)); return fresh; } catch { return []; }
}
function saveLocalAlerts(list) { try { localStorage.setItem(ALERT_KEY, JSON.stringify(list.slice(0, 100))); } catch {} }
function mergeAlerts(local, remote) {
  const map = new Map();
  [...(remote || []), ...(local || [])].forEach(a => { const key = `${a.symbol}-${a.entry ?? ''}-${a.alertType || ''}-${a.validatedStatus || a.status || ''}-${a.prevStatus || ''}`; if (!map.has(key)) map.set(key, { ...a, savedAt: a.savedAt || a.time || new Date().toISOString() }); });
  return [...map.values()].sort((a, b) => new Date(b.savedAt || b.time) - new Date(a.savedAt || a.time)).slice(0, 100);
}
function mapRow(d) {
  const mtf = d.geminiMTF || d.mtf || {}; const byTitle = parseSMC(d); const eng = d.engineProposal || {};
  // INTEGRATED PATCH — ONLY CHANGE IN THIS FILE:
  // Was: ... || !!d.geminiError
  // Bug: signalEngine sends geminiError even on success (retry / fallback warning from gemini.js),
  // so Scanner treated answered Gemini as pending -> geminiDisplay = null -> — *
  // Live page doesn't use this check, so it showed Gemini correctly.
  // Now: trust backend's explicit flag d.isGeminiPending. True pending still shows — * correctly.
  const isGeminiPending = d.isGeminiPending === true;
  const isGeminiOff = isGeminiOffReason(d);
  // FIX v4.8-minimal: KEEP old score logic exactly — score is never null, rows can never disappear.
  const engineScore20 = d.engineScore20 ?? d.engineProposal?.score20 ?? null;
  const geminiScore = d.score20 ?? d.score?.total ?? null; const score = geminiScore ?? 0;
  // ADD ONLY — display-only, never used for score / grade / filter / alerts:
  // If new backend is running, it sends geminiScore20 / engineScore20. If old backend, fall back safely.
  // When Gemini pending + new backend: geminiDisplay = null -> shows — . When old backend: geminiDisplay = null too, shows —, but `score` above still shows Engine so row stays.
  const geminiDisplay = d.geminiScore20 ?? (isGeminiPending ? null : geminiScore);
  const engineDisplay = engineScore20;
  const biasRaw = d.bias || d.htfBias || mtf['4H']?.direction || mtf['4H']?.trend || mtf['1H']?.direction || mtf.trend || d.direction || eng.direction || 'Neutral';
  const side = signalSideFrom(d) || (eng.direction ? signalSideFrom({ direction: eng.direction }) : null);
  const direction = side === 'LONG' ? 'BUY' : side === 'SHORT' ? 'SELL' : d.direction;
  const structItems = byTitle['Market Structure'] || [];
  const structure1H = mtf['1H']?.structure || structItems.find(i => i?.ok)?.label || structItems[0]?.label || d.structure1H || d.structure?.type || '—';
  const zoneObj = d.activeZone || d.reactionZones?.[0] || eng.marketLocations?.activeZone || eng.reactionZones?.[0] || null; const statusRaw = d.validatedStatus || d.status || 'TESTING';
  const isPending = isPendingStatus(statusRaw) || !!d.isPending;
  const displayStatus = isPending ? String(statusRaw).toUpperCase() : (isGeminiPending ? 'TESTING*' : statusRaw);
  const pa = d.priceAction || {};
  const paTrigger = pa.engulfing?.type || pa.rejection?.type || (pa.followThrough?.confirmed ? `${pa.followThrough.direction} follow-through` : null) || (pa.failedBreakout?.detected ? `Failed break ${pa.failedBreakout.direction}` : null) || '—';
  const marketRegime = d.regime?.regime || '—';
  return { symbol: d.symbol, price: d.price ?? d.currentPrice, paTrigger, marketRegime, side, direction, bias4H: /bull/i.test(biasRaw) ? 'UPTREND' : /bear/i.test(biasRaw) ? 'DOWNTREND' : 'NEUTRAL', structure1H, liquidity: shortLiquidity(d), liquidityFull: byTitle['Liquidity']?.map(i => i.label).join(' • ') || d.liquidityLabel || d.liquidity?.swept || '—', zone: zoneObj ? `${zoneObj.name || zoneObj.type || 'Zone'}${zoneObj.id ? ` (${zoneObj.id})` : ''}${zoneObj.low != null ? ` ${fmt(d.symbol, zoneObj.low)}-${fmt(d.symbol, zoneObj.high)}` : ''}` : '—', confirm: isPending ? displayStatus : (isGeminiPending ? 'TESTING*' : statusRaw), status: displayStatus, statusRaw, validatedStatus: String(statusRaw).toUpperCase(), isPending, isGeminiPending, isGeminiOff, engineScore20, geminiScore, lifecycle: lifecycleOf(d), lifecycleReason: pickReason(d), entry: d.entry ?? null, sl: d.sl ?? null, tp1: d.tp1 ?? null, tp2: d.tp2 ?? null, score, scoreLabel: d.finalDecision || d.score?.label || (isGeminiPending ? 'Gemini unavailable' : 'Waiting for location reaction'), grade: gradeFromScore20(score), entryModel: d.entryModel || d.entry_model || eng.entryModel || '—', entryTf: d.entryTf || d.tf || '1H', alertType: d.alertType || 'NO ALERT', alertReason: pickReason(d), signalType: d.signalType || '', source: d.source || '', geminiEntryFar: d.geminiEntryFar || false, geminiEntryDistPct: d.geminiEntryDistPct ?? null, geminiDisplay, engineDisplay, engine: { ...d, side, direction, validatedStatus: String(statusRaw).toUpperCase(), lifecycle: lifecycleOf(d) } };
}
export default function Scanner({ onSelect, selected }) {
  const [rows, setRows] = useState(() => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch { return []; } });
  const [alertHistory, setAlertHistory] = useState(() => loadLocalAlerts());
  const [status, setStatus] = useState('live'); const [updating, setUpdating] = useState(false); const [refreshing, setRefreshing] = useState(false); const [forceScanning, setForceScanning] = useState(false);
  const [geminiStatus, setGeminiStatus] = useState(null); const [geminiFixing, setGeminiFixing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null); const [error, setError] = useState(''); const [query, setQuery] = useState(''); const [filter, setFilter] = useState('All'); const [tab, setTab] = useState('LIVE');
  const rowsRef = useRef(rows); rowsRef.current = rows; const mountedRef = useRef(true); const loadRef = useRef(false);
  const loadGeminiStatus = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/settings/status`);
      const d = await r.json();
      if (mountedRef.current && d && typeof d.geminiEnabled === 'boolean') setGeminiStatus(d);
    } catch {}
  }, []);
  const turnGeminiOn = useCallback(async () => {
    setGeminiFixing(true);
    try {
      const r = await fetch(`${API}/api/settings/gemini-on`, { method: 'POST' });
      if (r.ok) await loadGeminiStatus();
      await load(true);
    } catch {} finally { if (mountedRef.current) setGeminiFixing(false); }
  }, [loadGeminiStatus]);
  const loadAlertHistory = useCallback(async () => {
    const local = loadLocalAlerts(); if (mountedRef.current && local.length) setAlertHistory(local);
    try { const r = await fetch(`${API}/api/alerts/history`); const d = await r.json(); if (!mountedRef.current) return; if (Array.isArray(d?.data)) { const merged = mergeAlerts(local, d.data); setAlertHistory(merged); saveLocalAlerts(merged); } } catch {}
  }, []);
  const pushLocalAlert = useCallback((tick) => { setAlertHistory(prev => { const next = mergeAlerts(prev, [{ ...tick, savedAt: new Date().toISOString(), time: new Date().toISOString() }]); saveLocalAlerts(next); return next; }); }, []);
  const applyData = useCallback((data) => {
    if (!data?.length) return false; const seen = new Set();
    const filteredData = data.filter(d => { if (!ALLOWED.includes(d.symbol)) return false; if (seen.has(d.symbol)) return false; seen.add(d.symbol); return true; });
    const mapped = filteredData.map(mapRow); setRows(mapped);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(mapped)); } catch {}
    setStatus('live'); setError(''); setLastUpdated(new Date());
    if (mapped.length && mapped.every(m => m.isGeminiOff)) setGeminiStatus(prev => prev ?? { geminiEnabled: false, hasGeminiKey: true, symbolCount: mapped.length });
    mapped.forEach(m => {
      const st = String(m.statusRaw || '').toUpperCase();
      if ((st === 'CONFIRMED' || st === 'INVALIDATED' || isPendingStatus(st)) && m.entry && !m.isGeminiPending) {
        pushLocalAlert({ symbol: m.symbol, alertType: m.alertType, validatedStatus: st, status: st, prevStatus: m.prevStatus || '—', livePrice: m.price, price: m.price, score20: m.score, entry: m.entry, aiExplanation: m.alertReason, alertReason: m.alertReason, isPending: isPendingStatus(st) });
      }
    });
    return true;
  }, [pushLocalAlert]);
  const load = useCallback(async (force = false) => {
    if (loadRef.current) return; loadRef.current = true;
    if (force) setForceScanning(true); else if (!rowsRef.current.length) setUpdating(true); else setRefreshing(true);
    try { const res = await fetchScanner(force); const data = Array.isArray(res) ? res : res?.data; if (!mountedRef.current) return; if (data?.length) applyData(data); await loadAlertHistory(); await loadGeminiStatus(); }
    catch (e) { if (!mountedRef.current) return; console.error('Scanner fetch failed:', e.message); if (!rowsRef.current.length) { setStatus('offline'); setError(e.message); } else { setError(e.message); } }
    finally { loadRef.current = false; if (mountedRef.current) { setUpdating(false); setRefreshing(false); setForceScanning(false); } }
  }, [applyData, loadAlertHistory, loadGeminiStatus]);
  useEffect(() => {
    mountedRef.current = true; try { localStorage.removeItem('smc-scanner-cache-v1'); localStorage.removeItem('smc-scanner-cache-v2'); localStorage.removeItem('smc-scanner-cache-v3'); } catch {}
    fetch(`${API}/api/scanner/last`).then(r => r.json()).then(d => { if (mountedRef.current && d.data?.length) applyData(d.data); }).catch(() => {});
    loadAlertHistory(); loadGeminiStatus(); load(false);
    const h = setInterval(() => loadAlertHistory(), 15000); const t = setInterval(() => load(false), 60000);
    return () => { mountedRef.current = false; clearInterval(t); clearInterval(h); };
  }, [load, applyData, loadAlertHistory, loadGeminiStatus]);
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'alert' || tick?.alertType) {
        pushLocalAlert(tick);
        const tickSt = String(tick.validatedStatus || tick.newStatus || tick.status || '').toUpperCase();
        if (isPendingStatus(tickSt)) {
          setRows(prev => prev.map(r => r.symbol === tick.symbol ? { ...r, status: tickSt, statusRaw: tickSt, validatedStatus: tickSt, confirm: tickSt, isPending: true, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? r.price, engine: { ...r.engine, status: tickSt, validatedStatus: tickSt, lifecycle: 'LIVE', isPending: true } } : r));
        }
        return;
      }
      if (tick?.type && tick.type !== 'price') return;
      setRows(prev => { const row = prev.find(r => r.symbol === tick.symbol); if (!row || row.price === tick.price) return prev; return prev.map(r => r.symbol === tick.symbol ? { ...r, price: tick.price, priceSource: tick.priceSource } : r); });
    });
    return stop;
  }, [pushLocalAlert]);
  const byTab = rows.filter(r => { if (tab === 'LIVE') return r.lifecycle === 'LIVE'; if (tab === 'PREVIOUSLY_CONFIRMED') return r.lifecycle === 'PREVIOUSLY_CONFIRMED'; if (tab === 'PREVIOUSLY_INVALIDATED') return r.lifecycle === 'PREVIOUSLY_INVALIDATED'; return true; });
  const filtered = byTab.filter(r => r.symbol.includes(query.toUpperCase()) && (filter === 'All' || r.status === filter || (filter === 'TESTING' && r.statusRaw === 'TESTING') || (filter === 'PENDING' && isPendingStatus(r.statusRaw || r.status))));
  const busy = refreshing || updating || forceScanning;
  const countLive = rows.filter(r => r.lifecycle === 'LIVE').length; const countPrev = rows.filter(r => r.lifecycle === 'PREVIOUSLY_CONFIRMED').length; const countInv = rows.filter(r => r.lifecycle === 'PREVIOUSLY_INVALIDATED').length;
  const tabs = [{ key: 'LIVE', label: `Live • ${countLive}` }, { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${countPrev}` }, { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${countInv}` }];
  const statusFilters = ['All', 'CONFIRMED', 'TESTING', 'PENDING', 'WAITING', 'INVALIDATED', 'NO_TRADE'];
  // FIX v4.8-minimal: only header changed — 1 column -> 2 columns. No logic change.
  const tableHeaders = ['Instrument', 'Price', '4H Bias', '1H Structure', 'Liquidity', 'Active Zone', 'Entry Model', 'Price Action', 'Regime', 'Alert', 'Status', 'Grade', 'Gemini /20', 'Engine /20'];
  function alertTone(t) { if (t === 'BUY SIGNAL' || t?.includes('BULLISH')) return 'green'; if (t === 'SELL SIGNAL' || t?.includes('BEARISH')) return 'red'; if (t === 'NO ALERT') return 'gray'; return 'amber'; }
  function statusTone(s) { if (s === 'CONFIRMED') return 'green'; if (isPendingStatus(s)) return 'amber'; if (s === 'TESTING' || s === 'TESTING*') return 'amber'; if (s === 'INVALIDATED') return 'red'; return 'gray'; }
  function gradeTone(g) { if (g === 'A+' || g === 'A') return 'green'; if (g === 'B') return 'amber'; return 'gray'; }
  const geminiOff = geminiStatus && geminiStatus.geminiEnabled === false;
  const geminiNoKey = geminiStatus && geminiStatus.geminiEnabled !== false && geminiStatus.hasGeminiKey === false;
  return (
    <section className="bg-white border border-[#EDE6D6] rounded-[24px] overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.04)]">
      <div className="h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-[#F3EEE2]">
        <h2 className="font-bold tracking-tight text-[16px] text-[#1A1815]">Market Scanner</h2>
        <span className={`text-[11px] px-3 py-1.5 rounded-full border font-bold ${status === 'live' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>{status === 'live' ? `● LIVE • Monitoring reaction zones + S/R${busy ? ' • Updating…' : ''}` : '○ OFFLINE • Backend not reachable - showing localStorage (24h)'}</span>
        <button onClick={() => load(false)} disabled={busy} className="px-4 py-2 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12px] font-bold disabled:opacity-50 flex items-center gap-1.5 shadow hover:brightness-[1.03] transition"><span className={refreshing ? 'animate-spin inline-block' : 'inline-block'}>↻</span>{refreshing ? 'Refreshing...' : 'Refresh'}</button>
        <button onClick={() => load(true)} disabled={busy} title="Full Gemini re-scan of all 8 symbols. Slow, ~60s. Only use if data looks stale." className="px-4 py-2 rounded-full border border-[#EDE6D6] bg-[#FBF9F6] text-[12px] font-bold text-zinc-600 disabled:opacity-50 flex items-center gap-1.5 hover:border-[#C9A227]/40 transition"><span className={forceScanning ? 'animate-spin inline-block' : 'inline-block'}>⟳</span>{forceScanning ? 'Rescanning...' : 'Force Rescan (slow)'}</button>
        {lastUpdated && <span className="text-[11px] text-zinc-400">Updated {lastUpdated.toLocaleTimeString()}</span>}
        {status === 'offline' && error && <span className="text-[11px] text-rose-600 font-medium">{error} — showing cached</span>}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search..." className="ml-auto bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-4 py-2 text-[12px] outline-none w-[160px] placeholder:text-zinc-400 focus:border-[#C9A227] focus:bg-white transition" />
        <div className="flex gap-1 bg-[#FBF9F6] border border-[#EDE6D6] rounded-full p-1">
          {statusFilters.map(f => (<button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 text-[12px] font-bold rounded-full whitespace-nowrap transition ${filter === f ? 'bg-[#1A1815] text-white shadow' : 'text-zinc-500 hover:text-black'}`}>{f}</button>))}
        </div>
      </div>
      {geminiOff && (
        <div className="mx-5 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl text-[12px] text-rose-700 flex items-center justify-between gap-3 flex-wrap">
          <span><b>Gemini OFF</b> — Engine is proposing, but Gemini (the decider) is switched off in Settings. No CONFIRMED can happen until it’s back on.</span>
          <button onClick={turnGeminiOn} disabled={geminiFixing || busy} className="px-3.5 py-2 rounded-full bg-[#1A1815] text-white text-[12px] font-bold disabled:opacity-50 whitespace-nowrap">{geminiFixing ? 'Turning on…' : 'Turn Gemini ON →'}</button>
        </div>
      )}
      {geminiNoKey && (
        <div className="mx-5 mt-3 p-3 bg-[#FEF9E7] border border-[#F3D97A]/60 rounded-2xl text-[12px] text-[#8A6D1B] flex items-center justify-between gap-3 flex-wrap">
          <span><b>No Gemini API key</b> — Gemini is ON in Settings, but the backend has no <code>GEMINI_API_KEY</code>. Add it in Render → Environment → restart backend.</span>
          <button onClick={loadGeminiStatus} className="font-bold underline whitespace-nowrap">Recheck</button>
        </div>
      )}
      <div className="flex gap-1.5 px-5 pt-3 flex-wrap">
        {tabs.map(t => (<button key={t.key} onClick={() => setTab(t.key)} className={`px-3.5 py-1.5 text-[12px] font-bold rounded-full border whitespace-nowrap transition ${tab === t.key ? 'bg-[#1A1815] text-white border-[#1A1815] shadow' : 'bg-[#FBF9F6] text-zinc-500 border-[#EDE6D6] hover:text-black'}`}>{t.label}</button>))}
      </div>
      <div className="px-5 pt-2 pb-1 text-[11px] text-zinc-400">
        {tab === 'LIVE' && 'Monitor bullish/bearish reaction zones and support/resistance first. A touch is not a trade: wait for rejection or accepted breakout/retest and completed-candle confirmation. OB/BB/FVG are confluence, not standalone triggers. ⏳ PENDING = wick touched SL/TP; wait for candle close.'}
        {tab === 'PREVIOUSLY_CONFIRMED' && 'Old CONFIRMED signals being tracked for TP1 / TP2 / SL. They do NOT block Live scanner.'}
        {tab === 'PREVIOUSLY_INVALIDATED' && 'SL hit / TP2 hit / Expired. History only.'}
      </div>
      {error && rows.length > 0 && (<div className="mx-5 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl text-[12px] text-rose-700 flex items-center justify-between"><span>{error}</span><button onClick={() => load(false)} className="font-bold underline whitespace-nowrap ml-2">Try again ↻</button></div>)}
      <div className="scanner-mobile-list md:hidden px-3 py-3 space-y-3">
        {filtered.map(m => (
          <button type="button" key={m.symbol} onClick={() => onSelect(m)} className={`w-full text-left rounded-2xl border p-3.5 bg-white active:scale-[.99] transition ${selected?.symbol === m.symbol ? 'border-[#C9A227] bg-[#FEF9E7]/50' : 'border-[#EDE6D6]'}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0"><span className="font-bold text-[14px] text-[#1A1815]">{m.symbol}</span><Badge tone={statusTone(m.status)}>{m.isPending ? `PENDING` : m.status}</Badge></div>
              <span className="font-mono text-[13px] font-bold tabular">{fmt(m.symbol,m.price)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">
              <div className="rounded-xl bg-[#FBF9F6] p-2"><span className="block text-zinc-400">4H Bias</span><b className="text-zinc-700">{m.bias4H}</b></div>
              <div className="rounded-xl bg-[#FBF9F6] p-2"><span className="block text-zinc-400">1H Structure</span><b className="text-zinc-700">{m.structure1H}</b></div>
              <div className="rounded-xl bg-[#FBF9F6] p-2"><span className="block text-zinc-400">Gemini score</span><b className="font-mono">{m.geminiDisplay == null ? '—' : `${m.geminiDisplay}/20`}</b></div>
              <div className="rounded-xl bg-[#FBF9F6] p-2"><span className="block text-zinc-400">Engine score</span><b className="font-mono">{m.engineDisplay == null ? '—' : `${m.engineDisplay}/20`}</b></div>
            </div>
            <p className="mt-2 text-[11px] text-zinc-500 break-words">{m.zone || 'No active location'} · {m.alertType || 'NO ALERT'}</p>
            <span className="mt-2 inline-flex text-[11px] font-bold text-[#A98A4A]">Open instrument analysis →</span>
          </button>
        ))}
      </div>
      <div className="hidden md:block overflow-x-auto overscroll-x-contain">
        <table className="w-full text-[12px] min-w-[1420px]">
          <thead><tr className="text-left text-zinc-400 border-b border-[#F3EEE2] bg-[#FBF9F6]">{tableHeaders.map(h => (<th key={h} className="px-5 py-3 font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">{h}</th>))}</tr></thead>
          <tbody>
            {filtered.map(m => (
              <tr key={m.symbol} onClick={() => onSelect(m)} className={`border-b border-[#F3EEE2] hover:bg-[#FBF9F6] cursor-pointer transition ${selected?.symbol === m.symbol ? 'bg-[#FEF9E7]' : ''} ${m.isPending ? 'bg-[#FEF9E7]/60' : ''}`}>
                <td className="px-5 py-4 font-bold tracking-tight whitespace-nowrap text-[#1A1815]">{m.symbol}</td>
                <td className="px-5 py-4 font-mono tabular font-bold whitespace-nowrap text-zinc-700">{fmt(m.symbol, m.price)}</td>
                <td className="px-5 py-4"><Badge tone={m.bias4H === 'UPTREND' ? 'green' : m.bias4H === 'DOWNTREND' ? 'red' : 'gray'}>{m.bias4H}</Badge></td>
                <td className="px-5 py-4 text-zinc-500 whitespace-nowrap">{m.structure1H}</td>
                <td className="px-5 py-4 text-zinc-500 whitespace-nowrap" title={m.liquidityFull}>{m.liquidity}</td>
                <td className="px-5 py-4 text-zinc-500 whitespace-nowrap" title={m.isGeminiPending ? 'Gemini unavailable — no trade generated' : m.zone}>{m.zone}{m.isGeminiPending ? ' — unavailable' : ''}</td>
                <td className="px-5 py-4 text-zinc-500 max-w-[160px] truncate" title={m.entryModel}>{m.entryModel}</td>
                <td className="px-5 py-4 text-zinc-500 max-w-[170px] truncate" title={m.paTrigger}>{m.paTrigger}</td>
                <td className="px-5 py-4 text-zinc-500 whitespace-nowrap" title={m.marketRegime}>{String(m.marketRegime).replaceAll('_', ' ')}</td>
                <td className="px-5 py-4 whitespace-nowrap" title={m.alertReason}><Badge tone={alertTone(m.alertType)}>{m.alertType}</Badge></td>
                <td className="px-5 py-4"><Badge tone={statusTone(m.status)}>{m.isPending ? `⏳ ${m.status.replace('PENDING_', 'PENDING ')}` : m.status}</Badge></td>
                <td className="px-5 py-4"><Badge tone={gradeTone(m.grade)}>{m.grade}</Badge></td>
                {/* FIX: display-only. Old `m.score` logic untouched above, so rows can't disappear. */}
                {/* With OLD backend: Gemini column shows — when pending (because old backend has no geminiScore20), Engine shows Engine score, main behaviour unchanged. */}
                {/* With NEW backend: Gemini column shows true Gemini score, Engine shows true Engine score. */}
                <td className="px-5 py-4 font-mono font-bold tabular whitespace-nowrap text-[#1A1815]" title={m.isGeminiPending ? 'Gemini unavailable' : `Gemini ${m.geminiDisplay ?? m.score}/20`}>{m.geminiDisplay == null ? '—' : `${m.geminiDisplay}/20`}{m.isGeminiPending ? ' — unavailable' : ''}</td>
                <td className="px-5 py-4 font-mono font-bold tabular whitespace-nowrap text-zinc-400" title="Independent SMC engine confluence score; Gemini remains the V5 decision-maker">{m.engineDisplay == null ? '—' : `${m.engineDisplay}/20`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length === 0 && (<div className="p-8 text-center text-zinc-500 text-[13px]">{tab === 'LIVE' && filter === 'CONFIRMED' ? 'No CONFIRMED in Live yet — fresh CONFIRMEDs appear here first.' : tab === 'LIVE' ? 'No valid setup currently in Live. Monitoring for fresh confirmation.' : tab === 'PREVIOUSLY_CONFIRMED' ? 'No Previously Confirmed yet.' : 'No Previously Invalidated yet.'}</div>)}
      <div className="px-5 py-4 border-t border-[#F3EEE2] bg-[#FBF9F6]/50">
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <div className="text-[12px] font-bold text-zinc-600">📩 Alert History — Gemini setups, localStorage 24h (survives refresh)</div>
          <div className="flex gap-3">
            <button onClick={loadAlertHistory} className="text-[11px] font-bold underline text-sky-600 hover:text-sky-700">Refresh history ↻</button>
            <button onClick={() => { localStorage.removeItem(ALERT_KEY); setAlertHistory([]); }} className="text-[11px] font-bold underline text-rose-600">Clear</button>
          </div>
        </div>
        {alertHistory.length === 0 ? (<div className="text-[12px] text-zinc-400">No Gemini alerts in last 24h. CONFIRMED setups will appear here.</div>) : (
          <div className="space-y-1.5">
            {alertHistory.slice(0, 20).map((a, i) => {
              const aPending = isPendingStatus(a.validatedStatus || a.status) || !!a.isPending;
              return (
                <div key={`${a.symbol}-${a.savedAt || a.time}-${i}`} className={`text-[12px] text-zinc-500 flex justify-between gap-3 ${aPending ? 'bg-[#FEF9E7] border border-[#F3D97A]/60 rounded-lg px-2 py-1' : ''}`} title={pickReason(a)}>
                  <span><b className="text-[#1A1815]">{a.symbol}</b>{' → '}{a.alertType}{' @ '}{fmt(a.symbol, a.livePrice ?? a.price)}{a.score20 ? ` • ${a.score20}/20` : ''}{a.isSample ? ' • 🧪 SAMPLE' : ''}{a.validatedStatus || a.status ? ` • ${aPending ? `⏳ ${String(a.validatedStatus || a.status).replace('PENDING_', 'PENDING ')}` : (a.validatedStatus || a.status)}` : ''}</span>
                  <span className="text-zinc-400 whitespace-nowrap">{new Date(a.savedAt || a.time).toLocaleString()}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}