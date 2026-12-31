import { useEffect, useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { fetchHistory } from '../lib/api';
import { RollingValue } from '../lib/rollingValue';
import { computeTradeStats } from '../lib/tradeStats';

export default function Analytics(){
  const [curve, setCurve] = useState([]);
  const [meta, setMeta] = useState(null);
  const [gradeStats, setGradeStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [tradeLedger, setTradeLedger] = useState([]);
  const [source, setSource] = useState('backtest');

  useEffect(() => {
    fetchHistory().then(j => setTradeLedger(Array.isArray(j) ? j : (j?.trades || []))).catch(() => {});
    try {
      const histRaw = localStorage.getItem('backtestHistory');
      const parsed = histRaw ? JSON.parse(histRaw) : [];
      const hist = Array.isArray(parsed) ? parsed.filter(x => x && typeof x === 'object' && x.result) : [];
      // Fallback: old single-entry format
      if (!hist.length) {
        const saved = localStorage.getItem('lastBacktest');
        if (saved) { const legacy = JSON.parse(saved); if (legacy && legacy.result) hist.push(legacy); }
      }
      setHistory(hist);
      const entry = hist[0];
      if (entry) applyEntry(entry);
    } catch {}
    setLoading(false);
  }, []);

  const applyEntry = (entry) => {
    const eq = entry.result?.equityCurve || [];
    setCurve(eq);
    setMeta({ symbol: entry.symbol, tf: entry.tf, minScore: entry.minScore, minRR: entry.minRR, runAt: entry.runAt, totalTrades: entry.result?.totalTrades, winRate: entry.result?.winRate, netR: entry.result?.netR, maxDrawdown: entry.result?.maxDrawdown, finalEquity: entry.result?.finalEquity, profitFactor: entry.result?.profitFactor, expectancyR: entry.result?.expectancyR, recoveryFactor: entry.result?.recoveryFactor, bySetup: entry.result?.bySetup, byRegime: entry.result?.byRegime, validation: entry.result?.validation });
    // Grade breakdown — computed on Backtest page and saved with the run
    if (entry.result?.byGrade) setGradeStats(entry.result.byGrade);
    else setGradeStats(null);
  };

  const selectEntry = (idx) => {
    setSelectedIdx(idx);
    if (history[idx]) applyEntry(history[idx]);
  };

  const aggregate = useMemo(() => {
    const results = history.map(h => h?.result || {}).filter(r => Number.isFinite(Number(r.totalTrades)));
    const totalTrades = results.reduce((sum, r) => sum + (Number(r.totalTrades) || 0), 0);
    const weightedWins = results.reduce((sum, r) => sum + (Number(r.totalTrades) || 0) * (Number(r.winRate) || 0) / 100, 0);
    const netR = results.reduce((sum, r) => sum + (Number(r.netR) || 0), 0);
    const bestRun = results.reduce((best, r) => !best || Number(r.netR || 0) > Number(best.netR || 0) ? r : best, null);
    return { runs: results.length, totalTrades, winRate: totalTrades ? +(weightedWins / totalTrades * 100).toFixed(1) : 0, netR: +netR.toFixed(2), bestRun: bestRun ? Number(bestRun.netR || 0) : null };
  }, [history]);

  const dimensionStats = useMemo(() => {
    const rows = history.flatMap(h => (h.result?.trades || []).map(t => ({ ...t, symbol: t.symbol || h.symbol, tf: h.tf })));
    const build = key => {
      const groups = {};
      for (const row of rows) (groups[row[key] || 'UNKNOWN'] ||= []).push(row);
      return Object.entries(groups).map(([name, items]) => {
        const pnl = items.map(t => Number(t.netPnlR ?? t.pnlR ?? 0));
        const wins = pnl.filter(v => v > 0);
        const losses = pnl.filter(v => v < 0);
        const grossWin = wins.reduce((a,b)=>a+b,0);
        const grossLoss = Math.abs(losses.reduce((a,b)=>a+b,0));
        return { name, trades: items.length, winRate: items.length ? +(wins.length/items.length*100).toFixed(1) : 0, netR: +pnl.reduce((a,b)=>a+b,0).toFixed(2), profitFactor: grossLoss ? +(grossWin/grossLoss).toFixed(2) : null };
      }).sort((a,b)=>b.trades-a.trades);
    };
    return { instruments: build('symbol'), timeframes: build('tf') };
  }, [history]);

  // One performance block over every journal trade (manual, TS, Gemini-confirmed).
  // Cancelled trades are ignored. Open trades count separately. BE is in Net R and Expectancy, not in win rate.
  const perf = useMemo(() => {
    const s = computeTradeStats(tradeLedger);
    return { ...s, trades: s.closed };
  }, [tradeLedger]);

  const totalPnl = useMemo(() => {
    if (curve.length < 2) return 0;
    return Math.round((curve[curve.length - 1].equity - curve[0].equity) * 100) / 100;
  }, [curve]);

  const isIntraday = ['5m','15m','30m','1H'].includes(meta?.tf);
  const formatDay = (v) => {
    if (typeof v !== 'string' || !v.includes('T')) return v;
    // Intraday: MM-DD HH:mm, Daily+: MM-DD (was MM-DD for everything, unreadable on 5m/15m)
    return isIntraday ? `${v.slice(5,10)} ${v.slice(11,16)}` : v.slice(5,10);
  };

  const closedJournal = useMemo(() => tradeLedger
    .filter(t => ['WIN','LOSS','BE'].includes(String(t.result || '').toUpperCase()))
    .map(t => ({ ...t, _when: t.closedAt || t.createdAt || null, _tf: t.tf || t.timeframe || 'Unknown', _symbol: t.symbol || 'Unknown' }))
    .filter(t => t._when)
    .sort((a, b) => new Date(a._when) - new Date(b._when)), [tradeLedger]);

  const journalCurve = useMemo(() => {
    if (!closedJournal.length) return [];
    let cum = 0;
    return [{ day: closedJournal[0]._when, equity: 0 }, ...closedJournal.map(t => { cum += Number(t.pnlR) || 0; return { day: t._when, equity: +cum.toFixed(2) }; })];
  }, [closedJournal]);

  const journalDims = useMemo(() => {
    const build = key => {
      const groups = {};
      for (const row of closedJournal) (groups[row[key]] ||= []).push(row);
      return Object.entries(groups).map(([name, items]) => {
        const pnl = items.map(t => Number(t.pnlR) || 0);
        const wins = pnl.filter(v => v > 0);
        const losses = pnl.filter(v => v < 0);
        const gw = wins.reduce((a, b) => a + b, 0);
        const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
        return { name, trades: items.length, winRate: +(wins.length / items.length * 100).toFixed(1), netR: +pnl.reduce((a, b) => a + b, 0).toFixed(2), profitFactor: gl ? +(gw / gl).toFixed(2) : null };
      }).sort((a, b) => b.trades - a.trades);
    };
    return { instruments: build('_symbol'), timeframes: build('_tf') };
  }, [closedJournal]);

  const activeCurve = source === 'journal' ? journalCurve : curve;
  const activeDims = source === 'journal' ? journalDims : dimensionStats;

  return (
    <div className="space-y-4">
      <section className="space-y-3">
        <div><h3 className="font-semibold text-[16px]">Performance</h3><p className="text-[11px] text-zinc-400 mt-1">All trades: manual, TS, and Gemini-confirmed. Open trades are counted separately; BE trades are excluded from win rate.</p></div>
        <div className="rounded-2xl border border-slate-200 bg-[var(--smc-surface)] p-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
            <div><p className="text-zinc-400">Closed trades</p><b>{perf.trades}</b></div>
            <div><p className="text-zinc-400">Open</p><b>{perf.open}</b></div>
            <div><p className="text-zinc-400">Win rate</p><b>{perf.winRate==null?'—':`${perf.winRate}%`}</b></div>
            <div><p className="text-zinc-400">Net R</p><b className={perf.netR>=0?'text-[var(--smc-accent-text)]':'text-rose-700'}>{perf.netR>0?'+':''}{perf.netR}R</b></div>
            <div><p className="text-zinc-400">Expectancy</p><b>{perf.expectancy==null?'—':`${perf.expectancy}R`}</b></div>
            <div><p className="text-zinc-400">Profit factor</p><b>{perf.profitFactor==null?'—':perf.profitFactor===Infinity?'∞':`${perf.profitFactor}x`}</b></div>
            <div><p className="text-zinc-400">W / L</p><b>{perf.wins} / {perf.losses}</b></div>
            <div><p className="text-zinc-400">BE</p><b>{perf.be}</b></div>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap gap-2">
        {[['backtest','Backtest runs'],['journal','My journal trades']].map(([k,label]) => (
          <button key={k} type="button" onClick={() => setSource(k)} className={`rounded-full px-4 py-2 text-[12px] font-semibold border ${source === k ? 'smc-btn-blue bg-blue-600 text-white border-blue-600' : 'bg-[var(--smc-surface)] text-[var(--smc-muted)] border-[var(--smc-border)]'}`}>{label}</button>
        ))}
      </div>
      {source === 'journal' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[['Closed Trades', perf.trades], ['Open Trades', perf.open], ['Win Rate', perf.winRate == null ? '—' : `${perf.winRate}%`], ['Net R', `${perf.netR > 0 ? '+' : ''}${perf.netR}R`]].map(([label, value]) => (
            <div key={label} className="card p-4">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-faint)] font-bold">{label}</p>
              <p className="text-[20px] font-semibold text-[var(--smc-text)] mt-1 tabular"><RollingValue value={value}/></p>
            </div>
          ))}
        </div>
      )}
      {source === 'backtest' && history.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['Saved Runs', aggregate.runs],
            ['Trades Tested', aggregate.totalTrades],
            ['Weighted Win Rate', `${aggregate.winRate}%`],
            ['Combined Net R', `${aggregate.netR > 0 ? '+' : ''}${aggregate.netR}R`],
          ].map(([label, value]) => (
            <div key={label} className="card p-4">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-faint)] font-bold">{label}</p>
              <p className="text-[20px] font-semibold text-[var(--smc-text)] mt-1 tabular"><RollingValue value={value}/></p>
            </div>
          ))}
        </div>
      )}
      {(source === 'journal' ? closedJournal.length > 0 : history.length > 0) && (
        <section className="card p-5 space-y-3">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Cross-run performance by instrument & timeframe</h3>
          <div className="grid md:grid-cols-2 gap-4">
            {[['Instrument',activeDims.instruments],['Timeframe',activeDims.timeframes]].map(([label,items])=><div key={label}><p className="text-[12px] font-semibold mb-2">{label}</p>{items.length ? items.map(x=><div key={x.name} className="flex justify-between gap-2 border-b border-[var(--smc-border)] py-2 text-[11px]"><span>{x.name} · {x.trades} trades</span><span>{x.winRate}% · {x.netR}R · PF {x.profitFactor ?? '—'}</span></div>) : <p className="text-[11px] text-[var(--smc-faint)]">No completed backtest trades yet.</p>}</div>)}
          </div>
        </section>
      )}
      {source === 'backtest' && history.length > 1 && (
        <div className="card p-4 flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-[var(--smc-muted)] font-medium">Backtest:</span>
          <select value={selectedIdx} onChange={e => selectEntry(+e.target.value)} className="bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-full px-3 py-2 text-[13px] outline-none focus:bg-[var(--smc-surface)] focus:border-[var(--smc-accent)]">
            {history.map((h, i) => (
              <option key={i} value={i}>{h.symbol} {h.tf} • {h.result?.totalTrades ?? 0} trades • {h.result?.netR ?? 0}R • {h.runAt?.slice(0,10)}</option>
            ))}
          </select>
          <span className="text-[11px] text-[var(--smc-faint)] ml-auto">{history.length} saved runs — newest first</span>
        </div>
      )}
      <div className="card p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">{source === 'journal' ? 'Equity Curve — My Journal (cumulative R)' : 'Equity Curve — Real Backtest'}</h3>
          {activeCurve.length > 0 && <span className={`text-[12px] font-medium ${totalPnl >= 0 ? 'text-[var(--smc-accent-text)]' : 'text-rose-600'}`}>{totalPnl >= 0 ? '+' : ''}{source === 'journal' ? `${totalPnl}R` : `$${totalPnl.toLocaleString()}`} total</span>}
        </div>
        <p className="text-[11px] text-[var(--smc-muted)] mt-1">
          {loading ? 'Loading...' : source === 'journal' ? (activeCurve.length ? `${closedJournal.length} closed trades • ${perf.wins} wins • ${perf.losses} losses • ${perf.be} BE • Net ${perf.netR}R` : 'No closed journal trades yet') : curve.length ? `${meta?.symbol} ${meta?.tf} • ${meta?.totalTrades} trades • ${meta?.winRate}% win • ${meta?.netR}R net • Run on ${meta?.runAt?.slice(0,10)}` : 'No backtest yet — run one on the Backtest page.'}
        </p>
        {source === 'backtest' && curve.length > 0 && meta?.maxDrawdown != null && (
          <div className="flex flex-wrap gap-3 mt-3">
            <span className={`smc-drawdown text-[12px] font-medium px-3 py-1.5 rounded-full ${Number(meta.maxDrawdown) > 8 ? 'text-rose-700' : 'text-[var(--smc-muted)]'}`}>
              Max Drawdown: {meta.maxDrawdown}% {Number(meta.maxDrawdown) > 8 ? '— over typical 8-10% propfirm limit!' : '— within typical 8-10% propfirm limit'}
            </span>
            {meta?.finalEquity != null && <span className="text-[12px] font-medium px-3 py-1.5 rounded-full bg-[var(--smc-surface)] text-[var(--smc-muted)] border border-[var(--smc-border)]">Final Equity: ${Number(meta.finalEquity).toLocaleString()}</span>}
          </div>
        )}
        <div className="h-[280px] mt-4">
          {loading ? <div className="h-full flex items-center justify-center text-[13px] text-[var(--smc-muted)]">Loading...</div>
          : activeCurve.length === 0 ? <div className="h-full flex flex-col items-center justify-center gap-1 text-center"><span className="text-[13px] text-[var(--smc-muted)]">No real trades yet</span><span className="text-[11px] text-[var(--smc-faint)]">Go to Backtest page → Run Backtest → Come back here.</span></div>
          : <ResponsiveContainer><AreaChart data={activeCurve}><CartesianGrid stroke="#E8E0D3" vertical={false} /><XAxis dataKey="day" tickFormatter={formatDay} tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} /><YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} domain={['auto','auto']} /><Tooltip contentStyle={{background:'var(--smc-surface)',border:'1px solid #E8E0D3',borderRadius:12,boxShadow:'0 8px 24px rgba(26,24,21,0.08)'}} formatter={(v) => [`$${Number(v).toLocaleString(undefined,{maximumFractionDigits:2})}`, 'Equity']} /><Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2} /></AreaChart></ResponsiveContainer>}
        </div>
        {activeCurve.length > 0 && <p className="text-[11px] text-[var(--smc-faint)] mt-2">{source === 'journal' ? 'Source: your closed trades in the journal (manual, TS, and Gemini-confirmed).' : 'Source: Last backtest you ran. This is real engine data, not mock.'}</p>}
      </div>

      {source === 'backtest' && meta && (meta.profitFactor != null || meta.validation) && (
        <section className="card p-5 space-y-3">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Backtest quality diagnostics</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[12px]">
            <div><p className="text-[var(--smc-faint)]">Profit factor</p><b>{meta.profitFactor ?? '—'}</b></div>
            <div><p className="text-[var(--smc-faint)]">Expectancy</p><b>{meta.expectancyR ?? 0}R</b></div>
            <div><p className="text-[var(--smc-faint)]">Recovery factor</p><b>{meta.recoveryFactor ?? '—'}</b></div>
            <div><p className="text-[var(--smc-faint)]">Out-of-sample trades</p><b>{meta.validation?.outOfSampleTradeCount ?? 0}</b></div>
          </div>
          <p className="text-[11px] text-[var(--smc-muted)]">The chronological holdout result is descriptive only. A small sample or a single 70/30 split cannot establish durable profitability.</p>
          {[['Setup results',meta.bySetup],['Regime results',meta.byRegime]].map(([label,groups])=><div key={label}><p className="text-[12px] font-semibold mb-1">{label}</p><div className="grid md:grid-cols-2 gap-2">{Object.entries(groups || {}).map(([name,x])=><div key={name} className="flex justify-between rounded-lg bg-[var(--smc-surface)] px-3 py-2 text-[11px]"><span>{name} · {x.trades} trades</span><b>{x.winRate}% · {x.netR}R</b></div>)}</div></div>)}
        </section>
      )}

      {source === 'backtest' && gradeStats && (
        <div className="card p-5">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Win Rate by Grade — A+ / A / B</h3>
          <div className="grid grid-cols-3 gap-3 mt-4">
            {['A+', 'A', 'B'].map(g => (
              <div key={g} className="border border-[var(--smc-border)] rounded-xl p-3 text-center">
                <p className="font-serif font-semibold text-[18px]">{g}</p>
                <p className="text-[12px] text-[var(--smc-muted)] mt-1">{gradeStats[g]?.trades ?? 0} trades</p>
                <p className="text-[12px] font-medium mt-0.5">{gradeStats[g]?.winRate ?? 0}% WR • {gradeStats[g]?.netR ?? 0}R</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[var(--smc-faint)] mt-3">Compare grades across a meaningful sample. Small sample sizes can produce unstable win rates; this breakdown is descriptive, not predictive.</p>
        </div>
      )}
    </div>
  );
}