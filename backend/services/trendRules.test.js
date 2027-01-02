import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTrendDirectionRules } from './gemini.js';

const ZONE = [{ low: 99, high: 101 }];
const EMPTY = { '4H': [], '1D': [], '1W': [], '30M': [] };
// Pullback candles for a demand zone (99-101) and a mirrored set for a supply zone.
const BULL = { ...EMPTY, '30M': [
  { open: 100, high: 104, low: 99.5, close: 103 }, { open: 103, high: 108.5, low: 102.5, close: 108 },
  { open: 108, high: 116, low: 107.5, close: 115 }, { open: 115, high: 121, low: 114, close: 120 },
  { open: 112, high: 112.5, low: 100, close: 100.5 }, { open: 100.5, high: 103.5, low: 100.2, close: 103 },
] };
const BEAR = { ...EMPTY, '30M': [
  { open: 100, high: 100.5, low: 96, close: 97 }, { open: 97, high: 97.5, low: 91.5, close: 92 },
  { open: 92, high: 92.5, low: 84, close: 85 }, { open: 85, high: 86, low: 79, close: 80 },
  { open: 88, high: 100, low: 87.5, close: 99.5 }, { open: 99.5, high: 99.8, low: 96.5, close: 97 },
] };
const run = (parsed, htfDir, counterTrendEnabled = false, candles = EMPTY) => {
  applyTrendDirectionRules({ parsed, candles, zones: ZONE, counterTrendEnabled, htfDir, htfSource: 'engine', confirmTf: '30M', symbol: 'TEST' });
  return parsed;
};
const plan = (side, extra = {}) => ({
  side, direction: side, entry: 100, sl: side === 'BUY' ? 98 : 102, tp1: side === 'BUY' ? 104 : 96,
  validatedStatus: 'TESTING', score20: 16, setupCandidates: [], ...extra,
});

test('bearish 4H: the long candidate is dropped and the short is kept', () => {
  const p = run({ ...plan('SELL'), setupCandidates: [
    { id: 'long', side: 'BUY', entry: 100, state: 'TESTING' },
    { id: 'short', side: 'SELL', entry: 100, state: 'TESTING' },
  ] }, 'BEARISH', false, BEAR);
  assert.deepEqual(p.setupCandidates.map(c => c.id), ['short']);
  assert.equal(p.trendDroppedCandidates[0].id, 'long');
  assert.match(p.trendDroppedCandidates[0].reason, /off/);
  assert.equal(p.trendMode, 'WITH_4H_TREND');
  assert.equal(p.entry, 100);
});

test('bearish 4H: a long top-level plan is demoted to WATCHING with no levels', () => {
  const p = run(plan('BUY'), 'BEARISH');
  assert.equal(p.validatedStatus, 'WATCHING');
  assert.equal(p.entry, null);
  assert.equal(p.sl, null);
  assert.equal(p.tp1, null);
  assert.match(p.trendBlockReason, /off/);
});

test('bullish 4H: a short top-level plan is demoted', () => {
  const p = run(plan('SELL'), 'BULLISH');
  assert.equal(p.validatedStatus, 'WATCHING');
  assert.equal(p.entry, null);
});

test('bullish 4H: a long inside a saved zone keeps its levels', () => {
  const p = run(plan('BUY', { validatedStatus: 'CONFIRMED' }), 'BULLISH', false, BULL);
  assert.equal(p.validatedStatus, 'CONFIRMED');
  assert.equal(p.entry, 100);
  assert.equal(p.counterTrendApproved, false);
});

test('neutral 4H: a long with a completed pullback is kept, labelled Gemini selected; a short without one is dropped', () => {
  const p = run({ ...plan('BUY'), setupCandidates: [
    { id: 'long', side: 'BUY', entry: 100, state: 'TESTING' },
    { id: 'short', side: 'SELL', entry: 100, state: 'TESTING' },
  ] }, 'NEUTRAL', false, BULL);
  assert.deepEqual(p.setupCandidates.map(c => c.id), ['long']);
  assert.match(p.trendDroppedCandidates[0].reason, /confirmation|pulled back|move away/);
  assert.equal(p.trendMode, 'NEUTRAL_4H_GEMINI_SELECTED');
  assert.equal(p.validatedStatus, 'TESTING');
});

test('with-trend plan outside a saved zone is demoted (retracement is required)', () => {
  const p = run(plan('BUY', { entry: 150, validatedStatus: 'CONFIRMED' }), 'BULLISH');
  assert.equal(p.validatedStatus, 'WATCHING');
  assert.match(p.trendBlockReason, /retracement/);
});

test('counter-trend on, but no 4H CHoCH: the counter candidate is dropped with the CHoCH reason', () => {
  const p = run({ ...plan('BUY'), setupCandidates: [{ id: 'c', side: 'BUY', entry: 100, score20: 18, calculatedRR: 2.5, state: 'CONFIRMED' }] }, 'BEARISH', true);
  assert.equal(p.setupCandidates.length, 0);
  assert.match(p.trendDroppedCandidates[0].reason, /CHoCH/);
});

test('unknown 4H reading: no candidate is kept and the plan is demoted', () => {
  const parsed = { ...plan('BUY', { validatedStatus: 'CONFIRMED' }), setupCandidates: [{ id: 'x', side: 'BUY', entry: 100, state: 'TESTING' }] };
  applyTrendDirectionRules({ parsed, candles: EMPTY, zones: ZONE, counterTrendEnabled: true, htfDir: 'NEUTRAL', htfSource: 'unavailable', confirmTf: '30M', symbol: 'TEST' });
  assert.equal(parsed.setupCandidates.length, 0);
  assert.equal(parsed.validatedStatus, 'WATCHING');
  assert.equal(parsed.trendMode, 'NO_4H_READING');
});

import { syncCounterTrendState } from './counterTrendState.js';

test('a setup that has not completed the pullback sequence is demoted, even inside a zone', () => {
  const parsed = plan('BUY', { validatedStatus: 'CONFIRMED' });
  applyTrendDirectionRules({ parsed, candles: { ...EMPTY, '30M': [] }, zones: ZONE, counterTrendEnabled: false, htfDir: 'BULLISH', htfSource: 'engine', confirmTf: '30M', symbol: 'TEST' });
  assert.equal(parsed.validatedStatus, 'WATCHING');
  assert.match(parsed.trendBlockReason, /confirmation|pulled back|move away/);
});

test('an open counter-trend trade in the journal blocks a new counter-trend setup for that symbol', () => {
  syncCounterTrendState([{ symbol: 'TEST', counterTrend: true, result: 'OPEN' }]);
  const parsed = { ...plan('BUY'), setupCandidates: [{ id: 'c', side: 'BUY', entry: 100, score20: 18, calculatedRR: 2.5, state: 'CONFIRMED' }] };
  applyTrendDirectionRules({ parsed, candles: EMPTY, zones: ZONE, counterTrendEnabled: true, htfDir: 'BEARISH', htfSource: 'engine', confirmTf: '30M', symbol: 'TEST' });
  assert.equal(parsed.setupCandidates.length, 0);
  assert.match(parsed.trendDroppedCandidates[0].reason, /already open/);
  syncCounterTrendState([]);
});
