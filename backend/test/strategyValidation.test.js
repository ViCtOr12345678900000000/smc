import test from 'node:test';
import assert from 'node:assert/strict';
import { strategyDefinitions, validateStrategyCandidate } from '../src/services/strategyValidation.js';

const candidate = (strategy = 'LIQUIDITY_SWEEP_REVERSAL') => ({ id: 'x', strategy, direction: 'BULLISH' });
const fullEvidence = (strategy) => Object.fromEntries(strategyDefinitions().find(x => x.strategy === strategy).requiredEvidence.map(k => [k, true]));

test('exposes eight independent strategy confirmation specifications', () => {
  const defs = strategyDefinitions();
  assert.equal(defs.length, 8);
  assert.ok(defs.every(x => x.requiredEvidence.includes('feedHealthy') && x.requiredEvidence.length >= 8));
});
test('missing evidence remains WAITING and does not create probability or trade levels', () => {
  const result = validateStrategyCandidate(candidate(), {});
  assert.equal(result.status, 'WAITING');
  assert.ok(result.missing.includes('confirmedLiquidityPool'));
  assert.equal(result.probability, null);
  assert.equal(result.tradeLevels, null);
});
test('all explicit evidence passes only strategy validation, not trade authorization', () => {
  const result = validateStrategyCandidate(candidate(), fullEvidence('LIQUIDITY_SWEEP_REVERSAL'));
  assert.equal(result.status, 'VALIDATED_FOR_FURTHER_REVIEW');
  assert.equal(result.authority, 'VALIDATION_ONLY_NOT_TRADE_AUTHORIZATION');
});
test('failed feed integrity rejects even when strategy evidence is otherwise complete', () => {
  const evidence = fullEvidence('BOS_RETEST'); evidence.feedHealthy = false;
  assert.equal(validateStrategyCandidate(candidate('BOS_RETEST'), evidence).status, 'REJECTED');
});
test('conflicting directional context and invalidation reject candidate', () => {
  const evidence = fullEvidence('RANGE_BREAKOUT'); evidence.directionalConflict = true;
  assert.ok(validateStrategyCandidate(candidate('RANGE_BREAKOUT'), evidence).reasons.includes('DIRECTIONAL_CONTEXT_CONFLICT'));
  evidence.directionalConflict = false; evidence.invalidated = true;
  assert.equal(validateStrategyCandidate(candidate('RANGE_BREAKOUT'), evidence).status, 'REJECTED');
});
test('unsupported strategy is rejected', () => {
  assert.equal(validateStrategyCandidate(candidate('MAGIC_SIGNAL'), {}).status, 'REJECTED');
});
