import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchScanner } from '../lib/api';

const API = import.meta.env.VITE_API_URL || '';

function Badge({ children, tone }) { const c = { green: 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20', red: 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20', amber: 'bg-[#C6A664]/15 text-[#A98A4A] border-[#C6A664]/30', gray: 'bg-[#FAF7F2] text-[#6B655A] border-[#E8E0D3]' }[tone || 'gray']; return <span className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-full whitespace-nowrap ${c}`}>{children}</span>; }

const ALLOWED = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
const CACHE_KEY = 'smc-scanner-cache-v1';

function fmt(symbol, price) { if (price === null || price === undefined || isNaN(Number(price))) return '—'; return Number(price).toFixed(DECIMALS[symbol] ?? 2); }

function shortLiquidity(d) {
  const smc = d.geminiSMC || {};
  const swept = smc.liquiditySweep || smc.sweep || d.liquidity?.swept || '';
  if (/buy/i.test(swept)) return 'Buy Sweep';
  if (/sell/i.test(swept)) return 'Sell Sweep';
  if (smc.sweepReversal?.isReversal) return smc.sweepReversal.type;
  if (swept) return swept;
  return '—';
}

// SINGLE RULE FOR DIRECTION — same rule as App.jsx / Tracker / History / backend
// Backend now sends side: BUY/SELL, but old / Gemini data may still send Bullish/Bearish/BUY/SELL.
// Normalise ALL of them to LONG/SHORT here, so Scanner never passes a wrong direction to App.jsx.
function signalSideFrom(d) {
  const v = String(d?.side || d?.direction || d?.finalDecision || d?.bias || d?.htfBias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short')) return 'SHORT';
  return null;
}

function mapRow(d) {
  const mtf = d.geminiMTF || d.mtf || {};
  const smc = d.geminiSMC || {};
  const biasRaw = d.bias || d.htfBias || mtf['4H']?.direction || mtf['4H']?.trend || mtf['1H']?.direction || mtf.trend || d.direction || 'Neutral';
  const side = signalSideFrom(d);
  const direction = side === 'LONG' ? 'BUY' : side === 'SHORT' ? 'SELL' : d.direction;
  return {
    symbol: d.symbol,
    price: d.price ?? d.currentPrice,
    side,
    direction,
    bias4H: /bull/i.test(biasRaw) ? 'UPTREND' : /bear/i.test(biasRaw) ? 'DOWNTREND' : 'NEUTRAL',
    structure1H: smc.structure || smc.marketStructure || smc.trend || d.structure?.type || '—',
    liquidity: shortLiquidity(d),
    liquidityFull: smc.liquiditySweep || smc.sweep || d.liquidity?.swept || '—',
    zone: d.activeZone ? `${d.activeZone.name || d.activeZone.type || 'Zone'}${d.activeZone.id ? ` (${d.activeZone.id})` : ''}` : d.reactionZones?.[0] ? (d.reactionZones[0].name || d.reactionZones[0].type || '—') : '—',
    confirm: d.validatedStatus || d.status,
    status: d.validatedStatus || d.status,
    score: d.score20 ?? d.score?.total ?? 0,
    scoreLabel: d.finalDecision || d.score?.label || 'Avoid',
    grade: d.grade || d.score?.grade || 'C',
    entryModel: d.entryModel || d.entry_model || '—',
    entryTf: d.entryTf || d.tf || '1H',
    alertType: d.alertType || 'NO ALERT',
    alertReason: d.alertReason || '',
    signalType: d.signalType || '',
    source: d.source || '',
    engine: { ...d, side, direction },
  };
}

export default function Scanner({ onSelect, selected }) {
  const [rows, setRows] = useState(() => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch { return []; } });
  const [alertHistory, setAlertHistory] = useState([]);
  const [status, setStatus] = useState('live');
  const [updating, setUpdating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [forceScanning, setForceScanning] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const mountedRef = useRef(true);
  const loadRef = useRef(false);

  const applyData = useCallback((data) => {
    if (!data?.length) return false;
    const seen = new Set();
    const filteredData = data.filter(d => { if (!ALLOWED.includes(d.symbol)) return false; if (seen.has(d.symbol)) return false; seen.add(d.symbol); return true; });
    const mapped = filteredData.map(mapRow);
    setRows(mapped);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(mapped)); } catch {}
    setStatus('live'); setError('');
    setLastUpdated(new Date());
    return true;
  }, []);

  const load = useCallback(async (force = false) => {
    if (loadRef.current) return;
    loadRef.current = true;
    if (force) setForceScanning(true);
    else if (!rowsRef.current.length) setUpdating(true);
    else setRefreshing(true);
    try {
      const res = await fetchScanner(force);
      const data = Array.isArray(res) ? res : res?.data;
      if (!mountedRef.current) return;
      if (data?.length) applyData(data);
    } catch (e) {
      if (!mountedRef.current) return;
      console.error('Scanner fetch failed:', e.message);
      if (!rowsRef.current.length) { setStatus('offline'); setError(e.message); }
      else setError(e.message);
    } finally {
      loadRef.current = false;
      if (mountedRef.current) { setUpdating(false); setRefreshing(false); setForceScanning(false); }
    }
  }, [applyData]);

  useEffect(() => {
    mountedRef.current = true;
    // INTEGRATED: On refresh — 1) Upstash last scanner (instant), 2) alert history, 3) live scan in background
    fetch(`${API}/api/scanner/last`).then(r => r.json()).then(d => {
      if (mountedRef.current && d.data?.length) applyData(d.data);
    }).catch(() => {});
    fetch(`${API}/api/alerts/history`).then(r => r.json()).then(d => {
      if (mountedRef.current && d.data?.length) setAlertHistory(d.data);
    }).catch(() => {});
    load(false);
    const t = setInterval(() => load(false), 60000);
    return () => { mountedRef.current = false; clearInterval(t); };
  }, [load, applyData]);

  const filtered = rows.filter(r => r.symbol.includes(query.toUpperCase()) && (filter === 'All' || r.status === filter));
  const live = status === 'live';
  const busy = refreshing || updating || forceScanning;

  return (
    <section className="card overflow-hidden !p-0">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-[#E8E0D3]">
        <h2 className="font-serif font-semibold tracking-tight text-[16px]">Market Scanner</h2>
        <span className={`text-[11px] px-3 py-1 rounded-full border font-semibold ${status === 'live' ? 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20' : 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20'}`}>{status === 'live' ? `● LIVE • Gemini Decider${busy ? ' • Updating…' : ''}` : '○ OFFLINE • Backend not reachable'}</span>

        <button onClick={() => load(false)} disabled={busy} className="px-3 py-1.5 rounded-full bg-[#1A1815] text-white text-[12px] font-semibold disabled:opacity-50 flex items-center gap-1.5">
          <span className={refreshing ? 'animate-spin inline-block' : 'inline-block'}>↻</span>
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
        <button onClick={() => load(true)} disabled={busy} title="Full Gemini re-scan of all 6 symbols. Slow, ~60s. Only use if data looks stale." className="px-3 py-1.5 rounded-full border border-[#E8E0D3] bg-[#FAF7F2] text-[12px] font-semibold disabled:opacity-50 flex items-center gap-1.5">
          <span className={forceScanning ? 'animate-spin inline-block' : 'inline-block'}>⟳</span>
          {forceScanning ? 'Rescanning...' : 'Force Rescan (slow)'}
        </button>
        {lastUpdated && <span className="text-[11px] text-[#A8A094]">Updated {lastUpdated.toLocaleTimeString()}</span>}

        {status === 'offline' && error && <span className="text-[11px] text-[#8E3B3B] font-medium">{error} — check backend terminal</span>}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search..." className="ml-auto bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-4 py-2 text-[12px] outline-none w-[160px] placeholder:text-[#A8A094]" />
        <div className="flex gap-1 bg-[#FAF7F2] border border-[#E8E0D3] rounded-full p-1">{['All', 'CONFIRMED', 'TESTING', 'WAITING', 'INVALIDATED', 'NO_TRADE'].map(f => <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap ${filter === f ? 'bg-[#1A1815] text-white' : 'text-[#6B655A] hover:text-[#1A1815]'}`}>{f}</button>)}</div>
      </div>

      {error && rows.length > 0 && (
        <div className="mx-5 mt-3 p-2 bg-[#8E3B3B]/10 border border-[#8E3B3B]/20 rounded-xl text-[12px] text-[#8E3B3B] flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => load(false)} className="font-semibold underline whitespace-nowrap ml-2">Try again ↻</button>
        </div>
      )}

      <div className="overflow-x-auto"><table className="w-full text-[12px] min-w-[1180px]"><thead><tr className="text-left text-[#A8A094] border-b border-[#E8E0D3] bg-[#FAF7F2]">{['Instrument', 'Price', '4H Bias', '1H Structure', 'Liquidity', 'Active Zone (Gemini)', 'Entry Model', 'Alert (Gemini)', 'Status (Gemini)', 'Grade', 'Score /20'].map(h => <th key={h} className="px-5 py-3 font-semibold uppercase tracking-wider text-[11px] whitespace-nowrap">{h}</th>)}</tr></thead><tbody>{filtered.map(m => (<tr key={m.symbol} onClick={() => onSelect(m)} className={`border-b border-[#E8E0D3] hover:bg-[#FAF7F2] cursor-pointer ${selected?.symbol === m.symbol ? 'bg-[#FAF7F2]' : ''}`}><td className="px-5 py-4 font-serif font-semibold tracking-tight whitespace-nowrap">{m.symbol}</td><td className="px-5 py-4 font-mono tabular font-semibold whitespace-nowrap">{fmt(m.symbol, m.price)}</td><td className="px-5 py-4"><Badge tone={m.bias4H === 'UPTREND' ? 'green' : m.bias4H === 'DOWNTREND' ? 'red' : 'gray'}>{m.bias4H}</Badge></td><td className="px-5 py-4 text-[#6B655A] whitespace-nowrap">{m.structure1H}</td><td className="px-5 py-4 text-[#6B655A] whitespace-nowrap" title={m.liquidityFull}>{m.liquidity}</td><td className="px-5 py-4 text-[#6B655A] whitespace-nowrap">{m.zone}</td><td className="px-5 py-4 text-[#6B655A] max-w-[160px] truncate" title={m.entryModel}>{m.entryModel}</td><td className="px-5 py-4 whitespace-nowrap" title={m.alertReason}><Badge tone={m.alertType === 'BUY SIGNAL' || m.alertType?.includes('BULLISH') ? 'green' : m.alertType === 'SELL SIGNAL' || m.alertType?.includes('BEARISH') ? 'red' : m.alertType === 'NO ALERT' ? 'gray' : 'amber'}>{m.alertType}</Badge></td><td className="px-5 py-4"><Badge tone={m.status === 'CONFIRMED' ? 'green' : m.status === 'TESTING' ? 'amber' : m.status === 'INVALIDATED' ? 'red' : 'gray'}>{m.status}</Badge></td><td className="px-5 py-4"><Badge tone={m.grade === 'A+' ? 'green' : m.grade === 'A' ? 'green' : m.grade === 'B' ? 'amber' : 'gray'}>{m.grade}</Badge></td><td className="px-5 py-4 font-mono font-semibold tabular whitespace-nowrap">{m.score}/20</td></tr>))}</tbody></table></div>
      {filtered.length === 0 && <div className="p-8 text-center text-[#6B655A] text-[13px]">{live ? (filter === 'CONFIRMED' ? 'No CONFIRMED signals live right now. Check Trade History — CONFIRMED signals stay there for 4H even if the next scan goes WAITING.' : 'No valid setup currently. Monitoring the market for confirmation.') : 'Backend not reachable. Start backend: cd backend → npm run dev'}</div>}

      {/* INTEGRATED: Persisted alert history — survives refresh via Upstash */}
      {alertHistory.length > 0 && (
        <div className="px-5 py-4 border-t border-[#E8E0D3]">
          <div className="text-[12px] font-semibold text-[#6B655A] mb-2">📩 Alert History — persisted (survives refresh)</div>
          <div className="space-y-1">
            {alertHistory.slice(0, 10).map((a, i) => (
              <div key={i} className="text-[12px] text-[#6B655A] flex justify-between gap-3">
                <span><b className="text-[#1A1815]">{a.symbol}</b> → {a.alertType} @ {fmt(a.symbol, a.livePrice ?? a.price)} {a.score20 ? `• ${a.score20}/20` : ''}</span>
                <span className="text-[#A8A094] whitespace-nowrap">{new Date(a.savedAt || a.time).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
