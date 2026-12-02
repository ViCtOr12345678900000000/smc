import { useEffect, useState } from 'react';
import { fetchScanner } from '../lib/api';

function Badge({ children, tone }) {
  const c = {
    green: 'bg-black text-white border-black',
    red: 'bg-white text-black border-black',
    amber: 'bg-zinc-100 text-zinc-800 border-zinc-200',
    gray: 'bg-zinc-100 text-zinc-500 border-zinc-200',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-full ${c}`}>{children}</span>;
}

const ALLOWED = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];

export default function Scanner({ onSelect, selected }) {
  // FIXED: start EMPTY, not MARKETS mock. Mock was why you saw XAGUSD + fake CONFIRMED
  const [rows, setRows] = useState([]);
  const [live, setLive] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const res = await fetchScanner();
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
            liquidity: d.liquidity?.swept ? `${d.liquidity.swept} Sweep` : '—',
            zone: d.direction ? `${d.direction} Zone` : '—',
            confirm15M: d.status,
            status: d.status,
            score: d.score?.total ?? 0,
            scoreLabel: d.score?.label || 'Avoid',
            engine: d,
          })));
          setLive(true);
          setError('');
        } else {
          setError('Backend returned empty data');
          setLive(false);
        }
      } catch (e) {
        if (!mounted) return;
        console.error('Scanner fetch failed:', e.message);
        setLive(false);
        setError(e.message);
        setRows([]); // FIXED: never fall back to mock
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    const t = setInterval(load, 60000);
    return () => { mounted = false; clearInterval(t); };
  }, []);

  const filtered = rows.filter(r => r.symbol.includes(query.toUpperCase()) && (filter === 'All' || r.status === filter));

  return (
    <section className="card overflow-hidden !p-0">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-zinc-200">
        <h2 className="font-bold tracking-tight text-[15px]">Market Scanner</h2>
        <span className={`text-[11px] px-3 py-1 rounded-full border font-semibold ${live ? 'bg-black text-white border-black' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>{live ? '● LIVE • Backend' : '○ OFFLINE • Backend not reachable'}</span>
        {error && <span className="text-[11px] text-red-600 font-medium">{error} — check backend terminal</span>}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search..." className="ml-auto bg-zinc-100 rounded-full px-4 py-2 text-[12px] outline-none w-[160px] placeholder:text-zinc-400" />
        <div className="flex gap-1 bg-zinc-100 rounded-full p-1">{['All', 'CONFIRMED', 'TESTING', 'WAITING', 'INVALIDATED'].map(f => <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full ${filter === f ? 'bg-black text-white' : 'text-zinc-500 hover:text-black'}`}>{f}</button>)}</div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] min-w-[900px]">
          <thead><tr className="text-left text-zinc-400 border-b border-zinc-200 bg-zinc-50/80">{['Instrument', 'Price', '4H Bias', '1H Structure', 'Liquidity', 'Active Zone', '15M Confirm', 'Status', 'Score'].map(h => <th key={h} className="px-5 py-3 font-semibold uppercase tracking-wider text-[11px]">{h}</th>)}</tr></thead>
          <tbody>{filtered.map(m => (
            <tr key={m.symbol} onClick={() => onSelect(m)} className={`border-b border-zinc-100 hover:bg-zinc-50 cursor-pointer ${selected?.symbol === m.symbol ? 'bg-zinc-50' : ''}`}>
              <td className="px-5 py-4 font-bold tracking-tight">{m.symbol}</td>
              <td className="px-5 py-4 font-mono tabular font-semibold">{m.price?.toLocaleString()}</td>
              <td className="px-5 py-4"><Badge tone={m.bias4H === 'UPTREND' ? 'green' : m.bias4H === 'DOWNTREND' ? 'red' : 'gray'}>{m.bias4H}</Badge></td>
              <td className="px-5 py-4 text-zinc-600">{m.structure1H}</td>
              <td className="px-5 py-4 text-zinc-600">{m.liquidity}</td>
              <td className="px-5 py-4 text-zinc-600">{m.zone}</td>
              <td className="px-5 py-4"><Badge tone={m.status === 'CONFIRMED' ? 'green' : m.status === 'TESTING' ? 'amber' : 'gray'}>{m.confirm15M}</Badge></td>
              <td className="px-5 py-4"><Badge tone={m.status === 'CONFIRMED' ? 'green' : m.status === 'TESTING' ? 'amber' : m.status === 'INVALIDATED' ? 'red' : 'gray'}>{m.status}</Badge></td>
              <td className="px-5 py-4 font-mono font-bold tabular">{m.score}/14</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {loading && <div className="p-8 text-center text-zinc-500 text-[13px]">Loading live scanner from backend...</div>}
      {!loading && filtered.length === 0 && <div className="p-8 text-center text-zinc-500 text-[13px]">{live ? 'No valid setup currently. Monitoring the market for confirmation.' : 'Backend not reachable. Start backend: cd backend → npm run dev'}</div>}
    </section>
  );
}