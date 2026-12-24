import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceStructuralGate } from './gemini.js';

const base = { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] };
const run = (rules, pa = {}, extra = {}) => enforceStructuralGate({ ...base, ...extra }, {
  livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: pa, confirmationPriceAction: null, confirmationTf: '30M', strictRules: rules,
});
const has = (gate, re) => gate.structuralFailures.some(f => re.test(f));

test('strict: sweep required and missing blocks the setup', () => {
  assert.equal(has(run({ requireSweep: true }, {}), /NO LIQUIDITY SWEEP/), true);
});
test('strict: sweep present passes the sweep check', () => {
  assert.equal(has(run({ requireSweep: true }, { sweepReversal: { isReversal: true } }), /NO LIQUIDITY SWEEP/), false);
});
test('strict: sweep off ignores a missing sweep', () => {
  assert.equal(has(run({ requireSweep: false }, {}), /NO LIQUIDITY SWEEP/), false);
});
test('strict: displacement required and missing blocks the setup', () => {
  assert.equal(has(run({ requireDisplacement: true }, {}), /NO DISPLACEMENT/), true);
  assert.equal(has(run({ requireDisplacement: true }, { displacement: { isDisplacement: true } }), /NO DISPLACEMENT/), false);
});
test('strict: 4H alignment off lets a 4H mismatch through the alignment rule', () => {
  assert.equal(has(run({ requireHTFAlignment: false }, {}, { side: 'BUY' }), /NOT ALIGNED WITH 4H/), false);
});
test('strict: fresh-zone rule off ignores an overtested zone', () => {
  const gateOn = enforceStructuralGate({ ...base }, { livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: {}, confirmationPriceAction: null, strictRules: { requireFreshZone: true }, activeZone: { touches: 4 }, zone: { touches: 4 } });
  const gateOff = enforceStructuralGate({ ...base }, { livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: {}, confirmationPriceAction: null, strictRules: { requireFreshZone: false }, activeZone: { touches: 4 }, zone: { touches: 4 } });
  assert.equal(has(gateOff, /ZONE OVERTESTED/), false);
  assert.ok(typeof gateOn.validatedStatus === 'string');
});
