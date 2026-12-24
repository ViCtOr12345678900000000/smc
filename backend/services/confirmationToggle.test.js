import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmationTfFor, enforceStructuralGate } from './gemini.js';

test('timeframe: default mapping is unchanged (1H -> 30M, 4H -> 1H)', () => {
  assert.equal(confirmationTfFor('1H'), '30M');
  assert.equal(confirmationTfFor('4H'), '1H');
});
test('timeframe: a saved choice for 1H is used (15M)', () => {
  assert.equal(confirmationTfFor('1H', { '1H': '15M' }), '15M');
});
test('timeframe: a choice outside the allowed list falls back to the default', () => {
  assert.equal(confirmationTfFor('1H', { '1H': '5M' }), '30M');
  assert.equal(confirmationTfFor('4H', { '4H': '15M' }), '1H');
});

const base = { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] };
const noCandle = { engulfing: { bullish: false, bearish: false }, rejection: { bullish: false, bearish: false } };
const run = (entry, rules) => enforceStructuralGate({ ...base, entry }, {
  livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: {}, confirmationPriceAction: noCandle, confirmationTf: '30M', strictRules: rules,
});
const has = (g, re) => g.structuralFailures.some(f => re.test(f));

test('toggle: the candle rule blocks when it is on', () => {
  assert.equal(has(run(100, { requireConfirmationCandle: true }), /NO CONFIRMATION CANDLE/), true);
});
test('toggle: the candle rule does not block when it is off', () => {
  assert.equal(has(run(100, { requireConfirmationCandle: false }), /NO CONFIRMATION CANDLE/), false);
});

test('missing entry: an entry of 0 is named as MISSING ENTRY', () => {
  assert.equal(has(run(0, {}), /MISSING ENTRY/), true);
});
test('missing entry: a real entry price is not flagged', () => {
  assert.equal(has(run(100, {}), /MISSING ENTRY/), false);
});
