import { useEffect, useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { fetchHistory } from '../lib/api';

export default function Analytics(){
  const [curve, setCurve] = useState([]);
  const [meta, setMeta] = useState(null);
  const [gradeStats, setGradeStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [tradeLedger, setTradeLedger] = useState([]);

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

  const systemStats = useMemo(() => Object.fromEntries(['ENGINE','GEMINI'].map(system => {
    const rows = tradeLedger.filter(t => String(t.signalOrigin || (t.source === 'ENGINE_INDEPENDENT' ? 'ENGINE' : 'GEMINI')).toUpperCase() === system);
    const closed = rows.filter(t => ['WIN','LOSS','BE'].includes(String(t.result || '').toUpperCase()));
    const wins = closed.filter(t => t.result === 'WIN').length;
    const losses = closed.filter(t => t.result === 'LOSS').length;
    const netR = closed.reduce((sum,t)=>sum+(Number(t.pnlR)||0),0);
    const grossWin = closed.filter(t=>Number(t.pnlR)>0).reduce((sum,t)=>sum+Number(t.pnlR),0);
    const grossLoss = Math.abs(closed.filter(t=>Number(t.pnlR)<0).reduce((sum,t)=>sum+Number(t.pnlR),0));
    return [system,{signals:rows.length,closed:closed.length,winRate:closed.length?+(wins/closed.length*100).toFixed(1):null,profitFactor:grossLoss?+(grossWin/grossLoss).toFixed(2):grossWin?Infinity:null,expectancy:closed.length?+(netR/closed.length).toFixed(2):null,netR:+netR.toFixed(2),wins,losses}];
  })),[tradeLedger]);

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

  return (
    <div className="space-y-4">
      <section className="space-y-3">
        <div><h3 className="font-semibold text-[16px]">Independent live-trading performance</h3><p className="text-[11px] text-zinc-400 mt-1">Only manually resolved signal records are used. ENGINE and GEMINI remain separate.</p></div>
        <div className="grid md:grid-cols-2 gap-3">
          {['ENGINE','GEMINI'].map(system=>{const x=systemStats[system];const engine=system==='ENGINE';return <div key={system} className={`rounded-2xl border p-4 ${engine?'border-violet-200 bg-violet-50/40':'border-amber-200 bg-amber-50/40'}`}><p className={`text-xs font-extrabold ${engine?'text-violet-700':'text-amber-800'}`}>{engine?'SMC ENGINE':'GEMINI'}</p><div className="mt-3 grid grid-cols-3 gap-2 text-[11px]"><div><p className="text-zinc-400">Signals</p><b>{x.signals}</b></div><div><p className="text-zinc-400">Win rate</p><b>{x.winRate==null?'—':`${x.winRate}%`}</b></div><div><p className="text-zinc-400">Profit factor</p><b>{x.profitFactor==null?'—':x.profitFactor===Infinity?'∞':`${x.profitFactor}x`}</b></div><div><p className="text-zinc-400">Expectancy</p><b>{x.expectancy==null?'—':`${x.expectancy}R`}</b></div><div><p className="text-zinc-400">Net R</p><b className={x.netR>=0?'text-emerald-700':'text-rose-700'}>{x.netR>0?'+':''}{x.netR}R</b></div><div><p className="text-zinc-400">W / L</p><b>{x.wins} / {x.losses}</b></div></div></div>})}
        </div>
      </section>
      {history.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['Saved Runs', aggregate.runs],
            ['Trades Tested', aggregate.totalTrades],
            ['Weighted Win Rate', `${aggregate.winRate}%`],
            ['Combined Net R', `${aggregate.netR > 0 ? '+' : ''}${aggregate.netR}R`],
          ].map(([label, value]) => (
            <div key={label} className="card p-4">
              <p className="text-[10px] uppercase tracking-wider text-[#9A948A] font-bold">{label}</p>
              <p className="text-[20px] font-semibold text-[#1A1815] mt-1 tabular">{value}</p>
            </div>
          ))}
        </div>
      )}
      {history.length > 0 && (
        <section className="card p-5 space-y-3">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Cross-run performance by instrument & timeframe</h3>
          <div className="grid md:grid-cols-2 gap-4">
            {[['Instrument',dimensionStats.instruments],['Timeframe',dimensionStats.timeframes]].map(([label,items])=><div key={label}><p className="text-[12px] font-semibold mb-2">{label}</p>{items.length ? items.map(x=><div key={x.name} className="flex justify-between gap-2 border-b border-[#E8E0D3] py-2 text-[11px]"><span>{x.name} · {x.trades} trades</span><span>{x.winRate}% · {x.netR}R · PF {x.profitFactor ?? '—'}</span></div>) : <p className="text-[11px] text-[#9A948A]">No completed backtest trades yet.</p>}</div>)}
          </div>
        </section>
      )}
      {history.length > 1 && (
        <div className="card p-4 flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-[#6B655A] font-medium">Backtest:</span>
          <select value={selectedIdx} onChange={e => selectEntry(+e.target.value)} className="bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-2 text-[13px] outline-none focus:bg-white focus:border-[#C6A664]">
            {history.map((h, i) => (
              <option key={i} value={i}>{h.symbol} {h.tf} • {h.result?.totalTrades ?? 0} trades • {h.result?.netR ?? 0}R • {h.runAt?.slice(0,10)}</option>
            ))}
          </select>
          <span className="text-[11px] text-[#9A948A] ml-auto">{history.length} saved runs — newest first</span>
        </div>
      )}
      <div className="card p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Equity Curve — Real Backtest</h3>
          {curve.length > 0 && <span className={`text-[12px] font-medium ${totalPnl >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{totalPnl >= 0 ? '+' : ''}${totalPnl.toLocaleString()} total</span>}
        </div>
        <p className="text-[11px] text-[#6B655A] mt-1">
          {loading ? 'Loading...' : curve.length ? `${meta?.symbol} ${meta?.tf} • ${meta?.totalTrades} trades • ${meta?.winRate}% win • ${meta?.netR}R net • Run on ${meta?.runAt?.slice(0,10)}` : 'No backtest yet — run one on the Backtest page.'}
        </p>
        {curve.length > 0 && meta?.maxDrawdown != null && (
          <div className="flex flex-wrap gap-3 mt-3">
            <span className={`text-[12px] font-medium px-3 py-1.5 rounded-full ${Number(meta.maxDrawdown) > 8 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-[#FAF7F2] text-[#6B655A] border border-[#E8E0D3]'}`}>
              Max Drawdown: {meta.maxDrawdown}% {Number(meta.maxDrawdown) > 8 ? '— over typical 8-10% propfirm limit!' : '— within typical 8-10% propfirm limit'}
            </span>
            {meta?.finalEquity != null && <span className="text-[12px] font-medium px-3 py-1.5 rounded-full bg-[#FAF7F2] text-[#6B655A] border border-[#E8E0D3]">Final Equity: ${Number(meta.finalEquity).toLocaleString()}</span>}
          </div>
        )}
        <div className="h-[280px] mt-4">
          {loading ? <div className="h-full flex items-center justify-center text-[13px] text-[#6B655A]">Loading...</div>
          : curve.length === 0 ? <div className="h-full flex flex-col items-center justify-center gap-1 text-center"><span className="text-[13px] text-[#6B655A]">No real trades yet</span><span className="text-[11px] text-[#9A948A]">Go to Backtest page → Run Backtest → Come back here.</span></div>
          : <ResponsiveContainer><AreaChart data={curve}><CartesianGrid stroke="#E8E0D3" vertical={false} /><XAxis dataKey="day" tickFormatter={formatDay} tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} /><YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} domain={['auto','auto']} /><Tooltip contentStyle={{background:'#fff',border:'1px solid #E8E0D3',borderRadius:12,boxShadow:'0 8px 24px rgba(26,24,21,0.08)'}} formatter={(v) => [`$${Number(v).toLocaleString(undefined,{maximumFractionDigits:2})}`, 'Equity']} /><Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2} /></AreaChart></ResponsiveContainer>}
        </div>
        {curve.length > 0 && <p className="text-[11px] text-[#9A948A] mt-2">Source: Last backtest you ran. This is real engine data, not mock.</p>}
      </div>

      {meta && (meta.profitFactor != null || meta.validation) && (
        <section className="card p-5 space-y-3">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Backtest quality diagnostics</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[12px]">
            <div><p className="text-[#9A948A]">Profit factor</p><b>{meta.profitFactor ?? '—'}</b></div>
            <div><p className="text-[#9A948A]">Expectancy</p><b>{meta.expectancyR ?? 0}R</b></div>
            <div><p className="text-[#9A948A]">Recovery factor</p><b>{meta.recoveryFactor ?? '—'}</b></div>
            <div><p className="text-[#9A948A]">Out-of-sample trades</p><b>{meta.validation?.outOfSampleTradeCount ?? 0}</b></div>
          </div>
          <p className="text-[11px] text-[#6B655A]">The chronological holdout result is descriptive only. A small sample or a single 70/30 split cannot establish durable profitability.</p>
          {[['Setup results',meta.bySetup],['Regime results',meta.byRegime]].map(([label,groups])=><div key={label}><p className="text-[12px] font-semibold mb-1">{label}</p><div className="grid md:grid-cols-2 gap-2">{Object.entries(groups || {}).map(([name,x])=><div key={name} className="flex justify-between rounded-lg bg-[#FAF7F2] px-3 py-2 text-[11px]"><span>{name} · {x.trades} trades</span><b>{x.winRate}% · {x.netR}R</b></div>)}</div></div>)}
        </section>
      )}

      {gradeStats && (
        <div className="card p-5">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Win Rate by Grade — A+ / A / B</h3>
          <div className="grid grid-cols-3 gap-3 mt-4">
            {['A+', 'A', 'B'].map(g => (
              <div key={g} className="border border-[#E8E0D3] rounded-xl p-3 text-center">
                <p className="font-serif font-semibold text-[18px]">{g}</p>
                <p className="text-[12px] text-[#6B655A] mt-1">{gradeStats[g]?.trades ?? 0} trades</p>
                <p className="text-[12px] font-medium mt-0.5">{gradeStats[g]?.winRate ?? 0}% WR • {gradeStats[g]?.netR ?? 0}R</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#9A948A] mt-3">Compare grades across a meaningful sample. Small sample sizes can produce unstable win rates; this breakdown is descriptive, not predictive.</p>
        </div>
      )}
    </div>
  );
}