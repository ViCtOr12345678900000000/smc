import test from 'node:test';
import assert from 'node:assert/strict';
import { runSMCEngine } from './index.js';

test('Engine publishes the ten visible 0-2 confirmation factors summing to score20', () => {
  const candles = [];
  for (let i = 0; i < 180; i++) {
    const base = 100 + Math.sin(i * Math.PI / 8) * 2 + i * 0.01;
    const open = base + Math.sin(i * 1.7) * 0.25;
    const close = base + Math.cos(i * 1.3) * 0.25;
    candles.push({ time: i, open, high: Math.max(open, close) + 0.35, low: Math.min(open, close) - 0.35, close, complete: true });
  }
  const result = runSMCEngine(candles, 'XAUUSD', 'Neutral', '4H', { candles4H: candles, candles1D: candles });
  const keys = ['htfContext','srLocation','structure','liquidity','obFvg','displacement','candleConfirmation','ltfConfirmation','targetSpace','rrQuality'];
  assert.deepEqual(Object.keys(result.score.breakdown).sort(), [...keys].sort());
  for (const key of keys) assert.ok(result.score.breakdown[key] >= 0 && result.score.breakdown[key] <= 2, `${key} is within 0-2`);
  assert.equal(Object.values(result.score.breakdown).reduce((sum, value) => sum + value, 0), result.score.total);
});
