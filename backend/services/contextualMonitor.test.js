import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDirectionalRejection, timeframeRow } from './zoneConfirmation.js';

const row = (timeframe, direction = 'BULLISH', state = 'CONFIRMED') => ({
  timeframe, candleTime: '2026-12-13T12:00:00Z', candleClosed: true,
  direction, state, patterns: ['Bullish rejection'], evidence: ['Lower wick rejected demand and candle closed in upper third'],
});

test('30M completed bullish rejection qualifies at bullish demand', () => {
  const data = { systems: { gemini: { multiTimeframePriceAction: { timeframes: [row('30M')] } } } };
  assert.equal(hasDirectionalRejection(data, '30M', 'BULLISH'), true);
});

test('15M evidence cannot substitute for missing 30M confirmation', () => {
  const data = { systems: { gemini: { multiTimeframePriceAction: { timeframes: [row('15M')] } } } };
  assert.equal(timeframeRow(data, '30M'), null);
  assert.equal(hasDirectionalRejection(data, '30M', 'BULLISH'), false);
});

test('wrong-direction rejection does not qualify for the approached zone', () => {
  const data = { multiTimeframePriceAction: { timeframes: [row('1H', 'BEARISH')] } };
  assert.equal(hasDirectionalRejection(data, '1H', 'BULLISH'), false);
});

test('forming or incomplete candles cannot trigger confirmation', () => {
  const data = { multiTimeframePriceAction: { timeframes: [{ ...row('2H'), candleClosed: false }] } };
  assert.equal(hasDirectionalRejection(data, '2H', 'BULLISH'), false);
});

test('1H/2H evidence is read from the requested timeframe only', () => {
  const data = { multiTimeframePriceAction: { timeframes: [row('30M', 'NEUTRAL', 'NO_TRIGGER'), row('1H'), row('2H')] } };
  assert.equal(hasDirectionalRejection(data, '1H', 'BULLISH'), true);
  assert.equal(hasDirectionalRejection(data, '2H', 'BULLISH'), true);
});

import { classifyZoneTransition } from './zoneTransition.js';

test('far price does not arm zone monitoring; near price only prepares', () => {
  const zone = { id: 'demand-1', low: 100, high: 102, side: 'BULLISH' };
  assert.equal(classifyZoneTransition(95, zone).approaching, false);
  const near = classifyZoneTransition(99.8, zone);
  assert.equal(near.inside, false);
  assert.equal(near.approaching, true);
  assert.equal(near.entered, false);
});

test('first zone entry triggers one edge and repeated in-zone ticks do not', () => {
  const zone = { id: 'demand-1', low: 100, high: 102, side: 'BULLISH' };
  const first = classifyZoneTransition(101, zone);
  assert.equal(first.entered, true);
  const repeated = classifyZoneTransition(101.2, zone, { zone: first.zone, inside: true });
  assert.equal(repeated.entered, false);
});

test('leaving and re-entering a zone creates a new entry edge', () => {
  const zone = { id: 'demand-1', low: 100, high: 102, side: 'BULLISH' };
  const returned = classifyZoneTransition(101, zone, { zone: 'demand-1:100:102', inside: false });
  assert.equal(returned.entered, true);
});

import { executeGeminiEvent } from './geminiEventDispatcher.js';

test('zone entry requests fresh full Gemini analysis before existing zone confirmation', async () => {
  const calls = [];
  const snapshot = { currentPrice: 101, pair: { bullish: { low: 100, high: 102, side: 'BULLISH' } } };
  await executeGeminiEvent({ type: 'ZONE_ENTRY', symbol: 'EURUSD', price: 101 }, snapshot, {
    baseUrl: 'http://test',
    getAnalysis: async (...args) => { calls.push(['analysis', ...args.slice(1)]); return { status: 'WAITING' }; },
    confirmAtZone: async (...args) => { calls.push(['confirm', args[1], args[2].currentPrice]); },
  });
  assert.deepEqual(calls, [['analysis', 'EURUSD', '4H', false, '30M', true], ['confirm', 'EURUSD', 101]]);
});

test('zone entry does not issue a second confirmation alert after Gemini already confirms', async () => {
  let confirmations = 0;
  await executeGeminiEvent({ type: 'ZONE_ENTRY', symbol: 'EURUSD', price: 101 }, {}, {
    getAnalysis: async () => ({ status: 'CONFIRMED' }),
    confirmAtZone: async () => { confirmations++; },
  });
  assert.equal(confirmations, 0);
});

test('periodic fallback uses existing zone confirmation flow without forcing full analysis', async () => {
  const calls = [];
  await executeGeminiEvent({ type: 'PERIODIC_RECHECK', symbol: 'EURUSD', price: 101 }, {}, {
    confirmAtZone: async (...args) => calls.push(args[1]),
    getAnalysis: async () => assert.fail('periodic fallback must not force full analysis'),
  });
  assert.deepEqual(calls, ['EURUSD']);
});

test('sweep, rejection, displacement and structure request fresh Gemini analysis', async () => {
  const types = ['LIQUIDITY_SWEEP', 'REJECTION', 'DISPLACEMENT', 'STRUCTURE'];
  for (const type of types) {
    let calls = 0;
    await executeGeminiEvent({ type, symbol: 'EURUSD', price: 101 }, {}, { getAnalysis: async (...args) => { calls++; assert.equal(args[2], '4H'); assert.equal(args[5], true); }, confirmAtZone: async () => {} });
    assert.equal(calls, 1, `${type} should request a fresh Gemini review`);
  }
});

test('zone approach sends one preparation analysis with event context', async () => {
  const { executeGeminiEvent } = await import('./geminiEventDispatcher.js');
  const calls = [];
  await executeGeminiEvent({ type: 'ZONE_APPROACH', symbol: 'BTCUSD', price: 99 }, { pair: { bullish: { low: 100, high: 102 } } }, {
    baseUrl: 'http://test',
    getAnalysis: async (...args) => { calls.push(args.slice(1)); return { zonePreparationMode: true }; },
    confirmAtZone: async () => assert.fail('approach must not confirm a trade'),
  });
  assert.deepEqual(calls, [['BTCUSD', '4H', false, '30M', true, 'approach']]);
});

test('zone invalidation requests targeted analysis for only the affected instrument and side', async () => {
  const { executeGeminiEvent } = await import('./geminiEventDispatcher.js');
  const calls = [];
  await executeGeminiEvent({ type: 'ZONE_INVALIDATION', symbol: 'EURUSD', side: 'bullish', price: 1.07 }, {}, {
    baseUrl: 'http://test',
    getAnalysis: async (...args) => { calls.push(args.slice(1)); return { status: 'WAITING' }; },
    confirmAtZone: async () => assert.fail('invalidation uses targeted rediscovery, not confirmation'),
  });
  assert.deepEqual(calls, [['EURUSD', '4H', false, '30M', true, 'invalidation:bullish']]);
});
