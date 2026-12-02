import { useEffect, useState } from 'react';
import { fetchScanner } from '../lib/api';

function Badge({ children, tone }) {
  const c = {
    green: 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20',
    red: 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20',
    amber: 'bg-[#C6A664]/15 text-[#A98A4A] border-[#C6A664]/30',
    gray: 'bg-[#FAF7F2] text-[#6B655A] border-[#E8E0D3]',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
}

const ALLOWED = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];

// INTEGRATED FIX: Same fmt as App.jsx — was toLocaleString() -> EURUSD 1.08386 showed as 1.084
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}

function shortLiquidity(d) {
  const swept = d.liquidity?.swept || '';
  if (/buy/i.test(swept)) return 'Buy Sweep';
  if (/sell/i.test(swept)) return 'Sell Sweep';
  if (d.liquidity?.sweepReversal?.isReversal) return d.liquidity.sweepReversal.type;
  if (swept) return swept;
  return '—';
}

export default function Scanner({ onSelect, selected }) {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');

  useEffect(() => {
    let mounted = true;
    const load = async (force = false) => {
      try {
        // INTEGRATED FIX: Was fetchScanner() every 60s but api.js caches 5 min, so flips looked stuck.
        // Now: first load uses cache (fast), interval passes force=true (fresh scan).
        const res = await fetchScanner(force);
        const data = Array.isArray(res) ? res : res?.data;
        if (!mounted) return;
        if (data && data.length) {
          const seen = new Set();
          const filteredData = data.filter(d => {
            if (!ALLOWED.includes(d.symbol)) return false;
            if (seen.has(d.symbol)) return false;
            seen.add(d.symbol);
            return true;
          });
          setRows(filteredData.map(d => ({
            symbol: d.symbol,
            price: d.price,
            bias4H: d.trend === 'Bullish' ? 'UPTREND' : d.trend === 'Bearish' ? 'DOWNTREND' : 'NEUTRAL',
            structure1H: d.structure?.type || 'NONE',
            liquidity: shortLiquidity(d),
            liquidityFull: d.liquidity?.swept ? `${d.liquidity.swept} Sweep` : '—',
            zone: d.direction ? `${d.direction} Zone` : '—',
            confirm: d.status,
            status: d.status,
            score: d.score?.total ?? 0,
            scoreLabel: d.score?.label || 'Avoid',
            grade: d.score?.grade || d.grade || 'C',
            entryModel: d.entryModel || d.entry_model || '—',
            entryTf: d.entryTf || d.tf || '1H',
            engine: d,
          })));
          setStatus('live');
          setError('');
        } else {
          setStatus('offline');
          setError('Backend returned empty data');
        }
      } catch (e) {
        if (!mounted) return;
        console.error('Scanner fetch failed:', e.message);
        setStatus('offline');
        setError(e.message);
        setRows([]);
      }
    };
    load(false);
    const t = setInterval(() => load(true), 60000);
    return () => { mounted = false; clearInterval(t); };
  }, []);

  const filtered = rows.filter(r => r.symbol.includes(query.toUpperCase()) && (filter === 'All' || r.status === filter));
  const live = status === 'live';

  return (
    <section className="card overflow-hidden !p-0">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-[#E8E0D3]">
        <h2 className="font-serif font-semibold tracking-tight text-[16px]">Market Scanner</h2>
        <span className={`text-[11px] px-3 py-1 rounded-full border font-semibold ${status === 'live' ? 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20' : status === 'loading' ? 'bg-[#C6A664]/10 text-[#A98A4A] border-[#C6A664]/30' : 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20'}`}>
          {status === 'live' ? '● LIVE • Backend' : status === 'loading' ? '○ CONNECTING • Waiting for first scan (~60s)...' : '○ OFFLINE • Backend not reachable'}
        </span>
        {status === 'offline' && error && <span className="text-[11px] text-[#8E3B3B] font-medium">{error} — check backend terminal</span>}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search..." className="ml-auto bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-4 py-2 text-[12px] outline-none w-[160px] placeholder:text-[#A8A094]" />
        <div className="flex gap-1 bg-[#FAF7F2] border border-[#E8E0D3] rounded-full p-1">{['All', 'CONFIRMED', 'TESTING', 'WAITING', 'INVALIDATED'].map(f => <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap ${filter === f ? 'bg-[#1A1815] text-white' : 'text-[#6B655A] hover:text-[#1A1815]'}`}>{f}</button>)}</div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] min-w-[1180px]">
          <thead><tr className="text-left text-[#A8A094] border-b border-[#E8E0D3] bg-[#FAF7F2]">{['Instrument', 'Price', '4H Bias', '1H Structure', 'Liquidity', 'Active Zone', 'Entry Model', 'Entry Confirm', 'Status', 'Grade', 'Score'].map(h => <th key={h} className="px-5 py-3 font-semibold uppercase tracking-wider text-[11px] whitespace-nowrap">{h}</th>)}</tr></thead>
          <tbody>{filtered.map(m => (
            <tr key={m.symbol} onClick={() => onSelect(m)} className={`border-b border-[#E8E0D3] hover:bg-[#FAF7F2] cursor-pointer ${selected?.symbol === m.symbol ? 'bg-[#FAF7F2]' : ''}`}>
              <td className="px-5 py-4 font-serif font-semibold tracking-tight whitespace-nowrap">{m.symbol}</td>
              <td className="px-5 py-4 font-mono tabular font-semibold whitespace-nowrap">{fmt(m.symbol, m.price)}</td>
              <td className="px-5 py-4"><Badge tone={m.bias4H === 'UPTREND' ? 'green' : m.bias4H === 'DOWNTREND' ? 'red' : 'gray'}>{m.bias4H}</Badge></td>
              <td className="px-5 py-4 text-[#6B655A] whitespace-nowrap">{m.structure1H}</td>
              <td className="px-5 py-4 text-[#6B655A] whitespace-nowrap" title={m.liquidityFull}>{m.liquidity}</td>
              <td className="px-5 py-4 text-[#6B655A] whitespace-nowrap">{m.zone}</td>
              <td className="px-5 py-4 text-[#6B655A] max-w-[160px] truncate" title={m.entryModel}>{m.entryModel}</td>
              <td className="px-5 py-4"><Badge tone={m.status === 'CONFIRMED' ? 'green' : m.status === 'TESTING' ? 'amber' : 'gray'}>{m.confirm}</Badge></td>
              <td className="px-5 py-4"><Badge tone={m.status === 'CONFIRMED' ? 'green' : m.status === 'TESTING' ? 'amber' : m.status === 'INVALIDATED' ? 'red' : 'gray'}>{m.status}</Badge></td>
              <td className="px-5 py-4"><Badge tone={m.grade === 'A+' ? 'green' : m.grade === 'A' ? 'green' : m.grade === 'B' ? 'amber' : 'gray'}>{m.grade}</Badge></td>
              <td className="px-5 py-4 font-mono font-semibold tabular whitespace-nowrap">{m.score}/16</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {status === 'loading' && <div className="p-8 text-center text-[#6B655A] text-[13px]">Loading live scanner from backend... First scan takes ~50-60s (Twelve Data queue). Please wait, don't refresh.</div>}
      {status !== 'loading' && filtered.length === 0 && <div className="p-8 text-center text-[#6B655A] text-[13px]">{live ? 'No valid setup currently. Monitoring the market for confirmation.' : 'Backend not reachable. Start backend: cd backend → npm run dev'}</div>}
    </section>
  );
}