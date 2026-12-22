import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreInstitutionalSetup, gradeFromScore, scoreMarketContext } from './scoring.js';

test('institutional score is weighted to exactly twenty points for a complete aligned setup', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:true, htfKnown:true, regime:{regime:'TRENDING_BEARISH',directionalBias:'BEARISH'}, direction:'Bearish',
    structureAligned:true, structurePresent:true, sweep:true, sweepReversal:true,
    breaker:true, orderBlock:true, fvg:true, displacement:true, entryConfirmed:true, targetSpace:true, rr:2.5,
  });
  assert.equal(result.total,20);
  assert.equal(result.grade,'A+');
  assert.equal(result.isValid,true);
});

test('conflicting higher-timeframe bias and weak evidence cannot reach qualification threshold', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:true, regime:{regime:'RANGING',directionalBias:'BULLISH'}, direction:'Bearish',
    structurePresent:false, sweep:false, breaker:false, orderBlock:false, fvg:false,
    displacement:false, entryConfirmed:true, targetSpace:false, rr:1.2,
  });
  assert.ok(result.total < 15);
  assert.equal(result.isValid,false);
});


test('unknown higher-timeframe alignment receives zero points and grades below 8 remain C', () => {
  const unknown = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:false, regime:{regime:'RANGING'}, direction:'BULLISH',
  });
  assert.equal(unknown.breakdown.htfAlignment, 0);
  assert.equal(gradeFromScore(7), 'C');
});


test('market context is scored independently from executable setup qualification', () => {
  const context = scoreMarketContext({
    regime: { regime: 'TRENDING_BULLISH', directionalBias: 'BULLISH' },
    structureType: 'BOS_UP',
    htfBias: 'BULLISH',
  });
  assert.deepEqual(context, {
    total: 7, maxScore: 7, max: 7,
    breakdown: { marketRegime: 2, marketStructure: 2, higherTimeframeContext: 3 },
  });
  const noTradeContext = scoreMarketContext({
    regime: { regime: 'TRENDING_BULLISH', directionalBias: 'BULLISH' },
    structureType: 'RANGE', htfBias: 'Neutral',
  });
  assert.equal(noTradeContext.total, 2);
  assert.equal(noTradeContext.max, 7);
});


test('market context awards aligned bullish evidence without qualifying a trade', () => {
  const r = scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BOS_UP',htfBias:'BULLISH'});
  assert.equal(r.total,7); assert.equal(r.breakdown.marketRegime,2); assert.equal(r.breakdown.marketStructure,2); assert.equal(r.breakdown.higherTimeframeContext,3);
});
test('market context awards aligned bearish evidence', () => {
  const r = scoreMarketContext({regime:{regime:'TRENDING_BEARISH',directionalBias:'BEARISH'},structureType:'BOS_DOWN',htfBias:'BEARISH'});
  assert.equal(r.total,7);
});
test('neutral market receives no invented directional alignment', () => {
  const r = scoreMarketContext({regime:{regime:'NEUTRAL',directionalBias:'NEUTRAL'},structureType:'RANGE',htfBias:'UNKNOWN'});
  assert.equal(r.total,0); assert.equal(r.breakdown.higherTimeframeContext,0);
});
test('conflicting regime and HTF receive no HTF alignment points', () => {
  const r = scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BOS_UP',htfBias:'BEARISH'});
  assert.equal(r.breakdown.marketRegime,2); assert.equal(r.breakdown.higherTimeframeContext,0);
});
test('unknown HTF does not remove independently earned regime points', () => {
  const r = scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'RANGE',htfBias:'UNKNOWN'});
  assert.equal(r.breakdown.marketRegime,2); assert.equal(r.breakdown.higherTimeframeContext,0);
});
test('market context remains calculable with no executable setup', () => {
  const r = scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BULLISH',htfBias:'BULLISH'});
  const setup = scoreInstitutionalSetup({direction:'Neutral'});
  assert.equal(r.total,6); assert.equal(setup.total,0); assert.equal(setup.isValid,false);
});
test('7/7 market context cannot qualify a 0/20 executable setup', () => {
  const context = scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BOS_UP',htfBias:'BULLISH'});
  const setup = scoreInstitutionalSetup({direction:'Neutral'});
  assert.equal(context.total,7); assert.equal(setup.total,0); assert.equal(setup.isValid,false); assert.equal(setup.total >= 15,false);
});
test('invalidated or mitigated structure receives no structure points', () => {
  assert.equal(scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BOS_UP',htfBias:'BULLISH',structureInvalidated:true}).breakdown.marketStructure,0);
  assert.equal(scoreMarketContext({regime:{regime:'TRENDING_BULLISH',directionalBias:'BULLISH'},structureType:'BOS_UP',htfBias:'BULLISH',structureMitigated:true}).breakdown.marketStructure,0);
});

test('Gemini and Engine share the same weighted 20-point category maxima', async () => {
  const { normalizeInstitutionalScoreBreakdown, INSTITUTIONAL_SCORE_MAXIMA } = await import('./scoring.js');
  assert.deepEqual(INSTITUTIONAL_SCORE_MAXIMA, {
    htfAlignment:3, regimeSuitability:2, structure:2, liquiditySweep:2,
    zoneQuality:2, fvgConfluence:2, displacement:2, entryConfirmation:2,
    targetSpace:1, riskReward:2,
  });
  const result = normalizeInstitutionalScoreBreakdown({
    htfAlignment:9, regimeSuitability:2, structure:2, liquiditySweep:2,
    zoneQuality:2, fvgConfluence:2, displacement:2, entryConfirmation:2,
    targetSpace:9, riskReward:2,
  });
  assert.equal(result.total,20);
  assert.equal(result.breakdown.htfAlignment,3);
  assert.equal(result.breakdown.targetSpace,1);
  assert.equal(result.isValid,true);
});

test('FVG-only zone scores once in fvgConfluence and zero in zoneQuality (no double-count)', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:true, regime:{regime:'RANGING',directionalBias:'NEUTRAL'}, direction:'Bullish',
    structurePresent:false, sweep:false, breaker:false, orderBlock:false, fvg:true,
    displacement:false, entryConfirmed:false, targetSpace:false, rr:0,
  });
  assert.equal(result.breakdown.fvgConfluence, 2);
  assert.equal(result.breakdown.zoneQuality, 0);
});

test('breaker or order block still earns zoneQuality points', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:true, regime:{}, direction:'Bullish',
    structurePresent:false, sweep:false, breaker:true, orderBlock:false, fvg:false,
    displacement:false, entryConfirmed:false, targetSpace:false, rr:0,
  });
  assert.equal(result.breakdown.zoneQuality, 2);
});

test('canonical Gemini score ignores the model headline and sums the shared breakdown', async () => {
  const { canonicalGeminiScore } = await import('./scoring.js');
  const result = canonicalGeminiScore({ score20: 13, scoreBreakdown: { htfAlignment:0, regimeSuitability:0, structure:1, liquiditySweep:0, zoneQuality:0, fvgConfluence:0, displacement:1, entryConfirmation:0, targetSpace:1, riskReward:0 } });
  assert.equal(result.score20, 3);
  assert.equal(result.scoreBreakdown.structure, 1);
});

test('canonical Gemini score rejects legacy-keyed, unknown-keyed, and empty breakdowns', async () => {
  const { canonicalGeminiScore } = await import('./scoring.js');
  assert.deepEqual(canonicalGeminiScore({ score20: 13, scoreBreakdown: { htfContext:2, srLocation:2, structure:1 } }), { score20: null, scoreBreakdown: null });
  assert.deepEqual(canonicalGeminiScore({ score20: 13, scoreBreakdown: { htfAlignment:2, madeUpKey:3 } }), { score20: null, scoreBreakdown: null });
  assert.deepEqual(canonicalGeminiScore({ score20: 13, scoreBreakdown: {} }), { score20: null, scoreBreakdown: null });
  assert.deepEqual(canonicalGeminiScore({ score20: 13 }), { score20: null, scoreBreakdown: null });
});
