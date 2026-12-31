import { useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { runBacktest } from '../lib/api';

const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','AUDUSD','USDJPY'];
// OPTION A: Only valid setup TFs. 5m/15m/30m removed — they are confirmation TFs only.
// Used only for date formatting: 1H/4H show date + time, 1D/1W show date only.
const INTRADAY_TFS = ['1H','4H'];

function gradeForTrade(t) {
  if (t.grade) return t.grade;
  const s = Number(t.score ?? 0);
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
}

function computeByGrade(trades) {
  const byGrade = {};
  for (const t of trades || []) {
    const g = gradeForTrade(t);
    if (!byGrade[g]) byGrade[g] = { trades: 0, wins: 0, netR: 0 };
    byGrade[g].trades++;
    if (t.outcome === 'WIN') byGrade[g].wins++;
    byGrade[g].netR = Math.round((byGrade[g].netR + Number(t.pnlR || 0)) * 100) / 100;
  }
  for (const g of Object.keys(byGrade)) {
    byGrade[g].winRate = byGrade[g].trades ? Math.round((byGrade[g].wins / byGrade[g].trades) * 100) : 0;
  }
  return byGrade;
}

export default function BacktestPage(){
  const [symbol,setSymbol]=useState('XAUUSD');
  const [tf,setTf]=useState('1H');
  const [minScore,setMinScore]=useState(15);
  const [minRR,setMinRR]=useState(2.0);
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');

  const isFrozen = !!result?.settingsUsed?.frozen;

  const run=async()=>{
    setLoading(true); setError('');
    try{
      const res = await runBacktest({ symbol, tf, limit: 2000, minScore, minRR });
      if (res?.error) throw new Error(res.error);
      const byGrade = res.byGrade || computeByGrade(res.trades);
      const enriched = { ...res, byGrade };
      setResult(enriched);
      const entry = {
        symbol, tf, minScore: res.settingsUsed?.minScore ?? minScore, minRR: res.settingsUsed?.minRR ?? minRR,
        runAt: new Date().toISOString(),
        result: enriched,
      };
      localStorage.setItem('lastBacktest', JSON.stringify(entry));
      // History — last 10 runs, newest first. Old code overwrote lastBacktest every run.
      try {
        const prev = JSON.parse(localStorage.getItem('backtestHistory') || '[]');
        localStorage.setItem('backtestHistory', JSON.stringify([entry, ...prev].slice(0, 10)));
      } catch {}
    }catch(e){ setError(e.message); }
    setLoading(false);
  };

  const formatDay = (v) => {
    if (typeof v !== 'string' || !v.includes('T')) return v;
    return INTRADAY_TFS.includes(tf) ? `${v.slice(5,10)} ${v.slice(11,16)}` : v.slice(5,10);
  };

  const inputCls = "bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-full px-3 py-2 text-[13px] outline-none focus:bg-[var(--smc-surface)] focus:border-[var(--smc-accent)]";
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <h2 className="font-serif font-semibold tracking-tight text-[18px]">Strategy Backtesting — Real Engine Replay</h2>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">Replays closed candles only. No repainting. No future leak. Same engine + same frozen rules as live (Score ≥15, RR ≥2.0, $5000 / $50 risk).</p>
        {result?.settingsUsed && <p className="text-[11px] text-[var(--smc-accent-text)] mt-1">Using: Min Score {result.settingsUsed.minScore} / Min RR {result.settingsUsed.minRR} {result.settingsUsed.frozen ? '• Rules FROZEN — frontend values ignored' : ''}</p>}
        {isFrozen && <p className="text-[11px] text-rose-600 mt-1">Rules are FROZEN — Min Score / Min R:R inputs are locked. Unfreeze in Settings to change them (voids the 100-trade test).</p>}
        <div className="flex flex-wrap gap-2 mt-4">
          <select value={symbol} onChange={e=>setSymbol(e.target.value)} className={inputCls}>{SYMBOLS.map(s=><option key={s}>{s}</option>)}</select>
          <select value={tf} onChange={e=>setTf(e.target.value)} className={inputCls}>{['1H','4H','1D','1W'].map(t=><option key={t}>{t}</option>)}</select>
          <label className="text-[12px] text-[var(--smc-muted)] flex items-center gap-2">Min Score <input type="number" min="0" max="20" value={minScore} onChange={e=>setMinScore(+e.target.value)} disabled={isFrozen} className="w-[64px] bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-full px-3 py-2 disabled:opacity-50"/></label>
          <label className="text-[12px] text-[var(--smc-muted)] flex items-center gap-2">Min R:R <input type="number" step="0.5" min="1" max="5" value={minRR} onChange={e=>setMinRR(+e.target.value)} disabled={isFrozen} className="w-[64px] bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-full px-3 py-2 disabled:opacity-50"/></label>
          <button onClick={run} disabled={loading} className="smc-btn-blue bg-blue-600 text-white px-5 py-2 rounded-full text-[13px] font-semibold disabled:opacity-50">{loading?'Running...':'Run Backtest'}</button>
        </div>
      </div>

      {error && <div className="card p-5 text-center text-[13px] text-[#8E3B3B]">{error}</div>}

      {result && result.totalTrades === 0 && (
        <div className="card p-5 text-center text-[13px] text-[var(--smc-muted)]">
          No trades passed Min Score {result.settingsUsed?.minScore ?? minScore} / Min R:R {result.settingsUsed?.minRR ?? minRR} — frozen filters are tight. That is correct behaviour, not a bug.
        </div>
      )}

      {result && result.totalTrades > 0 && <>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[['Total Trades',result.totalTrades],['Win Rate',`${result.winRate}%`],['Net R',`${result.netR}R`],['Final Equity',`$${result.finalEquity.toLocaleString()}`],['Max Drawdown',`${result.maxDrawdown}%`],['Profit Factor',result.profitFactor == null ? '—' : `${result.profitFactor}x`],['Expectancy',`${result.expectancyR ?? 0}R`],['Avg Win',`${result.averageWinR ?? 0}R`],['Avg Loss',`${result.averageLossR ?? 0}R`],['Recovery Factor',result.recoveryFactor == null ? '—' : result.recoveryFactor]].map(([l,v])=>(<div key={l} className={`card p-5${l === 'Max Drawdown' ? ' smc-drawdown' : ''}`}><p className="text-[11px] uppercase tracking-[0.12em] text-[var(--smc-faint)] font-semibold">{l}</p><p className="font-serif text-[24px] font-semibold tracking-tight mt-1 tabular">{v}</p></div>))}</div>
        <div className="card p-5 space-y-3">
          <h3 className="font-serif font-semibold tracking-tight">Validation & setup performance</h3>
          <p className="text-[11px] text-[var(--smc-muted)]">Chronological 70/30 holdout split. The final 30% is reported separately and was not used to tune these rules. This is a holdout check, not proof of future profitability.</p>
          <div className="grid md:grid-cols-2 gap-3">
            {[['In-sample (first 70%)',result.validation?.training],['Out-of-sample (last 30%)',result.validation?.outOfSample]].map(([label,x])=><div key={label} className="rounded-xl border border-[var(--smc-border)] p-3"><p className="text-[12px] font-semibold">{label}</p><p className="text-[12px] text-[var(--smc-muted)] mt-1">{x?.trades ?? 0} trades • {x?.winRate ?? 0}% win • {x?.netR ?? 0}R net • PF {x?.profitFactor ?? '—'} • Expectancy {x?.expectancyR ?? 0}R</p></div>)}
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            {[['By setup',result.bySetup],['By market regime',result.byRegime]].map(([label,groups])=><div key={label}><p className="text-[12px] font-semibold mb-2">{label}</p><div className="space-y-1">{Object.entries(groups || {}).map(([name,x])=><div key={name} className="flex justify-between gap-2 text-[11px] border-b border-[var(--smc-border)] py-1"><span>{name} ({x.trades})</span><span>{x.winRate}% • {x.netR}R • PF {x.profitFactor ?? '—'}</span></div>)}</div></div>)}
          </div>
          <p className="text-[10px] text-[var(--smc-faint)]">Cost model: {result.costAssumptions?.spreadR ?? 0}R spread + {result.costAssumptions?.slippageR ?? 0}R slippage + {result.costAssumptions?.commissionR ?? 0}R commission per completed trade.</p>
        </div>
        <div className="card p-5"><h3 className="font-serif font-semibold tracking-tight">Equity Curve</h3><div className="h-[280px] mt-3"><ResponsiveContainer><AreaChart data={result.equityCurve}><CartesianGrid stroke="#E8E0D3" vertical={false}/><XAxis dataKey="day" tickFormatter={formatDay} tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false}/><YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} domain={['auto','auto']}/><Tooltip contentStyle={{background:'var(--smc-surface)',border:'1px solid #E8E0D3',borderRadius:12}} formatter={(v) => [`$${Number(v).toLocaleString(undefined,{maximumFractionDigits:2})}`, 'Equity']} /><Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2}/></AreaChart></ResponsiveContainer></div></div>
        {result.byGrade && (
          <div className="card p-5">
            <h3 className="font-serif font-semibold tracking-tight">Win Rate by Grade — A+ / A / B / C</h3>
            <div className="grid grid-cols-4 gap-3 mt-4">
              {['A+', 'A', 'B', 'C'].map(g => (
                <div key={g} className="border border-[var(--smc-border)] rounded-xl p-3 text-center">
                  <p className="font-serif font-semibold text-[18px]">{g}</p>
                  <p className="text-[12px] text-[var(--smc-muted)] mt-1">{result.byGrade[g]?.trades ?? 0} trades</p>
                  <p className="text-[12px] font-medium mt-0.5">{result.byGrade[g]?.winRate ?? 0}% WR • {result.byGrade[g]?.netR ?? 0}R</p>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="card overflow-hidden !p-0"><div className="overflow-x-auto overscroll-x-contain"><table className="w-full min-w-[980px] text-[12px]"><thead><tr className="text-left text-[var(--smc-faint)] border-b border-[var(--smc-border)] bg-[var(--smc-surface)]">{['Symbol','Dir','Entry','SL','TP1','R:R','New Score','Old Score','Grade','Outcome','P/L'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-semibold">{h}</th>)}</tr></thead><tbody>{result.trades.map(t=>(<tr key={t.id} className="border-b border-[var(--smc-border)] hover:bg-[var(--smc-surface)]"><td className="px-5 py-3 font-serif font-semibold">{t.symbol}</td><td className="px-5 py-3">{t.direction}</td><td className="px-5 py-3 font-mono tabular">{t.entry}</td><td className="px-5 py-3 font-mono tabular">{t.sl}</td><td className="px-5 py-3 font-mono tabular">{t.tp1}</td><td className="px-5 py-3 tabular">{t.rr}R</td><td className="px-5 py-3 tabular">{t.score}/20</td><td className="px-5 py-3 tabular">{t.legacyHeuristicScore ?? '—'}/20</td><td className="px-5 py-3 font-semibold">{gradeForTrade(t)}</td><td className="px-5 py-3"><span className={t.outcome==='WIN'?'text-[#5A7A5A] font-semibold':'text-[#8E3B3B]'}>{t.outcome}</span></td><td className="px-5 py-3 tabular">{t.pnlR}R</td></tr>))}</tbody></table></div></div>
      </>}
    </div>
  );
}
