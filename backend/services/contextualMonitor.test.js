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
