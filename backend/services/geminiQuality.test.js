import test from 'node:test';
import assert from 'node:assert/strict';
import { auditGeminiCandidates, auditGeminiPrimary, reconcileGeminiScoreBreakdown, normalizeGeminiScore, enforceStructuralGate } from './gemini.js';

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


test('structural score reduction reconciles Gemini breakdown without adding points', () => {
  const breakdown = {htfContext:2,srLocation:2,structure:2,liquidity:2,obFvg:2,displacement:2,candleConfirmation:2,ltfConfirmation:2,targetSpace:1,rrQuality:1};
  const reconciled = reconcileGeminiScoreBreakdown(breakdown,14);
  assert.equal(Object.values(reconciled).reduce((a,b)=>a+b,0),14);
  assert.deepEqual(Object.keys(reconciled),Object.keys(breakdown));
  assert.ok(Object.values(reconciled).every(v=>v>=0&&v<=2));
});
test('Gemini score reconciliation does not inflate an already lower breakdown', () => {
  const reconciled = reconcileGeminiScoreBreakdown({htfContext:1,srLocation:1,structure:1,liquidity:0,obFvg:0,displacement:0,candleConfirmation:0,ltfConfirmation:0,targetSpace:0,rrQuality:0},8);
  assert.equal(Object.values(reconciled).reduce((a,b)=>a+b,0),3);
});


test('Gemini score normalization preserves genuine zero and rejects missing or invalid values', () => {
  assert.equal(normalizeGeminiScore(0),0);
  assert.equal(normalizeGeminiScore(null),null);
  assert.equal(normalizeGeminiScore(undefined),null);
  assert.equal(normalizeGeminiScore(''),null);
  assert.equal(normalizeGeminiScore('not-a-score'),null);
  assert.equal(normalizeGeminiScore(21),null);
  assert.equal(normalizeGeminiScore(-1),null);
});


test('actual structural gate cap is reflected in the final Gemini breakdown', () => {
  const original = {htfContext:2,srLocation:2,structure:2,liquidity:2,obFvg:2,displacement:2,candleConfirmation:2,ltfConfirmation:2,targetSpace:1,rrQuality:1};
  const gate = enforceStructuralGate({score20:18,validatedStatus:'CONFIRMED',side:'BUY',entry:100,sl:95,tp1:110,scoreBreakdown:original},{livePrice:100,symbol:'TEST',htfBias:'BULLISH',candles1H:[],priceAction:{}});
  assert.equal(gate.score20,14);
  const finalBreakdown = reconcileGeminiScoreBreakdown(original,gate.score20);
  assert.equal(Object.values(finalBreakdown).reduce((a,b)=>a+b,0),gate.score20);
});

test('Gemini score normalization rejects whitespace and coercible non-number types', () => {
  assert.equal(normalizeGeminiScore('   '), null);
  assert.equal(normalizeGeminiScore(true), null);
  assert.equal(normalizeGeminiScore(false), null);
  assert.equal(normalizeGeminiScore('0'), 0);
});
