import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceStructuralGate } from './gemini.js';

const base = { side: 'BUY', direction: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, orderType: 'BUY LIMIT', htfDirection: 'BULLISH', structuralFailures: [] };
const bullFlag = { trend: 'UP', strength: 'MODERATE', trendline: null, patterns: [{ name: 'Bull flag', bias: 'BULLISH', status: 'CONFIRMED' }] };
const bearDouble = { trend: 'DOWN', strength: 'MODERATE', trendline: null, patterns: [{ name: 'Double top', bias: 'BEARISH', status: 'CONFIRMED' }] };
const forming = { trend: 'UP', strength: 'MODERATE', trendline: null, patterns: [{ name: 'Bull flag', bias: 'BULLISH', status: 'FORMING' }] };
const run = (structure, rules = {}) => enforceStructuralGate({ ...base }, {
  livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: { sweepReversal: { isReversal: true }, displacement: { isDisplacement: true } }, confirmationPriceAction: null, structure, strictRules: rules,
});
const has = (g, re) => g.structuralFailures.some(f => re.test(f));

test('patterns: a confirmed pattern on the trade side adds one point', () => {
  assert.equal(run(bullFlag).score20, 17);
  assert.equal(run(null).score20, 16);
});
test('patterns: boost can be switched off', () => {
  assert.equal(run(bullFlag, { patternBoost: false }).score20, 16);
});
test('patterns: a forming pattern does not change the score', () => {
  assert.equal(run(forming).score20, 16);
});
test('patterns: a confirmed pattern against the trade does not block by default', () => {
  assert.equal(has(run(bearDouble), /PATTERN CONFLICT/), false);
});
test('patterns: a confirmed pattern against the trade blocks when the setting is on', () => {
  const g = run(bearDouble, { blockPatternConflict: true });
  assert.equal(has(g, /PATTERN CONFLICT/), true);
  assert.notEqual(g.validatedStatus, 'CONFIRMED');
});
test('patterns: usePatterns off ignores the structure entirely', () => {
  assert.equal(run(bullFlag, { usePatterns: false }).score20, 16);
});
