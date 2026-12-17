const COMMON_GATES = ['completedCandles', 'feedHealthy', 'timeframeSynchronized'];
const DEFINITIONS = {
  LIQUIDITY_SWEEP_REVERSAL: ['confirmedLiquidityPool', 'wickSweepAndCloseBackInside', 'directionalDisplacement', 'executionTrigger', 'opposingLiquidityAndRewardSpace'],
  BOS_RETEST: ['closeBasedBos', 'brokenLevelRetest', 'retestRejection', 'higherTimeframeContext', 'opposingStructureClearance'],
  CHOCH_MSS_REVERSAL: ['confirmedPriorTrend', 'closeBasedStructureShift', 'displacementAfterShift', 'higherTimeframeContext', 'retestOrAcceptance'],
  FVG_RETRACEMENT: ['validUnmitigatedFvg', 'retracementIntoZone', 'directionalReaction', 'structureAndRegimeCompatible', 'opposingLiquidityAndRewardSpace'],
  ORDER_BLOCK_RETEST: ['displacementConfirmedBlock', 'blockNotInvalidated', 'freshnessAndMitigationChecked', 'reactionAtBlock', 'higherTimeframeContext'],
  BREAKER_BLOCK_RETEST: ['originalBlockFailure', 'closeBasedReclaimOrLoss', 'retestOfBreakerZone', 'directionalReaction', 'higherTimeframeContext'],
  TREND_CONTINUATION: ['trendRegimeConfirmed', 'higherTimeframeAlignment', 'pullbackToValidStructure', 'directionalResumptionTrigger', 'opposingLiquidityAndRewardSpace'],
  RANGE_BREAKOUT: ['rangeBoundariesValidated', 'closeOutsideRange', 'volatilityExpansion', 'acceptanceOrRetest', 'falseBreakoutRiskAssessed']
};
const known = (v) => v === true || v === false;

export function strategyDefinitions() {
  return Object.entries(DEFINITIONS).map(([strategy, requirements]) => ({ strategy, requiredEvidence: [...COMMON_GATES, ...requirements] }));
}

/** Evaluates explicit evidence only. Missing evidence remains pending; this is not a trade authorization or probability model. */
export function validateStrategyCandidate(candidate, evidence = {}) {
  if (!candidate || typeof candidate !== 'object' || !DEFINITIONS[candidate.strategy] || !['BULLISH', 'BEARISH'].includes(candidate.direction)) {
    return { status: 'REJECTED', valid: false, strategyValidated: false, reasons: ['INVALID_OR_UNSUPPORTED_CANDIDATE'], methodologyVersion: 'pti-strategy-validation-1.6.0' };
  }
  const required = [...COMMON_GATES, ...DEFINITIONS[candidate.strategy]];
  const passed = required.filter(key => evidence[key] === true);
  const failed = required.filter(key => evidence[key] === false);
  const missing = required.filter(key => !known(evidence[key]));
  const reasons = [];
  if (evidence.directionalConflict === true) reasons.push('DIRECTIONAL_CONTEXT_CONFLICT');
  if (evidence.invalidated === true) reasons.push('SETUP_INVALIDATED');
  if (failed.length) reasons.push(...failed.map(key => `EVIDENCE_FAILED:${key}`));
  if (missing.length) reasons.push(...missing.map(key => `EVIDENCE_MISSING:${key}`));
  if (evidence.directionalConflict === true || evidence.invalidated === true || failed.length) {
    return { status: 'REJECTED', valid: false, strategyValidated: false, strategy: candidate.strategy, direction: candidate.direction, passed, failed, missing, reasons, probability: null, tradeLevels: null, methodologyVersion: 'pti-strategy-validation-1.6.0', authority: 'VALIDATION_ONLY_NOT_TRADE_AUTHORIZATION' };
  }
  if (missing.length) return { status: 'WAITING', valid: false, strategyValidated: false, strategy: candidate.strategy, direction: candidate.direction, passed, failed, missing, reasons, probability: null, tradeLevels: null, methodologyVersion: 'pti-strategy-validation-1.6.0', authority: 'VALIDATION_ONLY_NOT_TRADE_AUTHORIZATION' };
  return { status: 'VALIDATED_FOR_FURTHER_REVIEW', valid: true, strategyValidated: true, strategy: candidate.strategy, direction: candidate.direction, passed, failed: [], missing: [], reasons: ['ALL_STRATEGY_EVIDENCE_REQUIREMENTS_PASSED'], probability: null, tradeLevels: null, methodologyVersion: 'pti-strategy-validation-1.6.0', authority: 'VALIDATION_ONLY_NOT_TRADE_AUTHORIZATION' };
}
