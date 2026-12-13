import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrimaryZoneChartCandles } from './chartImage.js';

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
