import test from 'node:test';
import assert from 'node:assert/strict';
import { saveDailyGeminiMarketMap, loadDailyGeminiMarketMap, detectDailyMapBreak } from './dailyGeminiMarketMap.js';
import { persistGet, persistSet } from './persist.js';

const day = '2099-03-14';
const symbol = 'TESTDAILYMAP';
const key = `gemini:daily-market-map:v1:${day}:${symbol}`;

test('daily market map persists both directional 4H zones and marks missing sides', async () => {
  await persistSet(key, null);
  const saved = await saveDailyGeminiMarketMap(symbol, { pair: {
    bullish: { id: 'bull-1', low: 100, high: 105, lifecycle: 'ACTIVE' },
    bearish: { id: 'bear-1', low: 120, high: 125, lifecycle: 'ACTIVE' },
  } }, { day });
  assert.equal(saved.scanStatus, 'COMPLETE');
  assert.equal(saved.pair.bullish.id, 'bull-1');
  assert.equal(saved.pair.bearish.id, 'bear-1');
  assert.deepEqual(saved.missingSides, []);
  assert.equal((await loadDailyGeminiMarketMap(symbol, day)).pair.bullish.low, 100);
});

test('daily market map keeps existing valid zone boundaries locked within the day', async () => {
  const first = await saveDailyGeminiMarketMap(symbol, { pair: {
    bullish: { id: 'bull-1', low: 100, high: 105, lifecycle: 'ACTIVE' },
    bearish: { id: 'bear-1', low: 120, high: 125, lifecycle: 'ACTIVE' },
  } }, { day });
  const second = await saveDailyGeminiMarketMap(symbol, { pair: {
    bullish: { id: 'bull-new', low: 102, high: 107, lifecycle: 'ACTIVE' },
    bearish: { id: 'bear-new', low: 122, high: 127, lifecycle: 'ACTIVE' },
  } }, { day });
  assert.equal(second.pair.bullish.id, first.pair.bullish.id);
  assert.equal(second.pair.bullish.low, 100);
  assert.equal(second.pair.bearish.id, first.pair.bearish.id);
});

test('broken side can be replaced without replacing the opposite valid side', async () => {
  await persistSet(key, { symbol, day, pair: {
    bullish: { id: 'bull-old', low: 100, high: 105, lifecycle: 'BROKEN' },
    bearish: { id: 'bear-keep', low: 120, high: 125, lifecycle: 'ACTIVE' },
  }, scanCount: 1, scannedAt: '2099-03-14T00:00:00.000Z' });
  const updated = await saveDailyGeminiMarketMap(symbol, { pair: {
    bullish: { id: 'bull-new', low: 98, high: 103, lifecycle: 'ACTIVE' },
    bearish: { id: 'bear-other', low: 121, high: 126, lifecycle: 'ACTIVE' },
  } }, { day });
  assert.equal(updated.pair.bullish.id, 'bull-new');
  assert.equal(updated.pair.bearish.id, 'bear-keep');
});


test('two completed 4H closes beyond a zone mark only that side broken', async () => {
  const breakDay = '2099-03-15';
  const breakSymbol = 'TESTBREAKMAP';
  await saveDailyGeminiMarketMap(breakSymbol, { pair: {
    bullish: { id:'bull-break', low:100, high:105, lifecycle:'ACTIVE' },
    bearish: { id:'bear-safe', low:120, high:125, lifecycle:'ACTIVE' },
  } }, { day:breakDay });
  const candles = [
    { close:98, complete:true },
    { close:97, complete:true },
  ];
  const result = await detectDailyMapBreak(breakSymbol, candles, 1, breakDay);
  assert.deepEqual(result.invalidatedSides, ['bullish']);
  assert.equal(result.map.pair.bullish.lifecycle, 'BROKEN');
  assert.equal(result.map.pair.bearish.lifecycle, 'ACTIVE');
});


test('daily map retains a broken zone and its opposite side across subsequent saves', async () => {
  const persistDay = '2099-03-16';
  const persistSymbol = 'TESTBROKENPERSIST';
  await saveDailyGeminiMarketMap(persistSymbol, { pair: {
    bullish: { id:'bull-broken', low:100, high:105, lifecycle:'BROKEN', status:'BROKEN', timeframe:'4H' },
    bearish: { id:'bear-live', low:120, high:125, lifecycle:'ACTIVE', timeframe:'4H' },
  } }, { day:persistDay });
  const afterGeminiFailure = await saveDailyGeminiMarketMap(persistSymbol, { pair: { bullish:null, bearish:null } }, { day:persistDay, source:'gemini-error-recovery' });
  assert.equal(afterGeminiFailure.pair.bullish.lifecycle, 'BROKEN');
  assert.equal(afterGeminiFailure.pair.bearish.id, 'bear-live');
});

test('stale or unfinished 4H candles cannot invalidate a saved daily zone', async () => {
  const staleDay = '2099-03-17';
  const staleSymbol = 'TESTSTALEBREAKMAP';
  await saveDailyGeminiMarketMap(staleSymbol, { pair: {
    bullish: { id:'bull-stale', low:100, high:105, lifecycle:'ACTIVE', timeframe:'4H' },
    bearish: { id:'bear-safe-stale', low:120, high:125, lifecycle:'ACTIVE', timeframe:'4H' },
  } }, { day:staleDay });
  const result = await detectDailyMapBreak(staleSymbol, [
    { time:1, close:98, complete:true, _stale:true },
    { time:2, close:97, complete:false },
  ], 1, staleDay);
  assert.deepEqual(result.invalidatedSides, []);
  assert.equal(result.map.pair.bullish.lifecycle, 'ACTIVE');
});
