import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, TrendingUp, AlertCircle, GitCompare } from 'lucide-react';
import { RollingValue } from '../lib/rollingValue';
import { computeTradeStats } from '../lib/tradeStats';
import { API_URL, fetchHistory, fetchSystemEvaluations } from '../lib/api';
import { selectSystemScore, identifyScoreSystem } from '../lib/scoreSelection';

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const fmt = (symbol, value) => value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(DECIMALS[symbol] ?? 2);
const dateOf = t => new Date(t.closedAt || t.updatedAt || t.createdAt || t.confirmedAt || 0).getTime();
const originOf = t => identifyScoreSystem(t) || 'UNKNOWN';
const isClosed = t => ['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'].includes(String(t.result || '').toUpperCase());

function summarize(rows) {
  const closed = rows.filter(t => ['WIN', 'LOSS', 'BE'].includes(String(t.result || '').toUpperCase())).sort((a, b) => dateOf(a) - dateOf(b));
  const resolved = rows.filter(isClosed);
  const wins = closed.filter(t => t.result === 'WIN');
  const losses = closed.filter(t => t.result === 'LOSS');
  const grossWin = wins.reduce((s, t) => s + Math.max(0, Number(t.pnlR) || 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + Math.min(0, Number(t.pnlR) || 0), 0));
  const totalR = closed.reduce((s, t) => s + (Number(t.pnlR) || 0), 0);
  let equity = 0, peak = 0, maxDD = 0;
  for (const t of closed) {
    equity += Number(t.pnlR) || 0;
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, peak - equity);
  }
  const open = rows.filter(t => !isClosed(t) && !['CANCELLED'].includes(String(t.result || '').toUpperCase()));
  const be = closed.filter(t => t.result === 'BE').length;
  return {
    signals: rows.length, open: open.length, closed: resolved.length,
    wins: wins.length, losses: losses.length, be,
    winRate: closed.length ? wins.length / closed.length * 100 : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null,
    expectancy: closed.length ? totalR / closed.length : null,
    totalR, maxDD,
  };
}

function segmentBreakdown(rows, dimension, getKey) {
  const buckets = new Map();
  for (const trade of rows) {
    const key = getKey(trade) || 'Unknown';
    const list = buckets.get(key) || [];
    list.push(trade); buckets.set(key, list);
  }
  return [...buckets.entries()].map(([segment, items]) => {
    const closed = items.filter(t => ['WIN', 'LOSS', 'BE'].includes(String(t.result || '').toUpperCase()));
    const wins = closed.filter(t => t.result === 'WIN').length;
    const losses = closed.filter(t => t.result === 'LOSS').length;
    return { dimension, segment, signals: items.length, closed: closed.length, winRate: closed.length ? `${(wins / closed.length * 100).toFixed(1)}%` : '—', netR: closed.reduce((sum, t) => sum + (Number(t.pnlR) || 0), 0) };
  }).sort((a, b) => b.signals - a.signals);
}

function Metric({ label, value, note, positive }) {
  return <div className={`card p-4 min-w-0${/drawdown/i.test(label) ? ' smc-drawdown' : ''}`}><p className="text-[10px] uppercase tracking-wider text-[var(--smc-faint)] font-bold">{label}</p><p className={`text-[21px] font-semibold mt-1 tabular ${positive === true ? 'text-[var(--smc-accent-text)]' : positive === false ? 'text-rose-700' : 'text-[var(--smc-text)]'}`}><RollingValue value={value}/></p>{note && <p className="text-[10px] text-[var(--smc-faint)] mt-1">{note}</p>}</div>;
}
function SystemPanel({ title, subtitle, stats, tone }) {
  const engine = tone === 'engine';
  const color = engine ? 'text-violet-700' : 'text-[var(--smc-accent-text)]';
  const border = engine ? 'border-violet-200' : 'border-[var(--smc-border)]';
  const pf = stats.profitFactor == null ? '—' : stats.profitFactor === Infinity ? '∞' : `${stats.profitFactor.toFixed(2)}x`;
  const wr = stats.winRate == null ? '—' : `${stats.winRate.toFixed(1)}%`;
  const exp = stats.expectancy == null ? '—' : `${stats.expectancy >= 0 ? '+' : ''}${stats.expectancy.toFixed(2)}R`;
  return <section className={`rounded-[22px] border ${border} bg-[var(--smc-surface)] p-4 sm:p-5 shadow-sm`}>
    <div className="flex items-center justify-between gap-3 mb-4"><div><div className={`text-[11px] font-extrabold tracking-[0.14em] uppercase ${color}`}>{title}</div><p className="text-[11px] text-zinc-400 mt-1">{subtitle}</p></div><span className={`w-9 h-9 rounded-xl flex items-center justify-center ${engine ? 'bg-[var(--smc-subtle)] text-violet-700' : 'bg-[var(--smc-surface)] text-[var(--smc-accent-text)]'}`}>{engine ? <GitCompare size={18}/> : <Activity size={18}/>}</span></div>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
      <Metric label="Signals" value={stats.signals} note={`${stats.open} open · ${stats.closed} closed`}/>
      <Metric label="Win rate" value={wr} note={`${stats.wins}W · ${stats.losses}L · ${stats.be} BE`}/>
      <Metric label="Profit factor" value={pf} note="Gross profit ÷ gross loss"/>
      <Metric label="Expectancy" value={exp} note="Average R per closed trade" positive={stats.expectancy == null ? null : stats.expectancy >= 0}/>
      <Metric label="Net result" value={`${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R`} note="Closed trades only" positive={stats.totalR >= 0}/>
      <Metric label="Max drawdown" value={`${stats.maxDD.toFixed(2)}R`} note="Peak-to-trough in closed-trade order" positive={false}/>
    </div>
  </section>;
}

export default function DualSystemDashboard() {
  const [trades, setTrades] = useState([]);
  const [evaluations, setEvaluations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [marketFilter, setMarketFilter] = useState(() => localStorage.getItem('dualLab.marketFilter') || 'ALL');
  const load = useCallback(async () => {
    try {
      setError('');
      const [payload, evaluationPayload] = await Promise.all([fetchHistory(), fetchSystemEvaluations(500)]);
      const rows = Array.isArray(payload) ? payload : (payload.trades || payload.data || []);
      setTrades(Array.isArray(rows) ? rows : []);
      setEvaluations(Array.isArray(evaluationPayload?.evaluations) ? evaluationPayload.evaluations : []);
      setLastUpdated(new Date());
    } catch (e) { setError(e.message || 'Unable to load signal history'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); const timer = setInterval(load, 30000); return () => clearInterval(timer); }, [load]);

  const markets = useMemo(() => [...new Set(trades.map(t => t.symbol).filter(Boolean))].sort(), [trades]);
  const visibleTrades = useMemo(() => marketFilter === 'ALL' ? trades : trades.filter(t => t.symbol === marketFilter), [trades, marketFilter]);
  useEffect(() => { localStorage.setItem('dualLab.marketFilter', marketFilter); }, [marketFilter]);
  const grouped = useMemo(() => {
    const engine = visibleTrades.filter(t => originOf(t) === 'ENGINE');
    const gemini = visibleTrades.filter(t => originOf(t) === 'GEMINI');
    const unknown = visibleTrades.filter(t => originOf(t) === 'UNKNOWN');
    return { engine, gemini, unknown, engineStats: summarize(engine), geminiStats: summarize(gemini) };
  }, [visibleTrades]);
  const combined = useMemo(() => computeTradeStats(visibleTrades), [visibleTrades]);
  const recent = useMemo(() => [...visibleTrades].sort((a, b) => dateOf(b) - dateOf(a)).slice(0, 20), [visibleTrades]);
  const evaluationStats = useMemo(() => Object.fromEntries(['ENGINE','GEMINI'].map(system => { const rows = evaluations.filter(e => e.system === system && (marketFilter === 'ALL' || e.symbol === marketFilter)); const scored = rows.filter(e => selectSystemScore(e, system) != null); const counts = Object.fromEntries(['CONFIRMED','TESTING','WAITING','UNAVAILABLE','OFF'].map(status => [status, rows.filter(e => e.status === status).length])); return [system, { total: rows.length, scored: scored.length, average: scored.length ? scored.reduce((sum,e)=>sum+selectSystemScore(e, system),0)/scored.length : null, counts, recent: rows.slice(0,10) }]; })), [evaluations, marketFilter]);
  const breakdown = useMemo(() => [
    ...segmentBreakdown(visibleTrades, 'Market', t => t.symbol),
    ...segmentBreakdown(visibleTrades, 'Timeframe', t => t.timeframe || t.tf || t.entryTf),
    ...segmentBreakdown(visibleTrades, 'Session', t => t.session),
    ...segmentBreakdown(visibleTrades, 'Direction', t => t.direction || t.side),
  ], [visibleTrades]);

  const manageTrade = async (trade, action) => {
    try {
      let endpoint = '';
      let body = {};
      if (action === 'partial') {
        const exitPrice = window.prompt(`Actual partial exit price for ${trade.symbol}:`);
        if (exitPrice == null) return;
        const percentClosed = window.prompt('What percentage of the original position did you close? (1–100)');
        if (percentClosed == null) return;
        const pnlR = window.prompt('R multiple reached by this partial exit before weighting (e.g. +0.60R or -0.10R):');
        if (pnlR == null) return;
        endpoint = 'partial'; body = { exitPrice: Number(exitPrice), percentClosed: Number(percentClosed), pnlR: Number(pnlR) };
      } else if (action === 'close') {
        const exitPrice = window.prompt(`Final exit price for the remaining ${trade.symbol} position:`);
        if (exitPrice == null) return;
        const pnlR = window.prompt('R multiple reached by the remaining position before weighting (e.g. +1.20R or -0.50R):');
        if (pnlR == null) return;
        endpoint = 'close'; body = { exitPrice: Number(exitPrice), pnlR: Number(pnlR) };
      } else if (action === 'be') {
        if (!window.confirm('Move the recorded stop loss to the entry price? This will NOT close the trade.')) return;
        endpoint = 'be';
      } else if (action === 'cancel') {
        if (!window.confirm('Cancel this signal without counting it as a win or loss?')) return;
        endpoint = 'cancel';
      }
      const response = await fetch(`${API_URL}/api/history/${encodeURIComponent(trade.id)}/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || 'Unable to update trade');
      await load();
    } catch (e) { setError(e.message || 'Trade update failed'); }
  };


  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-violet-700"><GitCompare size={15}/> Independent system experiment</div><h1 className="text-[24px] sm:text-[28px] font-semibold mt-1">Dual-System Dashboard</h1><p className="text-[12px] text-zinc-500 mt-1">Your performance across every trade: manual, TS, and Gemini-confirmed.</p></div><div className="flex items-center gap-2"><select value={marketFilter} onChange={e => setMarketFilter(e.target.value)} className="px-3 py-2.5 rounded-full bg-[var(--smc-surface)] border border-[var(--smc-border)] text-[12px] font-semibold"><option value="ALL">All markets</option>{markets.map(m => <option key={m} value={m}>{m}</option>)}</select><button onClick={load} disabled={loading} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[var(--smc-surface)] border border-[var(--smc-border)] text-[12px] font-bold hover:border-[var(--smc-accent)] disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''}/> Refresh</button></div></div>
    {error && <div className="flex gap-2 items-start p-3.5 rounded-2xl bg-[var(--smc-subtle)] border border-rose-200 text-[12px] text-rose-700"><AlertCircle size={16} className="mt-0.5 shrink-0"/>{error}. Check that the backend is running and VITE_API_URL is correct.</div>}
    <div className="rounded-2xl border border-amber-200 bg-[var(--smc-subtle)]/70 px-4 py-3 text-[11px] leading-relaxed text-amber-900"><strong>Note:</strong> Positions are managed on Exness. Record exits here to keep the journal accurate.</div>
    {loading && !trades.length ? <div className="card p-10 text-center text-[13px] text-zinc-500">Loading independent trade records…</div> : <>
      <section className="rounded-[22px] border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4 sm:p-5 shadow-sm">
        <div className="mb-4"><div className="text-[11px] font-extrabold tracking-[0.14em] uppercase text-[var(--smc-accent-text)]">Performance</div><p className="text-[11px] text-zinc-400 mt-1">All trades: manual, TS, and Gemini-confirmed. Open trades are counted separately; BE is excluded from win rate.</p></div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <Metric label="Closed trades" value={combined.closed} note={`${combined.open} open`}/>
          <Metric label="Win rate" value={combined.winRate == null ? '—' : `${combined.winRate.toFixed(1)}%`} note={`${combined.wins}W · ${combined.losses}L · ${combined.be} BE`}/>
          <Metric label="Net result" value={`${combined.netR >= 0 ? '+' : ''}${combined.netR.toFixed(2)}R`} note="Closed trades only" positive={combined.netR >= 0}/>
          <Metric label="Expectancy" value={combined.expectancy == null ? '—' : `${combined.expectancy >= 0 ? '+' : ''}${combined.expectancy.toFixed(2)}R`} note="Average R per closed trade" positive={combined.expectancy == null ? null : combined.expectancy >= 0}/>
          <Metric label="Profit factor" value={combined.profitFactor == null ? '—' : combined.profitFactor === Infinity ? '∞' : `${combined.profitFactor.toFixed(2)}x`} note="Gross profit ÷ gross loss"/>
          <Metric label="Max drawdown" value={`${combined.maxDD.toFixed(2)}R`} note="Peak-to-trough in closed-trade order" positive={false}/>
        </div>
      </section>
      <div className="pt-2"><h2 className="text-[15px] font-semibold text-zinc-700">Signal evaluations (not your trades)</h2><p className="text-[11px] text-zinc-400 mt-1">Score snapshots from each system. These show whether the signals would have worked, not what you traded.</p></div>
      <section className="grid lg:grid-cols-2 gap-4">{['ENGINE','GEMINI'].map(system => { const e=evaluationStats[system]; const engine=system==='ENGINE'; return <div key={system} className={`rounded-2xl border p-4 ${engine?'border-violet-200 bg-[var(--smc-subtle)]/20':'border-amber-200 bg-[var(--smc-subtle)]/20'}`}><div className="flex items-center justify-between"><h2 className="font-bold text-sm">{engine?'SMC Engine':'Gemini'} · Evaluation log</h2><span className="text-[10px] text-zinc-500">5-minute snapshots</span></div><div className="grid grid-cols-3 gap-2 mt-3"><Metric label="Evaluations" value={e.total}/><Metric label="Scored" value={e.scored}/><Metric label="Average score" value={e.average==null?'—':`${e.average.toFixed(1)}/20`}/></div><div className="flex flex-wrap gap-2 mt-3 text-[10px]">{Object.entries(e.counts).map(([status,count])=><span key={status} className="rounded-full bg-[var(--smc-surface)] border border-zinc-200 px-2 py-1">{status}: <b>{count}</b></span>)}</div><div className="mt-3 text-[10px] text-zinc-500">Latest: {e.recent.slice(0,4).map(x=>`${x.symbol} ${selectSystemScore(x, system)==null?'—':`${selectSystemScore(x, system)}/20`} ${x.status}`).join(' · ') || 'No evaluation snapshots yet'}</div></div>; })}</section>
      <section className="card overflow-hidden"><div className="p-4 sm:p-5 border-b border-[var(--smc-border)]"><h2 className="text-[17px] font-semibold">Score evaluation comparison</h2><p className="text-[11px] text-zinc-400 mt-1">Independent score snapshots are logged even when a setup is only TESTING or WAITING. These are evaluation counts, not trade outcomes.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-[11px]"><thead className="bg-[var(--smc-surface)] text-zinc-400"><tr>{['System','Time','Market','TF','Status','Direction','Score','Price'].map(h=><th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">{h}</th>)}</tr></thead><tbody>{evaluations.filter(e=>marketFilter==='ALL'||e.symbol===marketFilter).slice(0,30).map(e=><tr key={e.id} className="border-t border-[var(--smc-border)]"><td className="px-4 py-2 font-bold">{e.system}</td><td className="px-4 py-2 whitespace-nowrap text-zinc-500">{e.updatedAt?new Date(e.updatedAt).toLocaleString():'—'}</td><td className="px-4 py-2 font-bold">{e.symbol}</td><td className="px-4 py-2">{e.tf}</td><td className="px-4 py-2">{e.status}</td><td className="px-4 py-2">{e.direction}</td><td className="px-4 py-2 font-mono">{selectSystemScore(e, e.system)==null?'—':`${selectSystemScore(e, e.system)}/20`}</td><td className="px-4 py-2 font-mono">{fmt(e.symbol,e.price)}</td></tr>)}</tbody></table>{!evaluations.length&&<div className="p-6 text-center text-xs text-zinc-400">No score evaluations recorded yet. New scanner cycles will populate this section.</div>}</div></section>
      <section className="card overflow-hidden"><div className="p-4 sm:p-5 border-b border-[var(--smc-border)]"><h2 className="text-[17px] font-semibold">Performance breakdown</h2><p className="text-[11px] text-zinc-400 mt-1">By market, timeframe, session and direction. BE is included as a resolved trade; expired signals are excluded from win-rate calculations.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[680px] text-[11px]"><thead className="bg-[var(--smc-surface)] text-zinc-400"><tr>{['Dimension','Segment','Signals','Resolved','Win rate','Net R'].map(h=><th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">{h}</th>)}</tr></thead><tbody>{breakdown.map((r,i)=><tr key={`${r.dimension}-${r.segment}-${i}`} className="border-t border-[var(--smc-border)]"><td className="px-4 py-2 text-zinc-500">{r.dimension}</td><td className="px-4 py-2 font-semibold">{r.segment}</td><td className="px-4 py-2">{r.signals}</td><td className="px-4 py-2">{r.closed}</td><td className="px-4 py-2">{r.winRate}</td><td className={`px-4 py-2 font-mono ${r.netR >= 0 ? 'text-[var(--smc-accent-text)]' : 'text-rose-700'}`}>{r.netR >= 0 ? '+' : ''}{r.netR.toFixed(2)}R</td></tr>)}</tbody></table></div></section>
      <section className="card overflow-hidden"><div className="p-4 sm:p-5 border-b border-[var(--smc-border)] flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-[17px] font-semibold">Recent signal ledger</h2><p className="text-[11px] text-zinc-400 mt-1">Latest 20 records · refreshes every 30 seconds</p></div><span className="text-[10px] text-zinc-400">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : 'Not yet updated'}</span></div>
        {!recent.length ? <div className="p-9 text-center"><p className="text-[13px] font-semibold text-zinc-600">No recorded signals yet</p><p className="text-[11px] text-zinc-400 mt-1">Once either system publishes a signal, it will appear here.</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1100px] text-[11px]"><thead className="bg-[var(--smc-surface)] text-zinc-400"><tr>{['System','Time','Market','Direction','Entry','SL','TP1','Score','Result','Realized R','Manage'].map(h=><th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">{h}</th>)}</tr></thead><tbody>{recent.map((t, i) => { const engine = originOf(t) === 'ENGINE'; const result = String(t.result || 'OPEN').toUpperCase(); const dir = String(t.side || t.direction || '').toUpperCase(); return <tr key={t.id || i} className="border-t border-[var(--smc-border)]"><td className="px-4 py-3"><span className={`px-2 py-1 rounded-full font-bold ${engine ? 'bg-[var(--smc-subtle)] text-violet-700' : 'bg-[var(--smc-surface)] text-[var(--smc-accent-text)]'}`}>{engine ? 'SMC ENGINE' : 'GEMINI'}</span></td><td className="px-4 py-3 whitespace-nowrap text-zinc-500">{dateOf(t) ? new Date(dateOf(t)).toLocaleString() : '—'}</td><td className="px-4 py-3 font-bold">{t.symbol || '—'}</td><td className={`px-4 py-3 font-bold ${dir.includes('SELL') || dir.includes('BEAR') || dir.includes('SHORT') ? 'text-rose-700' : 'text-[var(--smc-accent-text)]'}`}>{dir || '—'}</td><td className="px-4 py-3 font-mono">{fmt(t.symbol,t.entry)}</td><td className="px-4 py-3 font-mono">{fmt(t.symbol,t.sl)}</td><td className="px-4 py-3 font-mono">{fmt(t.symbol,t.tp1)}</td><td className="px-4 py-3 font-mono">{(originOf(t)==='GEMINI' ? selectSystemScore(t,'GEMINI') : originOf(t)==='ENGINE' ? selectSystemScore(t,'ENGINE') : null) ?? '—'}/20</td><td className="px-4 py-3"><span className={`px-2 py-1 rounded-full font-bold ${result === 'WIN' ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : result === 'LOSS' ? 'bg-[var(--smc-subtle)] text-rose-700' : result === 'BE' ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : 'bg-[var(--smc-subtle)] text-zinc-600'}`}>{result}</span></td><td className="px-4 py-3 font-mono">{Number(t.pnlR) !== 0 || ['WIN','LOSS','BE'].includes(result) ? `${Number(t.pnlR) > 0 ? '+' : ''}${(Number(t.pnlR) || 0).toFixed(2)}R` : '—'}{t.partials?.length ? <div className="text-[9px] text-zinc-400">{t.partials.length} partial(s) · {Number(t.partials.reduce((sum,p)=>sum+Number(p.percentClosed||0),0)).toFixed(0)}% closed</div> : null}</td><td className="px-4 py-3"><div className="flex flex-wrap gap-1 min-w-[220px]"><button disabled={isClosed(t)} onClick={() => manageTrade(t,'partial')} className="px-2 py-1 rounded bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] font-bold disabled:opacity-40">Partial close</button><button disabled={isClosed(t)} onClick={() => manageTrade(t,'close')} className="px-2 py-1 rounded bg-[var(--smc-subtle)] text-rose-700 font-bold disabled:opacity-40">Final close</button><button disabled={isClosed(t)} onClick={() => manageTrade(t,'be')} className="px-2 py-1 rounded bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] font-bold disabled:opacity-40">Move SL to BE</button><button disabled={isClosed(t)} onClick={() => manageTrade(t,'cancel')} className="px-2 py-1 rounded bg-[var(--smc-subtle)] text-zinc-700 font-bold disabled:opacity-40">Cancel</button></div></td></tr>; })}</tbody></table></div>}
      </section>
    </>}
    <div className="text-[10px] text-zinc-400 flex items-center gap-2"><TrendingUp size={13}/> Compare after a meaningful sample. A few trades are not enough to establish which system has an edge.</div>
  </div>;
}
