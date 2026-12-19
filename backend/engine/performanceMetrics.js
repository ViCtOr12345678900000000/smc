export function summarizeTrades(trades = []) {
  const wins = trades.filter(t => Number(t.netPnlR ?? t.pnlR) > 0);
  const losses = trades.filter(t => Number(t.netPnlR ?? t.pnlR) < 0);
  const grossProfit = wins.reduce((s,t)=>s+Number(t.netPnlR ?? t.pnlR),0);
  const grossLoss = Math.abs(losses.reduce((s,t)=>s+Number(t.netPnlR ?? t.pnlR),0));
  const netR = trades.reduce((s,t)=>s+Number(t.netPnlR ?? t.pnlR),0);
  let winStreak = 0, lossStreak = 0, maxWinStreak = 0, maxLossStreak = 0;
  for (const t of trades) {
    const pnl = Number(t.netPnlR ?? t.pnlR);
    if (pnl > 0) { winStreak++; lossStreak=0; }
    else if (pnl < 0) { lossStreak++; winStreak=0; }
  maxWinStreak=Math.max(maxWinStreak,winStreak); maxLossStreak=Math.max(maxLossStreak,lossStreak);
  }
  return {
    trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? +(wins.length / trades.length * 100).toFixed(2) : 0,
    netR: +netR.toFixed(2),
    profitFactor: grossLoss ? +(grossProfit / grossLoss).toFixed(2) : grossProfit ? null : 0,
    expectancyR: trades.length ? +(netR / trades.length).toFixed(3) : 0,
    averageWinR: wins.length ? +(grossProfit / wins.length).toFixed(3) : 0,
    averageLossR: losses.length ? +(-grossLoss / losses.length).toFixed(3) : 0,
    maxWinStreak, maxLossStreak,
  };
}

export function groupStats(trades = [], key = 'setup') {
  const groups = {};
  for (const trade of trades) {
    const label = String(trade[key] ?? 'UNKNOWN');
    (groups[label] ||= []).push(trade);
  }
  return Object.fromEntries(Object.entries(groups).map(([label, items]) => [label, summarizeTrades(items)]));
}

export function calculateRecoveryFactor(netProfitCash, maxDrawdownCash) {
  const profit = Number(netProfitCash);
  const drawdown = Number(maxDrawdownCash);
  if (!Number.isFinite(profit) || !Number.isFinite(drawdown) || drawdown <= 0) return null;
  return Number((profit / drawdown).toFixed(2));
}
