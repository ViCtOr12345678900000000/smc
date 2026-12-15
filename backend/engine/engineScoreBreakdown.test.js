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

test('Engine scores its own mapped major support/reaction location instead of reporting S/R location as zero', () => {
  const candles = [];
  for (let i = 0; i < 80; i++) {
    const base = 102 + Math.sin(i * Math.PI / 5) * 1.5;
    let open = base + 0.15, close = base - 0.1;
    let low = Math.min(open, close) - 0.25, high = Math.max(open, close) + 0.25;
    if ([10, 20, 30, 40, 50, 60, 70].includes(i)) {
      low = 99.8; open = 100.2; close = 100.5; high = 101;
    }
    candles.push({ time: i, open, high, low, close, complete: true });
  }
  Object.assign(candles.at(-1), { open: 100.4, low: 99.7, close: 100.8, high: 101.1 });
  const result = runSMCEngine(candles, 'USDJPY', 'Neutral', '4H', { candles4H: candles, candles1D: candles });
  assert.ok(result.marketLocations.activeZone, 'Engine independently maps an active location');
  assert.ok(['SUPPORT', 'BULLISH_REACTION'].includes(result.marketLocations.activeZone.type));
  assert.equal(result.score.breakdown.srLocation, 2);
  assert.equal(result.rejectionDiagnostics.activeLocation, true);
  assert.equal(result.rejectionDiagnostics.scoredLocation, result.marketLocations.activeZone.type);
});

