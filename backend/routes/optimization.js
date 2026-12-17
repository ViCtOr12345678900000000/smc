import { Router } from 'express';
import { getHistory } from '../services/history.js';
const router = Router();

// Score is sometimes an object { total, grade, label } (server.js), sometimes a plain number.
// {total: 16} >= 13 is false in JS — without this, every trade fell into "<11 Low".
const scoreOf = (t) => Number(t.score100 ?? (t.score20 != null ? Number(t.score20) * 5 : null) ?? (t.score?.total != null && (Number(t.score?.max) === 20 || (t.score?.max == null && Number(t.score.total) <= 20)) ? Number(t.score.total) * 5 : null) ?? t.score?.total ?? t.score ?? 0);

// Real expectancy from ACTUAL R — not hardcoded 2R win / 1R loss.
// Old formula said 50% WR = +0.5R even if real avg win was +0.9R and avg loss -1.4R (real = -0.25R, losing).
function resultOf(t) { return String(t.result || t.status || 'OPEN').toUpperCase(); }
function closedTrades(list) { return list.filter(t => ['WIN','LOSS','BE'].includes(resultOf(t)) && Number.isFinite(Number(t.pnlR ?? t.pnl_r))); }
function expectancyOf(list) { const done=closedTrades(list); return done.length ? Math.round(done.reduce((sum,t)=>sum+Number(t.pnlR ?? t.pnl_r),0)/done.length*100)/100 : null; }

function profitFactorOf(list) {
  const done=closedTrades(list);
  const grossWin=done.filter(t=>Number(t.pnlR ?? t.pnl_r)>0).reduce((a,t)=>a+Number(t.pnlR ?? t.pnl_r),0);
  const grossLoss=Math.abs(done.filter(t=>Number(t.pnlR ?? t.pnl_r)<0).reduce((a,t)=>a+Number(t.pnlR ?? t.pnl_r),0));
  if (!grossLoss) return grossWin>0 ? Infinity : null;
  return Math.round(grossWin/grossLoss*100)/100;
}

// Propfirm killer: +20R total with -18R drawdown in the middle still fails at -10%.
// Peak-to-trough on running equity, in R.
function maxDrawdownOf(list) {
  let peak = 0, running = 0, maxDD = 0;
  const done=[...closedTrades(list)].sort((a,b)=>new Date(a.closedAt||a.updatedAt||a.createdAt||0)-new Date(b.closedAt||b.updatedAt||b.createdAt||0));
  for (const t of done) {
    running += (Number(t.pnlR ?? t.pnl_r) || 0);
    if (running > peak) peak = running;
    maxDD = Math.min(maxDD, running - peak);
  }
  return Math.round(maxDD * 100) / 100;
}

function analyze(list, keyFn) {
  const groups = {};
  for (const t of list) {
    if (!['WIN','LOSS','BE'].includes(resultOf(t))) continue;
    const key = keyFn(t);
    if (!groups[key]) groups[key] = { trades: 0, wins: 0, totalR: 0, list: [] };
    groups[key].trades++; if (resultOf(t) === 'WIN') groups[key].wins++; groups[key].totalR += (Number(t.pnlR ?? t.pnl_r) || 0); groups[key].list.push(t);
  }
  return Object.entries(groups).map(([key, v]) => ({
    key, trades: v.trades, winRate: v.trades ? Math.round(v.wins / v.trades * 1000) / 10 : 0,
    totalR: Math.round(v.totalR * 100) / 100, avgR: v.trades ? Math.round(v.totalR / v.trades * 100) / 100 : 0,
    expectancy: expectancyOf(v.list),
    profitFactor: profitFactorOf(v.list),
    maxDrawdownR: maxDrawdownOf(v.list),
    verdict: v.trades < 10 ? 'Need more data (n<10)' : v.totalR > 0 ? '✅ Keep' : '❌ Drop / Tighten'
  })).sort((a, b) => b.totalR - a.totalR);
}

router.get('/', async (req, res) => {
  const list = await getHistory();
  const closed = closedTrades(list);
  // Out-of-sample: First 50% = In-sample (tuning), Last 50% = Out-of-sample (validation)
  // If OOS is also profitable, system is real, not curve-fitted
  const sorted = [...closed].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const mid = Math.floor(sorted.length / 2);
  const inSample = sorted.slice(0, mid);
  const outSample = sorted.slice(mid);
  const calc = (arr) => {
    const wins = arr.filter(t => resultOf(t) === 'WIN').length;
    const totalR = arr.reduce((a, t) => a + (Number(t.pnlR ?? t.pnl_r) || 0), 0);
    return {
      trades: arr.length,
      winRate: (arr.filter(t=>['WIN','LOSS'].includes(resultOf(t))).length) ? Math.round(wins / arr.filter(t=>['WIN','LOSS'].includes(resultOf(t))).length * 1000) / 10 : null,
      totalR: Math.round(totalR * 100) / 100,
      expectancy: expectancyOf(arr),
      profitFactor: profitFactorOf(arr),
      maxDrawdownR: maxDrawdownOf(arr),
    };
  };
  const oos = calc(outSample);

  res.json({
    totalClosed: closed.length,
    inSample: calc(inSample),
    outOfSample: oos,
    isRobust: outSample.length >= 30 && oos.totalR > 0 && oos.profitFactor > 1.2,
    insights: [
      { question: 'Do liquidity sweeps improve win rate?', data: analyze(closed, t => t.marketConditions?.liquiditySwept ? 'With Sweep' : 'No Sweep') },
      { question: 'Do 1H OBs outperform 15M OBs?', data: analyze(closed, t => t.timeframe || '15m') },
      { question: 'Does London outperform New York?', data: analyze(closed, t => t.session || 'Unknown') },
      { question: 'Are Breaker Blocks better than OBs?', data: analyze(closed, t => t.zoneType || 'Unknown') },
      { question: 'Does displacement matter?', data: analyze(closed, t => t.marketConditions?.displacement ? 'With Displacement' : 'No Displacement') },
      // Frozen buckets: A+ 18+, A 15-17 — old 13-14 / 11-12 buckets put every frozen trade in one group
      { question: 'Does score predict profit?', data: analyze(closed, t => { const s = scoreOf(t); return s >= 18 ? 'A+ (18-20)' : s >= 15 ? 'A (15-17)' : s >= 12 ? 'B (12-14)' : '<12'; }) },
      { question: 'Does grade predict profit?', data: analyze(closed, t => t.score?.grade || (scoreOf(t) >= 18 ? 'A+' : scoreOf(t) >= 15 ? 'A' : 'B')) },
    ],
    recommendation: closed.length < 100 ? `Need ${100 - closed.length} more closed trades for reliable optimisation. Keep collecting, don't change rules yet.` : oos.totalR > 0 ? 'System is robust OOS. You can consider increasing minScore to 12 for even fewer, better trades.' : 'OOS is losing. Tighten filter: require sweep + displacement + HTF alignment.'
  });
});
export default router;