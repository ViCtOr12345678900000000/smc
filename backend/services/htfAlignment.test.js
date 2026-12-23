import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceStructuralGate } from './gemini.js';

const CONF = { engulfing: { bullish: true, bearish: false }, rejection: { bullish: false, bearish: false } };
const CONF_SELL = { engulfing: { bullish: false, bearish: true }, rejection: { bullish: false, bearish: false } };
const run = (side, htfBias, confirmationPriceAction = side === 'BUY' ? CONF : CONF_SELL) => enforceStructuralGate(
  { side, validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: side === 'BUY' ? 98 : 102, tp1: side === 'BUY' ? 104 : 96, structuralFailures: [] },
  { livePrice: 100, htfBias, candles1H: [], priceAction: null, confirmationPriceAction, confirmationTf: '30M' },
);
const misaligned = gate => gate.structuralFailures.some(f => /NOT ALIGNED WITH 4H/.test(f));

test('4H alignment: BUY with a bullish 4H trend passes', () => {
  assert.equal(misaligned(run('BUY', 'BULLISH')), false);
  assert.equal(misaligned(run('BUY', 'Bullish')), false);
});

test('4H alignment: SELL with a bearish 4H trend passes', () => {
  assert.equal(misaligned(run('SELL', 'BEARISH')), false);
  assert.equal(misaligned(run('SELL', 'Bearish')), false);
});

test('4H alignment: BUY against a bearish 4H trend is blocked from CONFIRMED', () => {
  const gate = run('BUY', 'BEARISH');
  assert.equal(misaligned(gate), true);
  assert.notEqual(gate.validatedStatus, 'CONFIRMED');
});

test('4H alignment: SELL against a bullish 4H trend is blocked from CONFIRMED', () => {
  const gate = run('SELL', 'BULLISH');
  assert.equal(misaligned(gate), true);
  assert.notEqual(gate.validatedStatus, 'CONFIRMED');
});

test('4H alignment: a neutral or unknown 4H trend does not count as aligned', () => {
  assert.equal(misaligned(run('BUY', 'Neutral')), true);
  assert.equal(misaligned(run('SELL', null)), true);
});
