import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchScanner, connectLivePrices } from '../lib/api';

const API = import.meta.env.VITE_API_URL || '';
function Badge({ children, tone }) {
  const c = {
    green: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    red: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
    amber: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    gray: 'bg-white/[0.05] text-zinc-400 border-white/10',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-1 text-[11px] font-semibold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
}
const ALLOWED = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
const CACHE_KEY = 'smc-scanner-cache-v2';
const ALERT_KEY = 'smc-alert-history-v2';
const ALERT_TTL_MS = 24 * 60 * 60 * 1000;
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function gradeFromScore20(score20) {
  const s = Number(score20 ?? 0);
  if (s >= 18) return 'A+'; if (s >= 15) return 'A+'; if (s >= 12) return 'A'; if (s >= 8) return 'B'; return 'C';
}
function pickReason(d) { return d?.aiExplanation || d?.alertReason || d?.reasoningFor || d?.reason || ''; }
function parseSMC(d) {
  const raw = d.geminiSMC || d.smc || {};
  const byTitle = {};
  if (Array.isArray(raw)) raw.forEach(s => { if (s?.title) byTitle[s.title] = s.items || []; });
  else if (raw && typeof raw === 'object') {
    if (raw.liquidity) byTitle['Liquidity'] = [{ label: raw.liquidity.swept || raw.liquidity.label || '', ok: !!raw.liquidity.liquiditySwept }];
    if (raw.structure) byTitle['Market Structure'] = [{ label: raw.structure.type || raw.structure, ok: true }];
  }
  return byTitle;
}
function shortLiquidity(d) {
  const byTitle = parseSMC(d);
  const liq = byTitle['Liquidity'] || [];
  const ok = liq.find(i => i?.ok);
  const label = ok?.label || liq[0]?.label || d.liquidityLabel || d.liquidity?.swept || d.liquidity?.sweep || '';
  if (/buy/i.test(label)) return 'Buy Sweep';
  if (/sell/i.test(label)) return 'Sell Sweep';
  if (label && label !== '—') return label;
  const sr = d.liquidity?.sweepReversal || d.geminiSMC?.sweepReversal;
  if (sr?.isReversal) return sr.type;
  return '—';
}
function signalSideFrom(d) {
  const v = String(d?.side || d?.direction || d?.finalDecision || d?.bias || d?.htfBias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short')) return 'SHORT';
  return null;
}
function lifecycleOf(d) {
  if (d.lifecycle) return d.lifecycle;
  if (d._movedToInvalidated || d.status === 'INVALIDATED' || d.status === 'EXPIRED' || d.status === 'TP2_HIT') return 'PREVIOUSLY_INVALIDATED';
  if (d._staleConfirmed || d.status === 'CONFIRMED') return 'PREVIOUSLY_CONFIRMED';
  return 'LIVE';
}
function loadLocalAlerts() {
  try {
    const raw = JSON.parse(localStorage.getItem(ALERT_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    const fresh = raw.filter(a => { const t = new Date(a.savedAt || a.time || 0).getTime(); return now - t < ALERT_TTL_MS; });
    if (fresh.length !== raw.length) localStorage.setItem(ALERT_KEY, JSON.stringify(fresh));
    return fresh;
  } catch { return []; }
}
function saveLocalAlerts(list) { try { localStorage.setItem(ALERT_KEY, JSON.stringify(list.slice(0, 100))); } catch {} }
function mergeAlerts(local, remote) {
  const map = new Map();
  [...(remote || []), ...(local || [])].forEach(a => {
    const key = `${a.symbol}-${a.entry ?? ''}-${a.alertType || ''}-${a.validatedStatus || a.status || ''}`;
    if (!map.has(key)) map.set(key, { ...a, savedAt: a.savedAt || a.time || new Date().toISOString() });
  });
  return [...map.values()].sort((a, b) => new Date(b.savedAt || b.time) - new Date(a.savedAt || a.time)).slice(0, 100);
}
function mapRow(d) {
  const mtf = d.geminiMTF || d.mtf || {};
  const byTitle = parseSMC(d);
  const eng = d.engineProposal || {};
  const isGeminiPending = d.source === 'engine-hybrid + gemini-pending' || d.source === 'gemini-down-hybrid' || d.source === 'gemini-off-hybrid' || !!d.geminiError;
  const engineScore20 = eng.score20 ?? (eng.score?.total != null ? Math.round((eng.score.total / 16) * 20) : null);
  const geminiScore = d.score20 ?? d.score?.total ?? null;
  const score = isGeminiPending ? (engineScore20 ?? geminiScore ?? 0) : (geminiScore ?? 0);
  const biasRaw = d.bias || d.htfBias || mtf['4H']?.direction || mtf['4H']?.trend || mtf['1H']?.direction || mtf.trend || d.direction || eng.direction || 'Neutral';
  const side = signalSideFrom(d) || (eng.direction ? signalSideFrom({ direction: eng.direction }) : null);
  const direction = side === 'LONG' ? 'BUY' : side === 'SHORT' ? 'SELL' : d.direction;
  const structItems = byTitle['Market Structure'] || [];
  const structure1H = mtf['1H']?.structure || structItems.find(i => i?.ok)?.label || structItems[0]?.label || d.structure1H || d.structure?.type || '—';
  const zoneObj = d.activeZone || d.reactionZones?.[0] || eng.orderBlocks?.[0] || null;
  const statusRaw = d.validatedStatus || d.status || 'TESTING';
  return {
    symbol: d.symbol, price: d.price ?? d.currentPrice, side, direction,
    bias4H: /bull/i.test(biasRaw) ? 'UPTREND' : /bear/i.test(biasRaw) ? 'DOWNTREND' : 'NEUTRAL',
    structure1H, liquidity: shortLiquidity(d),
    liquidityFull: byTitle['Liquidity']?.map(i => i.label).join(' • ') || d.liquidityLabel || d.liquidity?.swept || '—',
    zone: zoneObj ? `${zoneObj.name || zoneObj.type || 'Zone'}${zoneObj.id ? ` (${zoneObj.id})` : ''}${zoneObj.low != null ? ` ${fmt(d.symbol, zoneObj.low)}-${fmt(d.symbol, zoneObj.high)}` : ''}` : '—',
    confirm: isGeminiPending ? 'TESTING*' : statusRaw, status: isGeminiPending ? 'TESTING*' : statusRaw, statusRaw, isGeminiPending, engineScore20, geminiScore,
    lifecycle: lifecycleOf(d), lifecycleReason: pickReason(d), entry: d.entry ?? null, sl: d.sl ?? null, tp1: d.tp1 ?? null, tp2: d.tp2 ?? null, score,
    scoreLabel: d.finalDecision || d.score?.label || (isGeminiPending ? 'Engine proposal — awaiting Gemini' : 'Avoid'),
    grade: gradeFromScore20(score), entryModel: d.entryModel || d.entry_model || eng.entryModel || '—', entryTf: d.entryTf || d.tf || '1H',
    alertType: d.alertType || 'NO ALERT', alertReason: pickReason(d), signalType: d.signalType || '', source: d.source || '',
    geminiEntryFar: d.geminiEntryFar || false, geminiEntryDistPct: d.geminiEntryDistPct ?? null, engine: { ...d, side, direction },
  };
}

export default function Scanner({ onSelect, selected }) {
  const [rows, setRows] = useState(() => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch { return []; } });
  const [alertHistory, setAlertHistory] = useState(() => loadLocalAlerts());
  const [status, setStatus] = useState('live');
  const [updating, setUpdating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [forceScanning, setForceScanning] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [tab, setTab] = useState('LIVE');
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const mountedRef = useRef(true);
  const loadRef = useRef(false);
  const loadAlertHistory = useCallback(async () => {
    const local = loadLocalAlerts();
    if (mountedRef.current && local.length) setAlertHistory(local);
    try {
      const r = await fetch(`${API}/api/alerts/history`);
      const d = await r.json();
      if (!mountedRef.current) return;
      if (Array.isArray(d?.data)) { const merged = mergeAlerts(local, d.data); setAlertHistory(merged); saveLocalAlerts(merged); }
    } catch {}
  }, []);
  const pushLocalAlert = useCallback((tick) => {
    setAlertHistory(prev => { const next = mergeAlerts(prev, [{ ...tick, savedAt: new Date().toISOString(), time: new Date().toISOString() }]); saveLocalAlerts(next); return next; });
  }, []);
  const applyData = useCallback((data) => {
    if (!data?.length) return false;
    const seen = new Set();
    const filteredData = data.filter(d => { if (!ALLOWED.includes(d.symbol)) return false; if (seen.has(d.symbol)) return false; seen.add(d.symbol); return true; });
    const mapped = filteredData.map(mapRow);
    setRows(mapped);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(mapped)); } catch {}
    setStatus('live'); setError(''); setLastUpdated(new Date());
    mapped.forEach(m => { if (m.statusRaw === 'CONFIRMED' && m.entry && !m.isGeminiPending) { pushLocalAlert({ symbol: m.symbol, alertType: m.alertType, validatedStatus: m.statusRaw, status: m.statusRaw, livePrice: m.price, price: m.price, score20: m.score, entry: m.entry, aiExplanation: m.alertReason, alertReason: m.alertReason }); } });
    return true;
  }, [pushLocalAlert]);
  const load = useCallback(async (force = false) => {
    if (loadRef.current) return;
    loadRef.current = true;
    if (force) setForceScanning(true); else if (!rowsRef.current.length) setUpdating(true); else setRefreshing(true);
    try {
      const res = await fetchScanner(force);
      const data = Array.isArray(res) ? res : res?.data;
      if (!mountedRef.current) return;
      if (data?.length) applyData(data);
      await loadAlertHistory();
    } catch (e) {
      if (!mountedRef.current) return;
      console.error('Scanner fetch failed:', e.message);
      if (!rowsRef.current.length) { setStatus('offline'); setError(e.message); } else { setError(e.message); }
    } finally { loadRef.current = false; if (mountedRef.current) { setUpdating(false); setRefreshing(false); setForceScanning(false); } }
  }, [applyData, loadAlertHistory]);
  useEffect(() => {
    mountedRef.current = true;
    try { localStorage.removeItem('smc-scanner-cache-v1'); } catch {}
    fetch(`${API}/api/scanner/last`).then(r => r.json()).then(d => { if (mountedRef.current && d.data?.length) applyData(d.data); }).catch(() => {});
    loadAlertHistory(); load(false);
    const h = setInterval(() => loadAlertHistory(), 15000);
    const t = setInterval(() => load(false), 60000);
    return () => { mountedRef.current = false; clearInterval(t); clearInterval(h); };
  }, [load, applyData, loadAlertHistory]);
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'alert' || tick?.alertType) { pushLocalAlert(tick); return; }
      if (tick?.type && tick.type !== 'price') return;
      setRows(prev => { const row = prev.find(r => r.symbol === tick.symbol); if (!row || row.price === tick.price) return prev; return prev.map(r => r.symbol === tick.symbol ? { ...r, price: tick.price, priceSource: tick.priceSource } : r); });
    });
    return stop;
  }, [pushLocalAlert]);
  const byTab = rows.filter(r => {
    if (tab === 'LIVE') return r.lifecycle === 'LIVE';
    if (tab === 'PREVIOUSLY_CONFIRMED') return r.lifecycle === 'PREVIOUSLY_CONFIRMED';
    if (tab === 'PREVIOUSLY_INVALIDATED') return r.lifecycle === 'PREVIOUSLY_INVALIDATED';
    return true;
  });
  const filtered = byTab.filter(r => r.symbol.includes(query.toUpperCase()) && (filter === 'All' || r.status === filter || (filter === 'TESTING' && r.statusRaw === 'TESTING')));
  const busy = refreshing || updating || forceScanning;
  const countLive = rows.filter(r => r.lifecycle === 'LIVE').length;
  const countPrev = rows.filter(r => r.lifecycle === 'PREVIOUSLY_CONFIRMED').length;
  const countInv = rows.filter(r => r.lifecycle === 'PREVIOUSLY_INVALIDATED').length;
  const tabs = [
    { key: 'LIVE', label: `Live • ${countLive}` },
    { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${countPrev}` },
    { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${countInv}` },
  ];
  const statusFilters = ['All', 'CONFIRMED', 'TESTING', 'WAITING', 'INVALIDATED', 'NO_TRADE'];
  const tableHeaders = ['Instrument', 'Price', '4H Bias', '1H Structure', 'Liquidity', 'Active Zone', 'Entry Model', 'Alert', 'Status', 'Grade', 'Score /20'];
  function alertTone(t) {
    if (t === 'BUY SIGNAL' || t?.includes('BULLISH')) return 'green';
    if (t === 'SELL SIGNAL' || t?.includes('BEARISH')) return 'red';
    if (t === 'NO ALERT') return 'gray';
    return 'amber';
  }
  function statusTone(s) {
    if (s === 'CONFIRMED') return 'green';
    if (s === 'TESTING' || s === 'TESTING*') return 'amber';
    if (s === 'INVALIDATED') return 'red';
    return 'gray';
  }
  function gradeTone(g) { if (g === 'A+' || g === 'A') return 'green'; if (g === 'B') return 'amber'; return 'gray'; }

  return (
    <section className="bg-[#141416] border border-white/[0.06] rounded-[24px] overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-white/[0.06]">
        <h2 className="font-bold tracking-tight text-[16px] text-white">Market Scanner</h2>
        <span className={`text-[11px] px-3 py-1 rounded-full border font-semibold ${status === 'live' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border-rose-500/20'}`}>
          {status === 'live' ? `● LIVE • Engine proposes, Gemini decides${busy ? ' • Updating…' : ''}` : '○ OFFLINE • Backend not reachable - showing localStorage (24h)'}
        </span>
        <button onClick={() => load(false)} disabled={busy} className="px-3.5 py-2 rounded-full bg-white text-black text-[12px] font-bold disabled:opacity-50 flex items-center gap-1.5 hover:bg-zinc-200 transition"><span className={refreshing ? 'animate-spin inline-block' : 'inline-block'}>↻</span>{refreshing ? 'Refreshing...' : 'Refresh'}</button>
        <button onClick={() => load(true)} disabled={busy} title="Full Gemini re-scan of all 6 symbols. Slow, ~60s. Only use if data looks stale." className="px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.04] text-[12px] font-semibold text-zinc-300 disabled:opacity-50 flex items-center gap-1.5 hover:bg-white/[0.07] transition"><span className={forceScanning ? 'animate-spin inline-block' : 'inline-block'}>⟳</span>{forceScanning ? 'Rescanning...' : 'Force Rescan (slow)'}</button>
        {lastUpdated && <span className="text-[11px] text-zinc-500">Updated {lastUpdated.toLocaleTimeString()}</span>}
        {status === 'offline' && error && <span className="text-[11px] text-rose-400 font-medium">{error} — showing cached</span>}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search..." className="ml-auto bg-white/[0.05] border border-white/10 rounded-full px-4 py-2 text-[12px] outline-none w-[160px] placeholder:text-zinc-500 text-white focus:border-white/20 transition" />
        <div className="flex gap-1 bg-white/[0.04] border border-white/[0.07] rounded-full p-1">
          {statusFilters.map(f => (<button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap transition ${filter === f ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'}`}>{f}</button>))}
        </div>
      </div>
      <div className="flex gap-1.5 px-5 pt-3 flex-wrap">
        {tabs.map(t => (<button key={t.key} onClick={() => setTab(t.key)} className={`px-3.5 py-1.5 text-[12px] font-semibold rounded-full border whitespace-nowrap transition ${tab === t.key ? 'bg-white text-black border-white' : 'bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white'}`}>{t.label}</button>))}
      </div>
      <div className="px-5 pt-2 pb-1 text-[11px] text-zinc-500">
        {tab === 'LIVE' && 'Engine proposes zones/score, Gemini decides CONFIRMED / TESTING / WAITING / INVALIDATED. TESTING* = engine proposal, Gemini pending.'}
        {tab === 'PREVIOUSLY_CONFIRMED' && 'Old CONFIRMED signals being tracked for TP1 / TP2 / SL. They do NOT block Live scanner.'}
        {tab === 'PREVIOUSLY_INVALIDATED' && 'SL hit / TP2 hit / Expired. History only.'}
      </div>
      {error && rows.length > 0 && (<div className="mx-5 mt-3 p-3 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-[12px] text-rose-300 flex items-center justify-between"><span>{error}</span><button onClick={() => load(false)} className="font-semibold underline whitespace-nowrap ml-2">Try again ↻</button></div>)}
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] min-w-[1180px]">
          <thead><tr className="text-left text-zinc-500 border-b border-white/[0.06] bg-white/[0.02]">{tableHeaders.map(h => (<th key={h} className="px-5 py-3 font-semibold uppercase tracking-wider text-[11px] whitespace-nowrap">{h}</th>))}</tr></thead>
          <tbody>
            {filtered.map(m => (
              <tr key={m.symbol} onClick={() => onSelect(m)} className={`border-b border-white/[0.04] hover:bg-white/[0.03] cursor-pointer transition ${selected?.symbol === m.symbol ? 'bg-white/[0.04]' : ''}`}>
                <td className="px-5 py-4 font-bold tracking-tight whitespace-nowrap text-white">{m.symbol}</td>
                <td className="px-5 py-4 font-mono tabular font-semibold whitespace-nowrap text-zinc-200">{fmt(m.symbol, m.price)}</td>
                <td className="px-5 py-4"><Badge tone={m.bias4H === 'UPTREND' ? 'green' : m.bias4H === 'DOWNTREND' ? 'red' : 'gray'}>{m.bias4H}</Badge></td>
                <td className="px-5 py-4 text-zinc-400 whitespace-nowrap">{m.structure1H}</td>
                <td className="px-5 py-4 text-zinc-400 whitespace-nowrap" title={m.liquidityFull}>{m.liquidity}</td>
                <td className="px-5 py-4 text-zinc-400 whitespace-nowrap" title={m.isGeminiPending ? 'Engine proposal — Gemini pending' : m.zone}>{m.zone}{m.isGeminiPending ? ' *' : ''}</td>
                <td className="px-5 py-4 text-zinc-400 max-w-[160px] truncate" title={m.entryModel}>{m.entryModel}</td>
                <td className="px-5 py-4 whitespace-nowrap" title={m.alertReason}><Badge tone={alertTone(m.alertType)}>{m.alertType}</Badge></td>
                <td className="px-5 py-4"><Badge tone={statusTone(m.status)}>{m.status}</Badge></td>
                <td className="px-5 py-4"><Badge tone={gradeTone(m.grade)}>{m.grade}</Badge></td>
                <td className="px-5 py-4 font-mono font-semibold tabular whitespace-nowrap text-white" title={m.isGeminiPending ? `Engine proposal ${m.engineScore20}/20 — waiting for Gemini` : `Gemini ${m.score}/20`}>{m.score}/20{m.isGeminiPending ? ' *' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length === 0 && (<div className="p-8 text-center text-zinc-500 text-[13px]">{tab === 'LIVE' && filter === 'CONFIRMED' ? 'No CONFIRMED in Live — CONFIRMED moves to Previously Confirmed tab. Live is for fresh setups.' : tab === 'LIVE' ? 'No valid setup currently in Live. Monitoring for fresh confirmation.' : tab === 'PREVIOUSLY_CONFIRMED' ? 'No Previously Confirmed yet.' : 'No Previously Invalidated yet.'}</div>)}
      <div className="px-5 py-4 border-t border-white/[0.06]">
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <div className="text-[12px] font-semibold text-zinc-400">📩 Alert History — Gemini setups, localStorage 24h (survives refresh)</div>
          <div className="flex gap-3">
            <button onClick={loadAlertHistory} className="text-[11px] font-semibold underline text-zinc-400 hover:text-white">Refresh history ↻</button>
            <button onClick={() => { localStorage.removeItem(ALERT_KEY); setAlertHistory([]); }} className="text-[11px] font-semibold underline text-rose-400">Clear</button>
          </div>
        </div>
        {alertHistory.length === 0 ? (<div className="text-[12px] text-zinc-500">No Gemini alerts in last 24h. CONFIRMED setups will appear here.</div>) : (
          <div className="space-y-1.5">
            {alertHistory.slice(0, 20).map((a, i) => (
              <div key={`${a.symbol}-${a.savedAt || a.time}-${i}`} className="text-[12px] text-zinc-400 flex justify-between gap-3" title={pickReason(a)}>
                <span><b className="text-white">{a.symbol}</b>{' → '}{a.alertType}{' @ '}{fmt(a.symbol, a.livePrice ?? a.price)}{a.score20 ? ` • ${a.score20}/20` : ''}{a.isSample ? ' • 🧪 SAMPLE' : ''}{a.validatedStatus || a.status ? ` • ${a.validatedStatus || a.status}` : ''}</span>
                <span className="text-zinc-500 whitespace-nowrap">{new Date(a.savedAt || a.time).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}