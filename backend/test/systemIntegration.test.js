import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemReadiness, evaluateIntegratedCandidate } from '../src/services/systemIntegration.js';

const healthySync = { synchronized: true, publicationAllowed: true };
const validCandidate = { id: 'c1', strategy: 'TREND_CONTINUATION', direction: 'BULLISH', status: 'CANDIDATE_NOT_AUTHORIZED', tradeLevels: { entry: 100, stopLoss: 98, takeProfit: 104 } };
const allEvidence = Object.fromEntries(['trendRegimeConfirmed','higherTimeframeAlignment','pullbackToValidStructure','directionalResumptionTrigger','opposingLiquidityAndRewardSpace'].map(k => [k, true]));

test('integrated candidate remains WAITING when MTF synchronization is unhealthy', () => {
  const result = evaluateIntegratedCandidate({ candidate: validCandidate, strategyEvidence: allEvidence, synchronization: { synchronized: false }, market: { dataHealth: 'HEALTHY', latestCandleComplete: true } });
  assert.equal(result.publishable, false);
  assert.equal(result.status, 'REJECTED');
  assert.ok(result.reasons.includes('MULTI_TIMEFRAME_SYNCHRONIZATION_NOT_HEALTHY'));
});

test('integrated candidate cannot skip strategy evidence gates', () => {
  const result = evaluateIntegratedCandidate({ candidate: validCandidate, synchronization: healthySync, market: { dataHealth: 'HEALTHY', latestCandleComplete: true }, strategyEvidence: {} });
  assert.equal(result.publishable, false);
  assert.equal(result.status, 'WAITING');
  assert.equal(result.authorization, null);
});

test('strategy validation alone does not authorize a paper publication', () => {
  const result = evaluateIntegratedCandidate({ candidate: validCandidate, synchronization: healthySync, market: { dataHealth: 'HEALTHY', latestCandleComplete: true, spread: 0.01, stale: false }, strategyEvidence: allEvidence, probability: { status: 'NOT_ESTIMABLE' }, gemini: { ok: false } });
  assert.equal(result.status, 'WAITING');
  assert.equal(result.publishable, false);
  assert.ok(result.authorization.pending.includes('VALIDATED_FORWARD_PROBABILITY_UNAVAILABLE'));
});

test('readiness does not confuse configured credentials with production readiness', () => {
  const result = buildSystemReadiness({ env: { GEMINI_API_KEY: 'x', TWELVEDATA_API_KEY: 'y', DATABASE_URL: 'z' }, providerRegistry: {}, scanner: { status: () => ({ running: false, instruments: ['XAUUSD'], timeframes: ['15m'] }) }, streamManager: { status: () => ({ started: false }) } });
  assert.equal(result.deploymentReady, false);
  assert.equal(result.status, 'NOT_PRODUCTION_READY');
  assert.ok(result.warnings.some(x => x.id === 'persistent_database'));
  assert.equal(result.brokerExecution, false);
});
