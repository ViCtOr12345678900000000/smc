import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceStructuralGate } from './gemini.js';

const base = { side: 'BUY', direction: 'BUY', entry: 100, sl: 98, tp1: 104, validatedStatus: 'CONFIRMED', orderType: 'BUY LIMIT', htfDirection: 'BULLISH' };
const gate = score20 => enforceStructuralGate({ ...base, score20 }, {
  livePrice: 100, htfBias: 'BULLISH', candles1H: [], confirmationPriceAction: null, strictRules: {},
  priceAction: { sweepReversal: { isReversal: true }, displacement: { isDisplacement: true } },
});

test('under 50%: a readable score of 10 gate-downgrades to TESTING and probability under 50', () => {
  const g = gate(10);
  assert.equal(g.validatedStatus, 'TESTING');
  assert.ok(g.probability < 50);
});
test('at or above 50%: a score of 14 stays CONFIRMED at 50%', () => {
  const g = gate(14);
  assert.equal(g.validatedStatus, 'CONFIRMED');
  assert.equal(g.probability, 50);
});
test('the Telegram guard and the gate agree: anything under 50% is not CONFIRMED', () => {
  for (const score20 of [6, 8, 10, 11]) assert.notEqual(gate(score20).validatedStatus, 'CONFIRMED');
});
