import { useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { runBacktest } from '../lib/api';

const SYMBOLS = ['XAUUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','USDJPY'];

export default function BacktestPage(){
  // INTEGRATED: Defaults = frozen live rules. Old: 11 / 2 / 15m / 500 = looser than live, fake win-rate.
  // New: 15 / 2.5 / 1H / 2000 = same as live. If frozen, backend overrides anyway.
  const [symbol,setSymbol]=useState('XAUUSD');
  const [tf,setTf]=useState('1H');
  const [minScore,setMinScore]=useState(15);
  const [minRR,setMinRR]=useState(2.5);
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');

  const run=async()=>{
    setLoading(true); setError('');
    try{
      // INTEGRATED: Same payload route expects: { symbol, tf, limit, minScore, minRR }
      const res = await runBacktest({ symbol, tf, limit: 2000, minScore, minRR });
      if (res?.error) throw new Error(res.error);
      setResult(res);
      // INTEGRATED: Save real result so Analytics page uses it, not mock
      localStorage.setItem('lastBacktest', JSON.stringify({
        symbol, tf, minScore: res.settingsUsed?.minScore ?? minScore, minRR: res.settingsUsed?.minRR ?? minRR,
        runAt: new Date().toISOString(),
        result: res
      }));
    }catch(e){ setError(e.message); }
    setLoading(false);
  };

  const inputCls = "bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-2 text-[13px] outline-none focus:bg-white focus:border-[#C6A664]";
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <h2 className="font-serif font-semibold tracking-tight text-[18px]">Strategy Backtesting — Real Engine Replay</h2>
        <p className="text-[12px] text-[#6B655A] mt-1">Replays closed candles only. No repainting. No future leak. Same engine + same frozen rules as live (Score ≥15, RR ≥2.5, $5000 / $50 risk).</p>
        {result?.settingsUsed && <p className="text-[11px] text-[#A98A4A] mt-1">Using: Min Score {result.settingsUsed.minScore} / Min RR {result.settingsUsed.minRR} {result.settingsUsed.frozen ? '• Rules FROZEN — frontend values ignored' : ''}</p>}
        <div className="flex flex-wrap gap-2 mt-4">
          <select value={symbol} onChange={e=>setSymbol(e.target.value)} className={inputCls}>{SYMBOLS.map(s=><option key={s}>{s}</option>)}</select>
          <select value={tf} onChange={e=>setTf(e.target.value)} className={inputCls}>{['5m','15m','30m','1H','4H'].map(t=><option key={t}>{t}</option>)}</select>
          <label className="text-[12px] text-[#6B655A] flex items-center gap-2">Min Score <input type="number" min="0" max="20" value={minScore} onChange={e=>setMinScore(+e.target.value)} className="w-[64px] bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-2"/></label>
          <label className="text-[12px] text-[#6B655A] flex items-center gap-2">Min R:R <input type="number" step="0.5" min="1" max="5" value={minRR} onChange={e=>setMinRR(+e.target.value)} className="w-[64px] bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-2"/></label>
          <button onClick={run} disabled={loading} className="bg-[#1A1815] text-white px-5 py-2 rounded-full text-[13px] font-semibold disabled:opacity-50">{loading?'Running...':'Run Backtest'}</button>
        </div>
      </div>

      {error && <div className="card p-5 text-center text-[13px] text-[#8E3B3B]">{error}</div>}

      {result && result.totalTrades === 0 && (
        <div className="card p-5 text-center text-[13px] text-[#6B655A]">
          No trades passed Min Score {result.settingsUsed?.minScore ?? minScore} / Min R:R {result.settingsUsed?.minRR ?? minRR} — frozen filters are tight. That is correct behaviour, not a bug.
        </div>
      )}

      {result && result.totalTrades > 0 && <>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[['Total Trades',result.totalTrades],['Win Rate',`${result.winRate}%`],['Net R',`${result.netR}R`],['Final Equity',`$${result.finalEquity.toLocaleString()}`],['Max Drawdown',`${result.maxDrawdown}%`]].map(([l,v])=>(<div key={l} className="card p-5"><p className="text-[11px] uppercase tracking-[0.12em] text-[#A8A094] font-semibold">{l}</p><p className="font-serif text-[24px] font-semibold tracking-tight mt-1 tabular">{v}</p></div>))}</div>
        <div className="card p-5"><h3 className="font-serif font-semibold tracking-tight">Equity Curve</h3><div className="h-[280px] mt-3"><ResponsiveContainer><AreaChart data={result.equityCurve}><CartesianGrid stroke="#E8E0D3" vertical={false}/><XAxis dataKey="day" tickFormatter={(v) => typeof v === 'string' && v.includes('T') ? v.slice(5,10) : v} tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false}/><YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} domain={['auto','auto']}/><Tooltip contentStyle={{background:'#fff',border:'1px solid #E8E0D3',borderRadius:12}} formatter={(v) => [`$${Number(v).toLocaleString(undefined,{maximumFractionDigits:2})}`, 'Equity']} /><Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2}/></AreaChart></ResponsiveContainer></div></div>
        <div className="card overflow-hidden !p-0"><table className="w-full text-[12px]"><thead><tr className="text-left text-[#A8A094] border-b border-[#E8E0D3] bg-[#FAF7F2]">{['Symbol','Dir','Entry','SL','TP1','R:R','Score','Outcome','P/L'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-semibold">{h}</th>)}</tr></thead><tbody>{result.trades.map(t=>(<tr key={t.id} className="border-b border-[#E8E0D3] hover:bg-[#FAF7F2]"><td className="px-5 py-3 font-serif font-semibold">{t.symbol}</td><td className="px-5 py-3">{t.direction}</td><td className="px-5 py-3 font-mono tabular">{t.entry}</td><td className="px-5 py-3 font-mono tabular">{t.sl}</td><td className="px-5 py-3 font-mono tabular">{t.tp1}</td><td className="px-5 py-3 tabular">{t.rr}R</td><td className="px-5 py-3 tabular">{t.score}/20</td><td className="px-5 py-3"><span className={t.outcome==='WIN'?'text-[#5A7A5A] font-semibold':'text-[#8E3B3B]'}>{t.outcome}</span></td><td className="px-5 py-3 tabular">{t.pnlR}R</td></tr>))}</tbody></table></div>
      </>}
    </div>
  );
}