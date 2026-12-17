import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCandidateForPublication } from '../src/services/candidateReviewPipeline.js';

const candidate = { id:'test-1', strategy:'FVG_RETRACEMENT', direction:'BULLISH', status:'CANDIDATE_NOT_AUTHORIZED', tradeLevels:{entry:100,stopLoss:98,takeProfit:104} };
const market = { symbol:'XAUUSD', timeframe:'30m', dataHealth:'HEALTHY', latestCandleComplete:true, stale:false, spread:0.1 };
const validated = { status:'VALIDATED_FOR_FURTHER_REVIEW', strategyValidated:true, passed:['validUnmitigatedFvg'] };

test('candidate pipeline fails closed when strategy evidence is incomplete', async () => {
  const result = await reviewCandidateForPublication({candidate,market,strategyValidation:{status:'WAITING'}}, {});
  assert.equal(result.authorized,false);
  assert.equal(result.stages.blockedAt,'STRATEGY');
});

test('candidate pipeline does not estimate probability without a real cohort provider', async () => {
  const result = await reviewCandidateForPublication({candidate,market,strategyValidation:validated}, {});
  assert.equal(result.authorized,false);
  assert.equal(result.stages.blockedAt,'PROBABILITY');
});

test('candidate pipeline never invokes Gemini when probability validation is missing', async () => {
  let geminiCalled = false;
  const result = await reviewCandidateForPublication({candidate,market,strategyValidation:validated}, {
    probabilityProvider: async () => ({status:'RESEARCH_ONLY'}),
    geminiReviewer: async () => { geminiCalled = true; return {ok:true,status:'COMPLETED'}; }
  });
  assert.equal(geminiCalled,false);
  assert.equal(result.stages.blockedAt,'PROBABILITY');
});

test('candidate pipeline never sends Telegram when Gemini is not configured', async () => {
  let notified = false;
  const result = await reviewCandidateForPublication({candidate,market,strategyValidation:validated,evidenceRegister:[{id:'e1'}]}, {
    probabilityProvider: async () => ({status:'ESTIMATED',authorized:true,outOfSampleValidated:true,calibrated:true,probability:0.62,sampleSize:120}),
    notifier: {notify: async () => { notified = true; return {delivered:true}; }}
  });
  assert.equal(notified,false);
  assert.equal(result.stages.blockedAt,'GEMINI');
});

test('candidate pipeline only publishes after every gate and authorized notifier accepts it', async () => {
  let event;
  const result = await reviewCandidateForPublication({candidate,market,strategyValidation:validated,evidenceRegister:[{id:'e1'}]}, {
    probabilityProvider: async () => ({status:'ESTIMATED',authorized:true,outOfSampleValidated:true,calibrated:true,probability:0.62,sampleSize:120}),
    geminiReviewer: async () => ({ok:true,status:'COMPLETED',analysis:{status:'ANALYSED',not_a_trade_authorization:true,evidence_integrity:{assessment:'SUPPORTED',unresolved_evidence_refs:[],unsupported_claims:[]},analyst_conclusion:'Context review completed.',invalidation_conditions:[]}}),
    notifier: {notify: async e => { event=e; return {delivered:true}; }}
  });
  assert.equal(result.status,'PUBLISHED');
  assert.equal(event.type,'CONFIRMED_SETUP_AUTHORIZED');
  assert.equal(event.confirmed,true);
});
