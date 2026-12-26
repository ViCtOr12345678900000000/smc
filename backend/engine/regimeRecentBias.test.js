import test from 'node:test';
import assert from 'node:assert/strict';
import { runRegimeEngine } from './regime.js';

// Closed 4H candles through waypoints [index, price]; high/low sit 250 either side of the close.
function series(points, n = 120) {
  const closes = [];
  for (let i = 0; i < n; i++) {
    let k = 0; while (k < points.length - 2 && i > points[k + 1][0]) k++;
    const [i0, p0] = points[k], [i1, p1] = points[k + 1];
    closes.push(p0 + (p1 - p0) * (i - i0) / (i1 - i0));
  }
  return closes.map(c => ({ open: c, high: c + 250, low: c - 250, close: c }));
}

test('range bias: a decline 20 days ago does not make a recent bullish close read bearish', () => {
  // Down from 60000 to 44600, rally to 50400, lower high at 49500, then a recent close at 50100.
  const r = runRegimeEngine({ candles4H: series([[0, 60000], [60, 44600], [95, 50400], [107, 48600], [115, 49500], [119, 50100]]), candles1H: [] });
  assert.equal(r.regime, 'RANGING');
  assert.equal(r.directionalBias, 'BULLISH');
});
test('range bias: a recent close below the level 20 bars back reads bearish', () => {
  // Mirror of the bullish case: up to 65400, lower lows, a recent close at 59900 (below the level 20 bars back at 60500).
  const r = runRegimeEngine({ candles4H: series([[0, 50000], [60, 65400], [95, 59600], [107, 61400], [115, 60500], [119, 59900]]), candles1H: [] });
  assert.equal(r.regime, 'RANGING');
  assert.equal(r.directionalBias, 'BEARISH');
});
