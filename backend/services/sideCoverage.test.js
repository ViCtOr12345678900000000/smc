import test from 'node:test';
import assert from 'node:assert/strict';
import { tagCounterTrendCandidates, summarizeSides, enforceStructuralGate, resolveHtfDirection } from './gemini.js';

const DISPLACEMENT = { displacement: { isDisplacement: true, confirmed: true }, sweepReversal: { isReversal: false }, liquidity: { isSweep: false } };
const NO_EVIDENCE = { displacement: { isDisplacement: false, confirmed: false }, sweepReversal: { isReversal: false }, liquidity: { isSweep: false } };
const SWEEP_REVERSAL = { displacement: { isDisplacement: false, confirmed: false }, sweepReversal: { isReversal: true }, liquidity: { isSweep: true } };

test('gate: counter-trend BUY scoring 16 is WATCHING', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT },
  );
  assert.equal(gate.counterTrend, true);
  assert.equal(gate.validatedStatus, 'WATCHING');
});

test('gate: counter-trend BUY scoring 17 with displacement stays WATCHING unless the direction rules approve it', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT },
  );
  assert.notEqual(gate.validatedStatus, 'CONFIRMED');
});

test('gate: counter-trend BUY scoring 17 without qualifying evidence is WATCHING', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: NO_EVIDENCE },
  );
  assert.equal(gate.validatedStatus, 'WATCHING');
});

test('gate: with-trend SELL on a bearish bias is not counter-trend and is not forced to WATCHING', () => {
  const gate = enforceStructuralGate(
    { side: 'SELL', validatedStatus: 'TESTING', score20: 14, entry: 100, sl: 102, tp1: 96, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: NO_EVIDENCE },
  );
  assert.equal(gate.counterTrend, false);
  assert.notEqual(gate.validatedStatus, 'WATCHING');
});

test('tagging: counter-trend candidate is tagged, not downgraded (the direction rules decide)', () => {
  const [c] = tagCounterTrendCandidates([{ side: 'BUY', state: 'CONFIRMED', score20: 17, missingConditions: [] }], 'BEARISH', NO_EVIDENCE);
  assert.equal(c.counterTrend, true);
  assert.equal(c.state, 'CONFIRMED');
});

test('tagging: with-trend candidate is not tagged counter-trend', () => {
  const [c] = tagCounterTrendCandidates([{ side: 'BUY', state: 'CONFIRMED', score20: 18 }], 'BULLISH', DISPLACEMENT);
  assert.equal(c.counterTrend, false);
});

test('tagging and gate agree on the same inputs', () => {
  const candidate = { side: 'BUY', state: 'CONFIRMED', score20: 16 };
  const [tagged] = tagCounterTrendCandidates([candidate], 'BEARISH', DISPLACEMENT);
  const gate = enforceStructuralGate({ side: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, structuralFailures: [] }, { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT });
  assert.equal(tagged.counterTrend, true);
  assert.equal(gate.validatedStatus, 'WATCHING');
});

test('gate: a counter-trend setup approved by the direction rules clears the counter-trend blocks', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 18, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT, counterTrendApproved: true },
  );
  assert.equal(gate.structuralFailures.some(f => /NOT ALIGNED WITH 4H|HTF CONFLICT|PA STRUCTURE CONFLICT/.test(f)), false);
  assert.notEqual(gate.validatedStatus, 'WATCHING');
});

test('gate: without approval the same counter-trend setup is still blocked', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 18, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT },
  );
  assert.equal(gate.validatedStatus, 'WATCHING');
});

test('HTF resolver: engine direction wins over Gemini, Gemini is the fallback, absence is explicit', () => {
  assert.deepEqual(resolveHtfDirection({ geminiMTF: { '4H': { direction: 'Bullish' } } }, { htfBias: 'Bearish' }), { direction: 'BEARISH', source: 'engine' });
  assert.deepEqual(resolveHtfDirection({ geminiMTF: { '4H': { direction: 'Bearish' } } }, {}), { direction: 'BEARISH', source: 'gemini' });
  assert.deepEqual(resolveHtfDirection({}, {}), { direction: 'NEUTRAL', source: 'unavailable' });
  assert.deepEqual(resolveHtfDirection({}, { htfBias: 'Neutral' }), { direction: 'NEUTRAL', source: 'engine' });
});

test('summary: best SELL is shown even when a counter-trend BUY scores higher, and htf fields are returned', () => {
  const candidates = tagCounterTrendCandidates([
    { id: 'b', side: 'BUY', state: 'TESTING', score20: 16 },
    { id: 's', side: 'SELL', state: 'WATCHING', score20: 12 },
  ], 'BEARISH', NO_EVIDENCE);
  const summary = summarizeSides(candidates, 'BEARISH', 'engine');
  assert.equal(summary.withTrend.id, 's');
  assert.equal(summary.counterTrend.id, 'b');
  assert.equal(summary.htfDirection, 'BEARISH');
  assert.equal(summary.htfSource, 'engine');
});

test('summary: null for a side with no defensible candidate; invalidated and no-trade excluded', () => {
  const summary = summarizeSides(tagCounterTrendCandidates([
    { id: 'b', side: 'BUY', state: 'TESTING', score20: 16 },
    { id: 'x', side: 'SELL', state: 'INVALIDATED', score20: 18 },
    { id: 'y', side: 'SELL', state: 'NO_TRADE', score20: 17 },
  ], 'BEARISH', NO_EVIDENCE), 'BEARISH');
  assert.equal(summary.withTrend, null);
  assert.equal(summary.counterTrend.id, 'b');
});
