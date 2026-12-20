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


/** Group closed trades by the shared 20-point score bands. */
export function groupStatsByScore(trades = []) {
  const bands = { 'A+ (18-20)': [], 'A (15-17)': [], 'B (12-14)': [], 'C (0-11)': [] };
  for (const trade of trades) {
    const score = Number(trade.score ?? trade.score20);
    if (!Number.isFinite(score)) continue;
    const key = score >= 18 ? 'A+ (18-20)' : score >= 15 ? 'A (15-17)' : score >= 12 ? 'B (12-14)' : 'C (0-11)';
    bands[key].push(trade);
  }
  return Object.fromEntries(Object.entries(bands).map(([grade, items]) => [grade, summarizeTrades(items)]));
}

/** Reprice gross trade outcomes under tougher execution-cost assumptions. */
export function stressTestCosts(trades = [], scenarios = []) {
  return scenarios.map((scenario) => {
    const spreadR = Math.max(0, Number(scenario.spreadR ?? 0));
    const slippageR = Math.max(0, Number(scenario.slippageR ?? 0));
    const commissionR = Math.max(0, Number(scenario.commissionR ?? 0));
    const extraCostR = spreadR + slippageR + commissionR;
    const repriced = trades.map((trade) => ({
      ...trade,
      netPnlR: Number(trade.grossPnlR ?? trade.pnlR ?? 0) - extraCostR,
    }));
    return {
      name: String(scenario.name || 'unnamed'),
      costsR: { spreadR, slippageR, commissionR, totalR: extraCostR },
      ...summarizeTrades(repriced),
    };
  });
}

/** Descriptive robustness gate; deliberately does not claim statistical proof. */
export function minimumOosTrades() {
  const configured = Number(process.env.BACKTEST_MIN_OOS_TRADES);
  return Number.isInteger(configured) && configured >= 1 ? configured : 100;
}

export function assessBacktestRobustness({ outOfSample = {}, stress = [] } = {}) {
  const sampleSize = Number(outOfSample.trades || 0);
  const minimum = minimumOosTrades();
  const enoughData = sampleSize >= minimum;
  const positiveOos = Number(outOfSample.netR || 0) > 0;
  const baselineProfitFactor = Number(outOfSample.profitFactor || 0);
  const baselinePass = enoughData && positiveOos && baselineProfitFactor > 1;
  const stressPasses = stress.filter((item) => Number(item.netR) > 0 && Number(item.profitFactor || 0) > 1).length;
  return {
    sampleSize,
    minimumRecommendedOutOfSampleTrades: minimum,
    enoughData,
    positiveOutOfSampleExpectancy: Number(outOfSample.expectancyR || 0) > 0,
    baselinePass,
    stressScenariosPassed: stressPasses,
    stressScenariosTested: stress.length,
    stressPassRate: stress.length ? Number((stressPasses / stress.length).toFixed(3)) : null,
    verdict: !enoughData ? 'INSUFFICIENT_DATA' : baselinePass && stressPasses === stress.length ? 'PROMISING_NOT_PROVEN' : 'REQUIRES_REVIEW',
    disclaimer: 'Historical replay is not a guarantee of future performance. Results depend on data quality, execution assumptions and market regime.',
  };
}
