import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeTrade } from '../src/services/tradeAuthorization.js';
const good = () => ({
  candidate: { id:'XAU:TEST:1', strategy:'LIQUIDITY_SWEEP_REVERSAL', direction:'BULLISH', status:'CANDIDATE_NOT_AUTHORIZED', unmetOrUnverifiedRequirements:[], tradeLevels:{entry:2000,stopLoss:1990,takeProfit:2020} },
  market: { dataHealth:'HEALTHY', latestCandleComplete:true, stale:false, spread:0.2 },
  probability: { status:'ESTIMATED', authorized:true, probability:0.68, sampleSize:250, outOfSampleValidated:true, calibrated:true },
  gemini: { ok:true, status:'COMPLETED', analysis:{status:'ANALYSED',not_a_trade_authorization:true,evidence_integrity:{assessment:'SUPPORTED',unresolved_evidence_refs:[],unsupported_claims:[]}} },
  confirmations: { strategySpecific:true, invalidationClear:true }
});
test('authorizes only when all gates pass, and remains paper-only', () => {
  const result=authorizeTrade(good());
  assert.equal(result.status,'AUTHORIZED_FOR_PAPER_PUBLICATION');
  assert.equal(result.authorized,true);
  assert.equal(result.brokerExecution,false);
  assert.equal(result.authorizedTrade.rewardRiskRatio,2);
});
test('waits when probability evidence is not authorized', () => {
  const input=good(); input.probability.authorized=false;
  const result=authorizeTrade(input);
  assert.equal(result.status,'WAITING');
  assert.equal(result.authorized,false);
});
test('rejects invalid directional levels', () => {
  const input=good(); input.candidate.tradeLevels={entry:2000,stopLoss:2010,takeProfit:2020};
  assert.equal(authorizeTrade(input).status,'REJECTED');
});
test('rejects inadequate reward/risk', () => {
  const input=good(); input.candidate.tradeLevels={entry:2000,stopLoss:1990,takeProfit:2008};
  assert.ok(authorizeTrade(input).reasons.includes('REWARD_RISK_BELOW_MINIMUM'));
});
test('waits on Gemini conflict and incomplete candle', () => {
  const input=good(); input.gemini.analysis.status='CONFLICT'; input.market.latestCandleComplete=false;
  const result=authorizeTrade(input);
  assert.equal(result.status,'WAITING');
  assert.ok(result.reasons.includes('GEMINI_IDENTIFIED_UNRESOLVED_CONFLICT'));
});
test('rejects spread that consumes too much initial risk', () => {
  const input=good(); input.market.spread=2;
  assert.ok(authorizeTrade(input).reasons.includes('SPREAD_TOO_LARGE_RELATIVE_TO_RISK'));
});

test('waits when Gemini evidence references are missing or unsupported', () => {
  const input=good();
  input.gemini.analysis.evidence_integrity={assessment:'PARTIAL',unresolved_evidence_refs:['EVIDENCE_X'],unsupported_claims:['Unsupported claim']};
  const result=authorizeTrade(input);
  assert.equal(result.status,'WAITING');
  assert.equal(result.authorized,false);
  assert.ok(result.reasons.includes('GEMINI_EVIDENCE_AUDIT_NOT_CLEAN'));
});
test('does not authorize Gemini output that omits the evidence audit', () => {
  const input=good(); delete input.gemini.analysis.evidence_integrity;
  const result=authorizeTrade(input);
  assert.equal(result.status,'WAITING');
  assert.ok(result.reasons.includes('GEMINI_EVIDENCE_AUDIT_NOT_CLEAN'));
});
