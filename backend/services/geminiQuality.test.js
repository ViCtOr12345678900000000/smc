import test from 'node:test';
import assert from 'node:assert/strict';
import { auditGeminiCandidates, auditGeminiPrimary, enforceStructuralGate, geminiCandleLimits } from './gemini.js';

test('Gemini V2 preserves a bearish SELL candidate with explicit evidence', () => {
  const [candidate] = auditGeminiCandidates([{ model: 'SR_REJECTION', state: 'CONFIRMED', side: 'SELL', evidence: ['Price swept buy-side liquidity above resistance', 'Completed bearish rejection candle closed back below resistance'] }]);
  assert.equal(candidate.state, 'CONFIRMED');
  assert.equal(candidate.side, 'SELL');
});

test('Gemini V2 downgrades a confirmed candidate without direction and evidence', () => {
  const [candidate] = auditGeminiCandidates([{ model: 'FVG_RETRACEMENT', state: 'CONFIRMED', side: null, evidence: [] }]);
  assert.equal(candidate.state, 'TESTING');
  assert.ok(candidate.auditFlags.length > 0);
  assert.ok(candidate.missingConditions.length > 0);
});

test('Gemini V2 preserves a confirmed candidate with directional, specific evidence', () => {
  const [candidate] = auditGeminiCandidates([{ model: 'LIQUIDITY_SWEEP_REVERSAL', state: 'CONFIRMED', side: 'BUY', evidence: ['Sell-side liquidity swept below 2300', 'Closed bullish engulfing above the swept low'] }]);
  assert.equal(candidate.state, 'CONFIRMED');
  assert.equal(candidate.side, 'BUY');
});

test('Gemini V2 downgrades a primary confirmation with insufficient distinct evidence', () => {
  const result = auditGeminiPrimary({ validatedStatus: 'CONFIRMED', independentEvidence: ['same candle'], smcEvidence: [], priceActionEvidence: [], missingConditions: [] });
  assert.equal(result.validatedStatus, 'TESTING');
  assert.equal(result.alertType, 'NO ALERT');
  assert.equal(result.geminiIntelligenceVersion, 'V2');
});

test('Gemini V2 keeps primary confirmation when at least two evidence points exist', () => {
  const result = auditGeminiPrimary({ validatedStatus: 'CONFIRMED', independentEvidence: ['4H swing high closed above', '30M retest held'], smcEvidence: [], priceActionEvidence: [], missingConditions: [] });
  assert.equal(result.validatedStatus, 'CONFIRMED');
});

test('Gemini exposes its own HTF market-location decision and explicit missing-location reason', () => {
  const result = enforceStructuralGate({ side:'BUY', score20:12, validatedStatus:'TESTING', entry:null, sl:null, tp1:null }, { livePrice:150, symbol:'USDJPY', htfCandles:[], setupTf:'4H' });
  assert.equal(result.marketLocationAnalysis.source, 'GEMINI_INDEPENDENT_CANDLE_ANALYSIS');
  assert.equal(result.marketLocationAnalysis.status, 'NO_VALID_LOCATION');
  assert.equal(result.marketLocationAnalysis.gateAllowed, false);
  assert.match(result.marketLocationAnalysis.reason, /No valid BUY-aligned higher-timeframe location interaction/);
});


test('scanner Gemini uses a smaller multi-timeframe candle window while analysis retains full history', () => {
  const scanner = geminiCandleLimits('scanner');
  const analysis = geminiCandleLimits('signals');
  assert.deepEqual(scanner, { '30m': 90, '15m': 0, '1H': 100, '2H': 0, '4H': 100, '1D': 60, '1W': 40 });
  assert.equal(scanner['4H'] >= 80, true, 'retain enough 4H history for swing-origin zone analysis');
  assert.equal(analysis['30m'], 120);
  assert.equal(analysis['4H'], 120);
  assert.equal(analysis['1D'], 80);
});
