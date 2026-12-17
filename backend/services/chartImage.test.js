import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrimaryZoneChartCandles, renderChartImage } from './chartImage.js';

test('primary reaction-zone chart always uses a balanced rolling 4H window', () => {
  const fourHour = Array.from({ length: 140 }, (_, i) => ({ time: i, close: i }));
  const oneHour = [{ time: '1H-only' }];
  const selected = getPrimaryZoneChartCandles({ '4H': fourHour, '1H': oneHour, '30m': oneHour });
  assert.equal(selected.length, 100);
  assert.equal(selected[0].time, 40);
  assert.equal(selected.at(-1).time, 139);
});

test('missing 4H candles do not silently substitute 1H or 30M data', () => {
  assert.deepEqual(getPrimaryZoneChartCandles({ '1H': [{ close: 1 }], '30m': [{ close: 2 }] }), []);
});

test('chart renderer accepts and renders Engine reaction zones and S/R overlays', () => {
  const png = renderChartImage({
    candles: [{ open: 101, high: 106, low: 99, close: 103 }],
    zones: [{ id: 'D-1', type: 'BULLISH_REACTION', low: 100, high: 102 }],
    srZones: [{ id: 'R-1', type: 'RESISTANCE', price: 108 }],
    livePrice: 103,
  });
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});
