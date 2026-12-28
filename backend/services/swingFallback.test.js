import test from 'node:test';
import assert from 'node:assert/strict';
import { swingFallbackZones } from './geminiZones.js';
// Zig-zag 4H candles: swing low 48000 below price 49000, swing high 50200 above it.
const bars = [];
const closes = [49500, 49000, 48000, 49200, 49600, 50200, 49800, 49400, 49100, 49000, 49100, 49300, 49200, 49000];
closes.forEach((c, i) => bars.push({ time: i, open: c, high: c + 100, low: c - 100, close: c, complete: true }));
test('fallback: a demand zone below price comes from the nearest swing low', () => {
  const z = swingFallbackZones(bars, 49000, 400, 0).find(x => x.type === 'DEMAND');
  assert.ok(z, 'demand zone exists');
  assert.ok(z.high <= 49000, "zone top at or below price");
  assert.equal(z.basis, 'SWING_FALLBACK');
});
test('fallback: a supply zone above price comes from the nearest swing high', () => {
  const z = swingFallbackZones(bars, 49000, 400, 0).find(x => x.type === 'SUPPLY');
  assert.ok(z, 'supply zone exists');
  assert.ok(z.low > 49000);
});
