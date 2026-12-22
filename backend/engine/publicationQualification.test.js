import test from 'node:test';
import assert from 'node:assert/strict';
import { hasAllowedIndependentTrigger, qualifyGeminiPublication, deterministicRiskLevels } from './publicationQualification.js';

test('breaker block retest is accepted as an independent publication trigger', () => {
  assert.equal(hasAllowedIndependentTrigger({ setupCategory:'BREAKER_BLOCK_RETEST', triggerConfirmed:true }), true);
});
test('unknown or unconfirmed trigger cannot publish', () => {
  assert.equal(hasAllowedIndependentTrigger({ setupCategory:'BREAKER_BLOCK_RETEST', triggerConfirmed:false }), false);
  assert.equal(hasAllowedIndependentTrigger({ setupCategory:'UNKNOWN', triggerConfirmed:true }), false);
});
test('Gemini requires a same-direction qualified deterministic engine signal', () => {
  const base = { ai:{side:'BUY',entry:100,sl:98,tp1:104}, engineSignal:{side:'BUY',status:'CONFIRMED',score20:17,entry:100,sl:98,tp1:104}, engineContext:{marketRegime:{regime:'TRENDING_BULLISH'},continuationContext:{}} };
  assert.equal(qualifyGeminiPublication(base).pass, true);
  assert.equal(qualifyGeminiPublication({...base,engineSignal:{side:'SELL',status:'CONFIRMED',score20:20,entry:100,sl:102,tp1:96}}).pass, false);
  assert.equal(qualifyGeminiPublication({...base,engineSignal:{side:'BUY',status:'CONFIRMED',score20:14,entry:100,sl:98,tp1:104}}).pass, false);
});
test('Gemini cannot bypass risk, range-regime or directional restrictions', () => {
  const base = { ai:{side:'BUY',entry:100,sl:99,tp1:101}, engineSignal:{side:'BUY',status:'CONFIRMED',score20:18,entry:100,sl:98,tp1:104}, engineContext:{marketRegime:{regime:'TRENDING_BULLISH'},continuationContext:{}} };
  assert.equal(qualifyGeminiPublication(base).pass, true); // Gemini's weaker proposed prices are ignored; Engine levels govern risk
  assert.equal(qualifyGeminiPublication({...base,ai:{side:'BUY',entry:100,sl:98,tp1:104},engineContext:{marketRegime:{regime:'RANGING'}}}).pass, false);
  assert.equal(qualifyGeminiPublication({...base,ai:{side:'BUY',entry:100,sl:98,tp1:104},engineContext:{marketRegime:{regime:'TRENDING_BEARISH'},continuationContext:{directionGate:true}}}).pass, false);
});
test('4H bearish bias does not permit a countertrend BUY without reversal qualification', () => {
  const ai = {side:'BUY',entry:100,sl:98,tp1:104};
  const engineSignal = {side:'BUY',status:'CONFIRMED',score20:18,entry:100,sl:98,tp1:104};
  const bearishPullback = {marketRegime:{regime:'TRENDING_BEARISH'},continuationContext:{directionGate:true,counterTrend:true,reversalEvidence:false}};
  assert.equal(qualifyGeminiPublication({ai,engineSignal,engineContext:bearishPullback}).pass, false);
});
test('4H bullish bias does not permit a countertrend SELL without reversal qualification', () => {
  const ai = {side:'SELL',entry:100,sl:102,tp1:96};
  const engineSignal = {side:'SELL',status:'CONFIRMED',score20:18,entry:100,sl:102,tp1:96};
  const bullishPullback = {marketRegime:{regime:'TRENDING_BULLISH'},continuationContext:{directionGate:true,counterTrend:true,reversalEvidence:false}};
  assert.equal(qualifyGeminiPublication({ai,engineSignal,engineContext:bullishPullback}).pass, false);
});


test('Gemini proposed prices cannot replace deterministic Engine risk geometry', () => {
  const engineSignal = { side:'BUY', status:'CONFIRMED', score20:18, entry:100, sl:98, tp1:104, tp2:106 };
  const result = qualifyGeminiPublication({
    ai:{side:'BUY',entry:101,sl:100.5,tp1:102}, engineSignal,
    engineContext:{marketRegime:{regime:'TRENDING_BULLISH'},continuationContext:{}},
  });
  assert.equal(result.pass, true);
  assert.deepEqual(result.levels, {side:'BUY',entry:100,sl:98,tp1:104,tp2:106,rr:2});
});

test('deterministic Engine risk geometry rejects wrong-side or sub-2R levels', () => {
  assert.equal(deterministicRiskLevels({side:'BUY',entry:100,sl:101,tp1:104}), null);
  assert.equal(deterministicRiskLevels({side:'SELL',entry:100,sl:102,tp1:98}), null);
  assert.equal(deterministicRiskLevels({side:'BUY',entry:100,sl:98,tp1:103}), null);
});

test('Gemini cannot publish if the deterministic Engine candidate is not confirmed', () => {
  const result = qualifyGeminiPublication({
    ai:{side:'BUY'}, engineSignal:{side:'BUY',status:'TESTING',score20:20,entry:100,sl:98,tp1:104},
    engineContext:{marketRegime:{regime:'TRENDING_BULLISH'},continuationContext:{}},
  });
  assert.equal(result.pass, false);
});
