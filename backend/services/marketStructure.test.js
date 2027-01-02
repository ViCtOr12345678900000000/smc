import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fourHStructure } from './marketStructure.js';

// Zigzag through [index, price, 'H'|'L'] turning points, linear between them.
function zigzag(points, total) {
  const out = [];
  for (let i = 0; i < total; i += 1) {
    let a = points[0]; let b = points[points.length - 1];
    for (let k = 0; k < points.length - 1; k += 1) {
      if (i >= points[k][0] && i <= points[k + 1][0]) { a = points[k]; b = points[k + 1]; break; }
    }
    const span = b[0] - a[0] || 1;
    const v = a[1] + ((b[1] - a[1]) * (i - a[0])) / span;
    const turn = points.find(p => p[0] === i);
    out.push({ open: v, high: turn && turn[2] === 'H' ? turn[1] : v + 0.01, low: turn && turn[2] === 'L' ? turn[1] : v - 0.01, close: v, complete: true });
  }
  return out;
}

// Higher highs and higher lows: H110 L90 (protected low) H120 (higher high), then a pullback.
const UP_BASE = [[0, 100, 'L'], [4, 110, 'H'], [8, 90, 'L'], [12, 120, 'H'], [16, 100, 'L']];

test('bias turns bullish on a close above the last swing high (BOS)', () => {
  const r = fourHStructure(zigzag([...UP_BASE, [20, 95]], 21), 10);
  assert.equal(r.bias, 'BULLISH');
  assert.equal(r.lastEvent.type, 'BOS_UP');
  assert.equal(r.protectedLow, 90);
});

test('a pullback that does not close through the protected low keeps the bullish bias', () => {
  const r = fourHStructure(zigzag([...UP_BASE, [20, 95]], 21), 10);
  assert.equal(r.bias, 'BULLISH');
});

test('a close through the protected low flips bias bearish (CHoCH down)', () => {
  const r = fourHStructure(zigzag([...UP_BASE, [20, 85]], 21), 10);
  assert.equal(r.bias, 'BEARISH');
  assert.equal(r.lastEvent.type, 'CHOCH_DOWN');
});

test('flat price with no confirmed swings is neutral, regime RANGE', () => {
  const flat = Array.from({ length: 20 }, () => ({ open: 100, high: 100.2, low: 99.8, close: 100, complete: true }));
  const r = fourHStructure(flat, 10);
  assert.equal(r.available, true);
  assert.equal(r.bias, 'NEUTRAL');
  assert.equal(r.regime, 'RANGE');
});

test('too few closed 4H candles means the structure is unavailable, not neutral', () => {
  const r = fourHStructure(zigzag(UP_BASE, 6), 30);
  assert.equal(r.available, false);
  assert.equal(r.bias, 'UNAVAILABLE');
});
