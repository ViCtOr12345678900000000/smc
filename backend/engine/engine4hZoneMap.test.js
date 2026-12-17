import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEngine4HZoneMap } from './index.js';

test('4H map does not promote ordinary support/resistance or swing noise into reaction zones', () => {
  const candles = [];
  for (let i = 0; i < 100; i++) {
    const mid = 100 + Math.sin(i * Math.PI / 6) * 3 + i * 0.015;
    const open = mid + Math.sin(i) * 0.2, close = mid + Math.cos(i) * 0.2;
    candles.push({ time: i, open, high: Math.max(open, close) + 0.25, low: Math.min(open, close) - 0.25, close, complete: true });
  }
  const map = buildEngine4HZoneMap(candles, candles, 100, 1);
  assert.ok(map);
  assert.equal(map.owner, 'SMC_ENGINE');
  assert.equal(map.independentOfGemini, true);
  assert.deepEqual(map.reactionZones, []);
  assert.equal(map.bullishZone, null);
  assert.equal(map.bearishZone, null);
  assert.equal(map.displayReactionZones.length, 2);
  assert.equal(map.displayBullishZone.candidateOnly, true);
  assert.equal(map.displayBearishZone.candidateOnly, true);
  assert.equal(map.displayBullishZone.quality, 'PROVISIONAL_STRUCTURAL');
  assert.equal(map.displayBearishZone.quality, 'PROVISIONAL_STRUCTURAL');
});
