import test from 'node:test';
import assert from 'node:assert/strict';
import { auditGeminiCandidates, auditGeminiPrimary, reconcileGeminiScoreBreakdown, normalizeGeminiScore, enforceStructuralGate } from './gemini.js';

test('Gemini V2 downgrades a confirmed candidate without direction and evidence', () => {
  const [candidate] = auditGeminiCandidates([{ model: 'FVG_RETRACEMENT', state: 'CONFIRMED', side: null, evidence: [] }]);
  assert.equal(candidate.state, 'TESTING');
  assert.ok(candidate.auditFlags.length > 0);
  assert.ok(candidate.missingConditions.length > 0);
});

test('Gemini V3 downgrades a candidate that lacks the shared score and execution proof', () => {
  const [candidate] = auditGeminiCandidates([{ model: 'LIQUIDITY_SWEEP_REVERSAL', state: 'CONFIRMED', side: 'BUY', evidence: ['Sell-side liquidity swept below 2300', 'Closed bullish engulfing above the swept low'] }]);
  assert.equal(candidate.state, 'TESTING');
  assert.equal(candidate.score20, 0);
  assert.equal(candidate.side, 'BUY');
});

test('Gemini V3 confirms a candidate only when shared scoring, trigger and execution geometry pass', () => {
  const keys = ['htfAlignment','regimeSuitability','structure','liquiditySweep','zoneQuality','displacement','entryConfirmation','riskReward'];
  const scoreBreakdown = { htfAlignment:3, regimeSuitability:2, structure:2, liquiditySweep:2, zoneQuality:2, fvgConfluence:0, displacement:2, entryConfirmation:2, targetSpace:0, riskReward:2 };
  const scoreEvidence = Object.fromEntries(keys.map(key => [key, [`Observed ${key} evidence`]]));
  const [candidate] = auditGeminiCandidates([{ model:'TREND_PULLBACK_CONTINUATION', state:'CONFIRMED', side:'BUY', evidence:['4H bullish structure','30M bullish rejection at Engine demand zone'], scoreBreakdown, scoreEvidence, triggerConfirmed:true, invalidation:'A 30M close below 2300 invalidates the pullback', entry:2310, sl:2300, tp1:2330 }]);
  assert.equal(candidate.state, 'CONFIRMED');
  assert.equal(candidate.score20, 17);
  assert.equal(candidate.calculatedRR, 2);
  assert.equal(candidate.grade, 'A');
});

test('Gemini V2 downgrades a primary confirmation with insufficient distinct evidence', () => {
  const result = auditGeminiPrimary({ validatedStatus: 'CONFIRMED', independentEvidence: ['same candle'], smcEvidence: [], priceActionEvidence: [], missingConditions: [] });
  assert.equal(result.validatedStatus, 'TESTING');
  assert.equal(result.alertType, 'NO ALERT');
  assert.equal(result.geminiIntelligenceVersion, 'V4');
});

test('Gemini V2 keeps primary confirmation when at least two evidence points exist', () => {
  const result = auditGeminiPrimary({ validatedStatus: 'CONFIRMED', independentEvidence: ['4H swing high closed above', '30M retest held'], smcEvidence: [], priceActionEvidence: [], missingConditions: [] });
  assert.equal(result.validatedStatus, 'CONFIRMED');
});


test('structural score reduction reconciles Gemini breakdown without adding points', () => {
  const breakdown = {htfAlignment:3,regimeSuitability:2,structure:2,liquiditySweep:2,zoneQuality:2,fvgConfluence:2,displacement:2,entryConfirmation:2,targetSpace:1,riskReward:2};
  const reconciled = reconcileGeminiScoreBreakdown(breakdown,14);
  assert.equal(Object.values(reconciled).reduce((a,b)=>a+b,0),14);
  assert.deepEqual(Object.keys(reconciled),Object.keys(breakdown));
  assert.ok(Object.values(reconciled).every(v=>v>=0));
  assert.ok(reconciled.htfAlignment<=3 && reconciled.targetSpace<=1 && reconciled.regimeSuitability<=2);
});
test('Gemini score reconciliation does not inflate an already lower breakdown', () => {
  const reconciled = reconcileGeminiScoreBreakdown({htfAlignment:1,regimeSuitability:1,structure:1,liquiditySweep:0,zoneQuality:0,fvgConfluence:0,displacement:0,entryConfirmation:0,targetSpace:0,riskReward:0},8);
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
  const original = {htfAlignment:3,regimeSuitability:2,structure:2,liquiditySweep:2,zoneQuality:2,fvgConfluence:2,displacement:2,entryConfirmation:2,targetSpace:1,riskReward:2};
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

test('reconciled Gemini breakdown never exceeds the shared institutional maximum for any category', async () => {
  const { normalizeInstitutionalScoreBreakdown, INSTITUTIONAL_SCORE_MAXIMA } = await import('../engine/scoring.js');
  const oversized = Object.fromEntries(Object.keys(INSTITUTIONAL_SCORE_MAXIMA).map(k => [k, 99]));
  const { breakdown } = normalizeInstitutionalScoreBreakdown(oversized);
  for (const [key, max] of Object.entries(INSTITUTIONAL_SCORE_MAXIMA)) {
    assert.ok(breakdown[key] <= max, `${key} ${breakdown[key]} exceeds ${max}`);
    assert.ok(breakdown[key] >= 0, `${key} is negative`);
  }
});
