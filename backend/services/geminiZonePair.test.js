import test from 'node:test';
import assert from 'node:assert/strict';
import { updateGeminiZonePair } from './geminiZonePair.js';

test('Gemini primary 4H zone pair locks while price remains between boundaries', async () => {
  const zones = [
    { id: 'bull-4h', tf: '4H', type: 'BULLISH_REACTION', direction: 'Bullish', low: 95, high: 97, touches: 0, source: 'impulse origin' },
    { id: 'bear-4h', tf: '4H', type: 'BEARISH_REACTION', direction: 'Bearish', low: 103, high: 105, touches: 0, source: 'displacement origin' },
  ];
  const first = await updateGeminiZonePair('PAIRTEST1', { price: 100, zones });
  assert.equal(first.locked, true);
  assert.equal(first.status, 'ACTIVE ZONES LOCKED — WAITING FOR INTERACTION');
  const next = await updateGeminiZonePair('PAIRTEST1', { price: 101, zones: [] });
  assert.equal(next.locked, true);
  assert.deepEqual([next.pair.bullish.low, next.pair.bullish.high], [95, 97]);
  assert.deepEqual([next.pair.bearish.low, next.pair.bearish.high], [103, 105]);
});

test('zone interaction unlocks the pair and records the event', async () => {
  const zones = [
    { id: 'bull-4h', tf: '4H', type: 'BULLISH_REACTION', low: 95, high: 97 },
    { id: 'bear-4h', tf: '4H', type: 'BEARISH_REACTION', low: 103, high: 105 },
  ];
  await updateGeminiZonePair('PAIRTEST2', { price: 100, zones });
  const touched = await updateGeminiZonePair('PAIRTEST2', { price: 96, zones });
  assert.equal(touched.locked, false);
  assert.equal(touched.lastEvent.type, 'ZONE_INTERACTION');
  assert.equal(touched.lastEvent.zone, 'BULLISH');
});

test('zones without explicit 1H/4H timeframe or exact boundaries are not promoted', async () => {
  const result = await updateGeminiZonePair('PAIRTEST3', { price: 100, zones: [
    { type: 'BULLISH_REACTION', low: 95, high: 97 },
    { type: 'BEARISH_REACTION', tf: '1D', low: 103, high: 105 },
  ] });
  assert.equal(result.pair, null);
  assert.equal(result.status, 'NO_VALID_4H_ZONE_PAIR');
});


test('1H zones cannot substitute for a missing primary 4H bullish or bearish zone', async () => {
  const result = await updateGeminiZonePair('PAIRTEST4', { price: 100, zones: [
    { type: 'BULLISH_REACTION', direction: 'Bullish', tf: '4H', low: 95, high: 97 },
    { type: 'BEARISH_REACTION', direction: 'Bearish', tf: '1H', low: 103, high: 105 },
  ] });
  assert.equal(result.pair.bullish.low, 95);
  assert.equal(result.pair.bearish, null);
  assert.equal(result.status, 'BEARISH_ZONE_UNAVAILABLE');
});

test('pair selection keeps both valid 4H sides even when live price is outside the bracket', async () => {
  const result = await updateGeminiZonePair('PAIRTEST5', { price: 110, zones: [
    { id: 'bull-below', timeframe: '4h', direction: 'Bullish', low: 90, high: 92, source: '4H demand impulse origin' },
    { id: 'bear-above', timeframe: '4h', direction: 'Bearish', low: 98, high: 100, source: '4H supply displacement origin' },
  ] });
  assert.ok(result.pair);
  assert.equal(result.pair.bullish.id, 'bull-below');
  assert.equal(result.pair.bearish.id, 'bear-above');
  assert.equal(result.position, 'ABOVE_BEARISH_ZONE');
});

test('pair selection does not invent a missing bearish or bullish 4H zone', async () => {
  const result = await updateGeminiZonePair('PAIRTEST6', { price: 100, zones: [
    { id: 'bull-only', timeframe: '4H', type: 'BULLISH_REACTION', low: 90, high: 95 },
  ] });
  assert.equal(result.pair.bullish.id, 'bull-only');
  assert.equal(result.pair.bearish, null);
  assert.equal(result.status, 'BEARISH_ZONE_UNAVAILABLE');
});

test('touching one zone preserves both original zone identities and boundaries', async () => {
  const zones = [
    { id: 'bull-touch-preserve', tf: '4H', type: 'BULLISH_REACTION', low: 95, high: 97 },
    { id: 'bear-touch-preserve', tf: '4H', type: 'BEARISH_REACTION', low: 103, high: 105 },
  ];
  await updateGeminiZonePair('PAIRTEST7', { price: 100, zones });
  const touched = await updateGeminiZonePair('PAIRTEST7', { price: 96, zones: [] });
  assert.equal(touched.pair.bullish.id, 'bull-touch-preserve');
  assert.equal(touched.pair.bearish.id, 'bear-touch-preserve');
  assert.equal(touched.pair.bullish.lifecycle, 'TESTED');
  assert.equal(touched.pair.bearish.lifecycle, 'ACTIVE');
});

test('breaking bearish zone retires only bearish side and preserves original bullish zone', async () => {
  const original = [
    { id: 'bull-survives-break', tf: '4H', type: 'BULLISH_REACTION', low: 95, high: 97 },
    { id: 'bear-breaks', tf: '4H', type: 'BEARISH_REACTION', low: 103, high: 105 },
  ];
  await updateGeminiZonePair('PAIRTEST8', { price: 100, zones: original });
  const broken = await updateGeminiZonePair('PAIRTEST8', { price: 108, zones: [
    ...original,
    { id: 'new-bear-after-break', tf: '4H', type: 'BEARISH_REACTION', low: 110, high: 112 },
  ], candles: [
    { open: 104, high: 106, low: 103, close: 106 },
    { open: 106, high: 108, low: 105, close: 107 },
  ] });
  assert.equal(broken.pair.bullish.id, 'bull-survives-break');
  assert.equal(broken.pair.bearish.id, 'new-bear-after-break');
  assert.equal(broken.pair.bullish.lifecycle, 'ACTIVE');
  assert.equal(broken.history.some(e => e.type === 'ZONE_BROKEN' && e.zone === 'BEARISH'), true);
  const next = await updateGeminiZonePair('PAIRTEST8', { price: 109, zones: original });
  assert.equal(next.pair.bullish.id, 'bull-survives-break');
  assert.equal(next.pair.bearish.id, 'new-bear-after-break');
  assert.equal(next.pair.bearish.id === 'bear-breaks', false);
});

test('a live-price wick beyond a zone is not enough to break it', async () => {
  const zones = [
    { id: 'bull-wick-only', tf: '4H', type: 'BULLISH_REACTION', low: 95, high: 97 },
    { id: 'bear-wick-only', tf: '4H', type: 'BEARISH_REACTION', low: 103, high: 105 },
  ];
  await updateGeminiZonePair('PAIRTEST9', { price: 100, zones });
  const result = await updateGeminiZonePair('PAIRTEST9', { price: 108, zones: [], candles: [
    { open: 104, high: 109, low: 103, close: 104 },
  ] });
  assert.equal(result.pair.bearish.id, 'bear-wick-only');
  assert.equal(result.pair.bullish.id, 'bull-wick-only');
});
