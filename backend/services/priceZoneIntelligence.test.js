import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPriceAgainstZone, buildPriceZoneIntelligence } from './priceZoneIntelligence.js';

const demand = { id: 'D-1', type: 'BULLISH_REACTION', low: 100, high: 105 };

test('price inside zone is explicitly identified', () => {
  const result = classifyPriceAgainstZone({ zone: demand, livePrice: 102 });
  assert.equal(result.state, 'INSIDE_ZONE');
  assert.equal(result.zoneId, 'D-1');
});

test('transition from outside to inside is ENTERED_ZONE', () => {
  const result = classifyPriceAgainstZone({ zone: demand, livePrice: 102, previousPrice: 110 });
  assert.equal(result.state, 'ENTERED_ZONE');
});

test('price materially below demand is BELOW_ZONE, not APPROACHING or BROKEN', () => {
  const result = classifyPriceAgainstZone({ zone: demand, livePrice: 90 });
  assert.equal(result.state, 'BELOW_ZONE');
  assert.equal(result.breakConfirmed, false);
});

test('a completed candle close below bullish demand confirms BROKEN', () => {
  const result = classifyPriceAgainstZone({ zone: demand, livePrice: 98, lastCompletedCandle: { closed: true, close: 99, timestamp: '2026-12-16T16:00:00Z' } });
  assert.equal(result.state, 'BROKEN');
  assert.equal(result.breakConfirmed, true);
});

test('an unconfirmed candle touch is distinguished from a confirmed break', () => {
  const result = classifyPriceAgainstZone({ zone: demand, livePrice: 98, lastCompletedCandle: { closed: true, high: 106, low: 99, close: 106 } });
  assert.equal(result.state, 'CANDLE_TOUCHED_UNCONFIRMED');
  assert.equal(result.breakConfirmed, false);
});

test('aggregate map reports zone IDs and nearest zone', () => {
  const result = buildPriceZoneIntelligence({ zones: [demand], livePrice: 103 });
  assert.equal(result.overallState, 'INSIDE_ENGINE_ZONE');
  assert.deepEqual(result.insideZoneIds, ['D-1']);
  assert.equal(result.nearestZone.zoneId, 'D-1');
});
