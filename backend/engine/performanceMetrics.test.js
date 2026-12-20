import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTrades, groupStats, groupStatsByScore, stressTestCosts, assessBacktestRobustness } from './performanceMetrics.js';

test('performance summary reports expectancy, profit factor and streaks using net R', () => {
  const trades = [
    {netPnlR:1.95,setup:'OB',regime:'TRENDING_BULLISH'},
    {netPnlR:-1.05,setup:'OB',regime:'TRENDING_BULLISH'},
    {netPnlR:1.45,setup:'BREAKER',regime:'EXPANSION_BULLISH'},
  ];
  const stats = summarizeTrades(trades);
  assert.equal(stats.trades,3); assert.equal(stats.wins,2); assert.equal(stats.losses,1);
  assert.equal(stats.netR,2.35); assert.equal(stats.expectancyR,0.783);
  assert.equal(stats.maxWinStreak,1); assert.equal(stats.maxLossStreak,1);
  assert.ok(stats.profitFactor > 3);
});

test('performance grouping separates setup and regime results', () => {
  const trades = [
    {netPnlR:2,setup:'OB',regime:'TRENDING_BULLISH'},
    {netPnlR:-1,setup:'OB',regime:'RANGING'},
    {netPnlR:1,setup:'BREAKER',regime:'TRENDING_BULLISH'},
  ];
  assert.deepEqual(Object.keys(groupStats(trades,'setup')).sort(), ['BREAKER','OB']);
  assert.equal(groupStats(trades,'regime').TRENDING_BULLISH.trades,2);
});

test('score grade grouping uses the shared 20-point bands', () => {
  const grouped = groupStatsByScore([
    { score: 19, netPnlR: 1 }, { score: 16, netPnlR: -1 },
    { score: 13, netPnlR: 0.5 }, { score: 8, netPnlR: -0.5 },
  ]);
  assert.equal(grouped['A+ (18-20)'].trades, 1);
  assert.equal(grouped['A (15-17)'].trades, 1);
  assert.equal(grouped['B (12-14)'].trades, 1);
  assert.equal(grouped['C (0-11)'].trades, 1);
});

test('execution stress reprices gross R and reports degraded performance', () => {
  const [result] = stressTestCosts([
    { grossPnlR: 1.5 }, { grossPnlR: -1 },
  ], [{ name: 'stress', spreadR: 0.1, slippageR: 0.1 }]);
  assert.equal(result.netR, 0.1);
  assert.equal(result.trades, 2);
});

test('robustness gate refuses small samples and never labels them proven', () => {
  const result = assessBacktestRobustness({
    outOfSample: { trades: 12, netR: 5, profitFactor: 2, expectancyR: 0.4 },
    stress: [{ netR: 2, profitFactor: 1.5 }],
  });
  assert.equal(result.verdict, 'INSUFFICIENT_DATA');
  assert.equal(result.baselinePass, false);
});

test('robustness gate defaults to 100 out-of-sample trades and is configurable', async () => {
  const { minimumOosTrades } = await import('./performanceMetrics.js');
  const prior = process.env.BACKTEST_MIN_OOS_TRADES;
  try {
    delete process.env.BACKTEST_MIN_OOS_TRADES;
    assert.equal(minimumOosTrades(), 100);
    process.env.BACKTEST_MIN_OOS_TRADES = '250';
    assert.equal(minimumOosTrades(), 250);
    process.env.BACKTEST_MIN_OOS_TRADES = 'nonsense';
    assert.equal(minimumOosTrades(), 100);
    process.env.BACKTEST_MIN_OOS_TRADES = '150';
    const result = assessBacktestRobustness({ outOfSample: { trades: 120, netR: 5, profitFactor: 2, expectancyR: 0.4 }, stress: [] });
    assert.equal(result.enoughData, false);
  } finally {
    if (prior === undefined) delete process.env.BACKTEST_MIN_OOS_TRADES; else process.env.BACKTEST_MIN_OOS_TRADES = prior;
  }
});
