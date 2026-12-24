import test from 'node:test';
import assert from 'node:assert/strict';
import { tagCounterTrendCandidates, summarizeSides, enforceStructuralGate, resolveHtfDirection, qualifyingReversalEvidence } from './gemini.js';

const DISPLACEMENT = { displacement: { isDisplacement: true, confirmed: true }, sweepReversal: { isReversal: false }, liquidity: { isSweep: false } };
const NO_EVIDENCE = { displacement: { isDisplacement: false, confirmed: false }, sweepReversal: { isReversal: false }, liquidity: { isSweep: false } };
const SWEEP_REVERSAL = { displacement: { isDisplacement: false, confirmed: false }, sweepReversal: { isReversal: true }, liquidity: { isSweep: true } };

test('qualifying evidence is displacement, or a sweep followed by a reversal', () => {
  assert.equal(qualifyingReversalEvidence(DISPLACEMENT), true);
  assert.equal(qualifyingReversalEvidence(SWEEP_REVERSAL), true);
  assert.equal(qualifyingReversalEvidence(NO_EVIDENCE), false);
  assert.equal(qualifyingReversalEvidence(null), false);
});

test('gate: counter-trend BUY scoring 16 is WATCHING', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT },
  );
  assert.equal(gate.counterTrend, true);
  assert.equal(gate.counterTrendRestore, false);
  assert.equal(gate.validatedStatus, 'WATCHING');
});

test('gate: counter-trend BUY scoring 17 with qualifying evidence stays WATCHING (counter-trend is watch-only)', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT },
  );
  assert.equal(gate.counterTrendRestore, false);
  assert.notEqual(gate.validatedStatus, 'CONFIRMED');
});

test('gate: counter-trend BUY scoring 17 without qualifying evidence is WATCHING', () => {
  const gate = enforceStructuralGate(
    { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 17, entry: 100, sl: 98, tp1: 104, structuralFailures: [] },
    { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: NO_EVIDENCE },
  );
  assert.equal(gate.counterTrendRestore, false);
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

test('tagging: counter-trend CONFIRMED at 17 without evidence becomes WATCHING', () => {
  const [c] = tagCounterTrendCandidates([{ side: 'BUY', state: 'CONFIRMED', score20: 17, missingConditions: [] }], 'BEARISH', NO_EVIDENCE);
  assert.equal(c.state, 'WATCHING');
  assert.ok(c.missingConditions.some(m => /displacement or sweep-reversal|watch-only/.test(m)));
});

test('tagging: counter-trend CONFIRMED at 17 with evidence becomes WATCHING (counter-trend is watch-only)', () => {
  const [c] = tagCounterTrendCandidates([{ side: 'BUY', state: 'CONFIRMED', score20: 17 }], 'BEARISH', DISPLACEMENT);
  assert.equal(c.counterTrend, true);
  assert.equal(c.state, 'WATCHING');
  assert.ok(c.missingConditions.some(m => /watch-only/.test(m)));
});

test('tagging and gate agree on the same inputs', () => {
  const candidate = { side: 'BUY', state: 'CONFIRMED', score20: 16 };
  const [tagged] = tagCounterTrendCandidates([candidate], 'BEARISH', DISPLACEMENT);
  const gate = enforceStructuralGate({ side: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, structuralFailures: [] }, { livePrice: 100, htfBias: 'BEARISH', candles1H: [], priceAction: DISPLACEMENT });
  assert.equal(tagged.state, 'WATCHING');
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
