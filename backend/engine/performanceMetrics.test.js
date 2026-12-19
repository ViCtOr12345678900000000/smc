import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTrades, groupStats } from './performanceMetrics.js';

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
