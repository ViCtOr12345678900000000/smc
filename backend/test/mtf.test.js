import test from 'node:test';
import assert from 'node:assert/strict';
import { synchronizeTimeframes } from '../src/market-data/mtf/synchronization.js';

const candle = (time, close = 100) => ({ time, open: close, high: close + 1, low: close - 1, close, volume: 1, complete: true });
const now = 60 * 60_000 + 10_000;

test('MTF sync accepts fresh completed candles and reports common as-of time', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(55 * 60_000)] }, '15m': { candles: [candle(45 * 60_000)] }, '1h': { candles: [candle(0)] } }, { now });
  assert.equal(result.synchronized, true);
  assert.equal(result.publicationAllowed, true);
  assert.equal(result.asOf, 60 * 60_000);
});

test('MTF sync rejects an unfinished candle', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(60 * 60_000)] } }, { now });
  assert.equal(result.publicationAllowed, false);
  assert.ok(result.issues.some(x => x.includes('NO_COMPLETED_CANDLE')));
});

test('MTF sync rejects stale timeframe data', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(30 * 60_000)] } }, { now });
  assert.equal(result.synchronized, false);
  assert.ok(result.issues.some(x => x.includes('TIMEFRAME_STALE')));
});

test('MTF sync rejects unhealthy provider snapshots', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(55 * 60_000)], feed: { healthy: false } } }, { now });
  assert.equal(result.publicationAllowed, false);
  assert.ok(result.issues.some(x => x.includes('SOURCE_FEED_UNHEALTHY')));
});

test('MTF sync reports missing required timeframes', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(55 * 60_000)] } }, { now, requiredTimeframes: ['5m', '1h'] });
  assert.deepEqual(result.missingRequiredTimeframes, ['1h']);
  assert.equal(result.publicationAllowed, false);
});

test('MTF sync rejects candle gaps', () => {
  const result = synchronizeTimeframes({ '5m': { candles: [candle(45 * 60_000), candle(55 * 60_000)] } }, { now });
  assert.equal(result.publicationAllowed, false);
  assert.ok(result.issues.some(x => x.includes('CANDLE_GAPS_DETECTED')));
});
