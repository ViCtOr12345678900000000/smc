import { useEffect, useState } from 'react';
import { API_URL } from '../lib/api';
export default function OptimizationPage(){
  const [data,setData]=useState(null);
  useEffect(()=>{ fetch(`${API_URL}/api/optimization`).then(r=>r.json()).then(setData); },[]);
  if(!data) return <p className="text-[var(--smc-muted)] text-[13px]">Loading optimisation...</p>;
  return (
    <div className="space-y-5">
      <div className="card p-5">
        <h2 className="font-serif font-semibold tracking-tight text-[18px]">Strategy Optimisation — Evidence, Not Assumptions</h2>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">Optimise for BETTER trades, not MORE trades. Target: 15 excellent opportunities/month, not 100 mediocre.</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
          {[['Total Closed',data.totalClosed],['In-Sample (First 50%)',`${data.inSample.totalR}R • ${data.inSample.winRate}% WR`],['Out-of-Sample (Last 50%)',`${data.outOfSample.totalR}R • ${data.outOfSample.winRate}% WR`],['Robust?',data.isRobust?'Yes — OOS Profitable':'Need More Data']].map(([l,v])=>(<div key={l} className="bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-xl p-3.5"><p className="text-[11px] uppercase tracking-wider text-[var(--smc-faint)] font-semibold">{l}</p><p className="text-[15px] font-serif font-semibold tracking-tight mt-1">{v}</p></div>))}
        </div>
        <div className="mt-4 p-3.5 bg-[var(--smc-accent)]/10 border border-[var(--smc-accent)]/30 rounded-xl text-[13px] text-[var(--smc-text)] font-medium">{data.recommendation}</div>
      </div>
      {data.insights.map(insight=>(
        <div key={insight.question} className="card p-5">
          <h3 className="font-serif font-semibold tracking-tight">{insight.question}</h3>
          <table className="w-full text-[12px] mt-3"><thead><tr className="text-left text-[var(--smc-faint)] border-b border-[var(--smc-border)]">{['Condition','Trades','Win Rate','Total R','Avg R','Verdict'].map(h=><th key={h} className="px-3 py-2.5 font-semibold uppercase tracking-wider text-[11px]">{h}</th>)}</tr></thead><tbody>{insight.data.map(row=>(<tr key={row.key} className="border-b border-[var(--smc-border)]"><td className="px-3 py-2.5 font-serif font-semibold">{row.key}</td><td className="px-3 py-2.5 tabular">{row.trades}</td><td className="px-3 py-2.5 tabular">{row.winRate}%</td><td className="px-3 py-2.5 font-mono tabular">{row.totalR}R</td><td className="px-3 py-2.5 font-mono tabular">{row.avgR}R</td><td className="px-3 py-2.5">{row.verdict}</td></tr>))}</tbody></table>
          {insight.data.length===0 && <p className="text-[12px] text-[var(--smc-muted)] mt-3">No closed trades yet for this breakdown. Close trades in History page to generate data.</p>}
        </div>
      ))}
      <div className="card p-5">
        <h3 className="font-serif font-semibold tracking-tight">Prop Firm Math — $5,000 Account, $50 Risk (1%)</h3>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">Illustrative, fixed $50 risk, full win/loss at 1:2, excluding commissions/slippage.</p>
        <table className="w-full text-[12px] mt-3"><thead><tr className="text-left text-[var(--smc-faint)] border-b border-[var(--smc-border)]">{['Scenario','Win Rate','Avg RR','Net After 100 Trades'].map(h=><th key={h} className="px-3 py-2.5 text-[11px] uppercase tracking-wider font-semibold">{h}</th>)}</tr></thead><tbody>{[['Conservative','40%','1:2','+$1,000'],['Moderate','45%','1:2','+$1,750'],['Strong','50%','1:2','+$2,500'],['Excellent','55%','1:2','+$3,250'],['Exceptional','60%','1:2','+$4,000']].map(r=>(<tr key={r[0]} className="border-b border-[var(--smc-border)]"><td className="px-3 py-2.5 font-serif font-semibold">{r[0]}</td><td className="px-3 py-2.5 tabular">{r[1]}</td><td className="px-3 py-2.5">{r[2]}</td><td className="px-3 py-2.5 font-mono font-semibold tabular">{r[3]}</td></tr>))}</tbody></table>
        <p className="text-[11px] text-[var(--smc-muted)] mt-3">Your system is profitable if Expectancy &gt; 0. Example: 45% WR at 1:2 → Expectancy = (0.45×2) - (0.55×1) = +0.35R per trade → +$1,750 per 100 trades at $50 risk.</p>
      </div>
    </div>
  );
}