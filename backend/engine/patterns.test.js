import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStructure, structureAlignment } from './patterns.js';

// Piecewise-linear closes through waypoints [index, price]; high/low sit 0.3 either side of the close.
function path(points) {
  const n = points[points.length - 1][0] + 1;
  const closes = [];
  for (let i = 0; i < n; i++) {
    let seg = 0;
    while (seg < points.length - 2 && i > points[seg + 1][0]) seg++;
    const [i0, p0] = points[seg], [i1, p1] = points[seg + 1];
    closes.push(i1 === i0 ? p1 : p0 + (p1 - p0) * (i - i0) / (i1 - i0));
  }
  return closes.map(c => ({ open: c, high: c + 0.3, low: c - 0.3, close: c }));
}
const find = (s, name) => s.patterns.find(p => p.name === name);

test('trend: higher highs and higher lows read as UP', () => {
  const s = analyzeStructure(path([[0, 100], [6, 104], [10, 101], [16, 108], [20, 105], [26, 112], [29, 110]]));
  assert.equal(s.trend, 'UP');
});

test('double top: two equal peaks with a broken neckline is CONFIRMED and BEARISH', () => {
  const s = analyzeStructure(path([[0, 100], [10, 110], [20, 100], [30, 110.2], [36, 98], [39, 97]]));
  const p = find(s, 'Double top');
  assert.ok(p, 'double top detected');
  assert.equal(p.bias, 'BEARISH');
  assert.equal(p.status, 'CONFIRMED');
});

test('bull flag: impulse, shallow tight pullback, then a close above the flag is CONFIRMED', () => {
  const closes = path([[0, 100], [11, 100], [17, 106], [24, 105.8], [28, 106.1], [29, 107.5]]);
  const s = analyzeStructure(closes);
  const p = find(s, 'Bull flag');
  assert.ok(p, 'bull flag detected');
  assert.equal(p.bias, 'BULLISH');
  assert.equal(p.status, 'CONFIRMED');
});

test('trendline: a close through the rising support line is BROKEN', () => {
  const s = analyzeStructure(path([[0, 100], [5, 104], [10, 100], [15, 107], [20, 103], [25, 112], [28, 111], [29, 95]]));
  assert.equal(s.trend, 'UP');
  assert.ok(s.trendline, 'trendline found');
  assert.equal(s.trendline.type, 'SUPPORT');
  assert.equal(s.trendline.status, 'BROKEN');
});

test('short history: fewer than 20 candles returns no structure', () => {
  const s = analyzeStructure(path([[0, 100], [10, 101]]));
  assert.equal(s.patterns.length, 0);
  assert.equal(s.trendline, null);
});

test('alignment: a confirmed bullish pattern supports a BUY and conflicts with a SELL', () => {
  const structure = { patterns: [{ name: 'Bull flag', bias: 'BULLISH', status: 'CONFIRMED' }] };
  assert.equal(structureAlignment(structure, 'BUY').aligned, true);
  assert.equal(structureAlignment(structure, 'SELL').conflict, true);
});
test('alignment: a forming pattern is neither aligned nor a conflict', () => {
  const structure = { patterns: [{ name: 'Bull flag', bias: 'BULLISH', status: 'FORMING' }] };
  const a = structureAlignment(structure, 'SELL');
  assert.equal(a.aligned, false);
  assert.equal(a.conflict, false);
});
