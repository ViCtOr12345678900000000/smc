import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePositionSize, evaluatePortfolioRisk } from './risk.js';

test('position size uses explicit instrument tick specifications and rounds down', () => {
  const result = calculatePositionSize({ equity: 10000, riskPercent: 1, entry: 1.1, stop: 1.095, tickSize: 0.0001, tickValuePerLot: 10, lotStep: 0.01 });
  assert.equal(result.allowed, true);
  assert.equal(result.lots, 0.2);
  assert.ok(Math.abs(result.estimatedStopLoss - 100) < 1e-8);
});

test('position sizing refuses missing/invalid instrument specifications', () => {
  assert.throws(() => calculatePositionSize({ equity: 10000, riskPercent: 1, entry: 100, stop: 99 }), /finite number/);
});

test('portfolio risk blocks excess aggregate exposure and duplicate symbols', () => {
  assert.equal(evaluatePortfolioRisk({ openPositions: [{ symbol: 'EURUSD', riskPercent: 2 }], candidate: { symbol: 'GBPUSD', riskPercent: 2 }, maxOpenRiskPercent: 3 }).allowed, false);
  assert.equal(evaluatePortfolioRisk({ openPositions: [{ symbol: 'EURUSD', riskPercent: 1 }], candidate: { symbol: 'EURUSD', riskPercent: 1 } }).allowed, false);
});
