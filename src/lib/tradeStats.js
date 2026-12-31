// One calculation for every performance number in the app. Used by Analytics and the Dual-System Dashboard.
// Cancelled trades are ignored. Open trades are counted separately. BE is in Net R and expectancy, not in win rate.
const RESULT = t => String(t?.result || '').toUpperCase();
const WHEN = t => new Date(t?.closedAt || t?.createdAt || t?.date || 0).getTime();

export function computeTradeStats(trades) {
  const rows = (trades || []).filter(t => RESULT(t) !== 'CANCELLED');
  const closed = rows.filter(t => ['WIN', 'LOSS', 'BE'].includes(RESULT(t))).sort((a, b) => WHEN(a) - WHEN(b));
  const wins = closed.filter(t => RESULT(t) === 'WIN').length;
  const losses = closed.filter(t => RESULT(t) === 'LOSS').length;
  const be = closed.length - wins - losses;
  const pnl = closed.map(t => Number(t.pnlR) || 0);
  const netR = pnl.reduce((a, b) => a + b, 0);
  const grossWin = pnl.filter(v => v > 0).reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(pnl.filter(v => v < 0).reduce((a, b) => a + b, 0));

  // Max drawdown: largest fall from a running peak, in R, across closed trades in close order.
  let cum = 0, peak = 0, maxDD = 0;
  for (const v of pnl) {
    cum += v;
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
  }

  const decided = wins + losses;
  return {
    signals: rows.length,
    closed: closed.length,
    open: rows.length - closed.length,
    wins, losses, be,
    winRate: decided ? +(wins / decided * 100).toFixed(1) : null,
    netR: +netR.toFixed(2),
    expectancy: closed.length ? +(netR / closed.length).toFixed(2) : null,
    profitFactor: grossLoss ? +(grossWin / grossLoss).toFixed(2) : grossWin ? Infinity : null,
    maxDD: +maxDD.toFixed(2),
  };
}
