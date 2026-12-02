import { Router } from 'express';
import { getHistory } from '../services/history.js';
const router = Router();

function analyze(list, keyFn) {
  const groups = {};
  for (const t of list) {
    if (t.result === 'OPEN') continue;
    const key = keyFn(t);
    if (!groups[key]) groups[key] = { trades: 0, wins: 0, totalR: 0 };
    groups[key].trades++; if (t.result === 'WIN') groups[key].wins++; groups[key].totalR += (t.pnlR||0);
  }
  return Object.entries(groups).map(([key, v]) => ({
    key, trades: v.trades, winRate: v.trades ? Math.round(v.wins/v.trades*1000)/10 : 0,
    totalR: Math.round(v.totalR*100)/100, avgR: v.trades ? Math.round(v.totalR/v.trades*100)/100 : 0,
    expectancy: v.trades ? Math.round(((v.wins/v.trades)*2 - (1-v.wins/v.trades)*1)*100)/100 : 0,
    verdict: v.trades < 10 ? 'Need more data (n<10)' : v.totalR > 0 ? '✅ Keep' : '❌ Drop / Tighten'
  })).sort((a,b)=>b.totalR-a.totalR);
}

router.get('/', (req,res)=>{
  const list = getHistory();
  const closed = list.filter(t=>t.result!=='OPEN');
  // Out-of-sample: First 50% = In-sample (tuning), Last 50% = Out-of-sample (validation)
  // If OOS is also profitable, system is real, not curve-fitted
  const sorted = [...closed].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));
  const mid = Math.floor(sorted.length/2);
  const inSample = sorted.slice(0, mid);
  const outSample = sorted.slice(mid);
  const calc = (arr)=>{ const wins=arr.filter(t=>t.result==='WIN').length; const totalR=arr.reduce((a,t)=>a+(t.pnlR||0),0); return { trades:arr.length, winRate: arr.length?Math.round(wins/arr.length*1000)/10:0, totalR:Math.round(totalR*100)/100, expectancy: arr.length?Math.round((wins/arr.length*2 - (1-wins/arr.length)*1)*100)/100:0 }; };

  res.json({
    totalClosed: closed.length,
    inSample: calc(inSample),
    outOfSample: calc(outSample),
    isRobust: outSample.length>=20 && calc(outSample).totalR>0,
    insights: [
      { question: 'Do liquidity sweeps improve win rate?', data: analyze(closed, t=> t.marketConditions?.liquiditySwept ? 'With Sweep' : 'No Sweep') },
      { question: 'Do 1H OBs outperform 15M OBs?', data: analyze(closed, t=> t.timeframe || '15m') },
      { question: 'Does London outperform New York?', data: analyze(closed, t=> t.session || 'Unknown') },
      { question: 'Are Breaker Blocks better than OBs?', data: analyze(closed, t=> t.zoneType || 'Unknown') },
      { question: 'Does displacement matter?', data: analyze(closed, t=> t.marketConditions?.displacement ? 'With Displacement' : 'No Displacement') },
      { question: 'Does score predict profit?', data: analyze(closed, t=> (t.score>=13?'13-14 High':t.score>=11?'11-12 Valid':'<11 Low')) },
    ],
    recommendation: closed.length < 100 ? `Need ${100-closed.length} more closed trades for reliable optimisation. Keep collecting, don't change rules yet.` : calc(outSample).totalR>0 ? 'System is robust OOS. You can consider increasing minScore to 12 for even fewer, better trades.' : 'OOS is losing. Tighten filter: require sweep + displacement + HTF alignment.'
  });
});
export default router;