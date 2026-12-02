import { useEffect, useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

export default function Analytics(){
  const [curve, setCurve] = useState([]);
  const [meta, setMeta] = useState(null);
  const [gradeStats, setGradeStats] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('lastBacktest');
      if (saved) {
        const parsed = JSON.parse(saved);
        const eq = parsed.result?.equityCurve || [];
        if (eq.length) {
          setCurve(eq);
          setMeta({ symbol: parsed.symbol, tf: parsed.tf, minScore: parsed.minScore, minRR: parsed.minRR, runAt: parsed.runAt, totalTrades: parsed.result?.totalTrades, winRate: parsed.result?.winRate, netR: parsed.result?.netR });
        }
        // NEW: Grade breakdown if backtest saved per-grade trades
        if (parsed.result?.byGrade) setGradeStats(parsed.result.byGrade);
      }
    } catch {}
    setLoading(false);
  }, []);

  const totalPnl = useMemo(() => {
    if (curve.length < 2) return 0;
    return Math.round((curve[curve.length - 1].equity - curve[0].equity) * 100) / 100;
  }, [curve]);

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-serif font-semibold tracking-tight text-[16px]">Equity Curve — Real Backtest</h3>
          {curve.length > 0 && <span className={`text-[12px] font-medium ${totalPnl >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{totalPnl >= 0 ? '+' : ''}${totalPnl.toLocaleString()} total</span>}
        </div>
        <p className="text-[11px] text-[#6B655A] mt-1">
          {loading ? 'Loading...' : curve.length ? `${meta?.symbol} ${meta?.tf} • ${meta?.totalTrades} trades • ${meta?.winRate}% win • ${meta?.netR}R net • Run on ${meta?.runAt?.slice(0,10)}` : 'No backtest yet — run one on the Backtest page.'}
        </p>
        <div className="h-[280px] mt-4">
          {loading ? <div className="h-full flex items-center justify-center text-[13px] text-[#6B655A]">Loading...</div>
          : curve.length === 0 ? <div className="h-full flex flex-col items-center justify-center gap-1 text-center"><span className="text-[13px] text-[#6B655A]">No real trades yet</span><span className="text-[11px] text-[#9A948A]">Go to Backtest page → Run Backtest → Come back here.</span></div>
          : <ResponsiveContainer><AreaChart data={curve}><CartesianGrid stroke="#E8E0D3" vertical={false} /><XAxis dataKey="day" tickFormatter={(v) => typeof v === 'string' && v.includes('T') ? v.slice(5,10) : v} tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} /><YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} domain={['auto','auto']} /><Tooltip contentStyle={{background:'#fff',border:'1px solid #E8E0D3',borderRadius:12,boxShadow:'0 8px 24px rgba(26,24,21,0.08)'}} formatter={(v) => [`$${Number(v).toLocaleString(undefined,{maximumFractionDigits:2})}`, 'Equity']} /><Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2} /></AreaChart></ResponsiveContainer>}
        </div>
        {curve.length > 0 && <p className="text-[11px] text-[#9A948A] mt-2">Source: Last backtest you ran. This is real engine data, not mock.</p>}
      </div>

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
          <p className="text-[11px] text-[#9A948A] mt-3">If A+ does not outperform B, grading needs tuning. Do not trade B live until it proves itself.</p>
        </div>
      )}
    </div>
  );
}