const finite = Number.isFinite;
const DIRECTIONS = new Set(['BULLISH', 'BEARISH']);

function validateLevels(direction, levels) {
  if (!levels || !['entry', 'stopLoss', 'takeProfit'].every((k) => finite(levels[k]))) {
    return { ok: false, reason: 'TRADE_LEVELS_MISSING_OR_NON_NUMERIC' };
  }
  const { entry, stopLoss, takeProfit } = levels;
  if (direction === 'BULLISH' && !(stopLoss < entry && takeProfit > entry)) return { ok: false, reason: 'BULLISH_LEVEL_ORDER_INVALID' };
  if (direction === 'BEARISH' && !(takeProfit < entry && stopLoss > entry)) return { ok: false, reason: 'BEARISH_LEVEL_ORDER_INVALID' };
  const risk = Math.abs(entry - stopLoss);
  const reward = Math.abs(takeProfit - entry);
  if (!(risk > 0 && reward > 0)) return { ok: false, reason: 'NON_POSITIVE_RISK_OR_REWARD' };
  return { ok: true, risk, reward, rewardRiskRatio: reward / risk };
}

/** Strict authorization gate. It validates supplied evidence and never invents trade levels or probabilities. */
export function authorizeTrade(input, options = {}) {
  const minRewardRisk = options.minRewardRisk ?? 1.5;
  const minProbability = options.minProbability ?? 0.55;
  const maxSpreadRiskFraction = options.maxSpreadRiskFraction ?? 0.1;
  const hardFailures = [];
  const pending = [];
  if (!input || typeof input !== 'object') return { status: 'REJECTED', authorized: false, reasons: ['INVALID_INPUT'] };
  const { candidate, market, probability, gemini, confirmations = {} } = input;
  if (!candidate?.id || !candidate?.strategy || !DIRECTIONS.has(candidate?.direction)) hardFailures.push('INVALID_OPPORTUNITY_CANDIDATE');
  if (candidate?.status && candidate.status !== 'CANDIDATE_NOT_AUTHORIZED') hardFailures.push('CANDIDATE_STATUS_NOT_ELIGIBLE');
  if (Array.isArray(candidate?.unmetOrUnverifiedRequirements) && candidate.unmetOrUnverifiedRequirements.length) pending.push('STRATEGY_REQUIREMENTS_UNMET_OR_UNVERIFIED');

  const levelCheck = validateLevels(candidate?.direction, candidate?.tradeLevels);
  if (!levelCheck.ok) hardFailures.push(levelCheck.reason);
  else if (levelCheck.rewardRiskRatio < minRewardRisk) hardFailures.push('REWARD_RISK_BELOW_MINIMUM');

  if (market?.dataHealth !== 'HEALTHY') pending.push('MARKET_DATA_NOT_CONFIRMED_HEALTHY');
  if (market?.latestCandleComplete !== true) pending.push('LATEST_CANDLE_NOT_CONFIRMED_COMPLETE');
  if (market?.stale === true) pending.push('MARKET_DATA_STALE');
  if (!finite(market?.spread) || market.spread < 0) pending.push('SPREAD_UNAVAILABLE');
  if (levelCheck.ok && finite(market?.spread) && market.spread / levelCheck.risk > maxSpreadRiskFraction) hardFailures.push('SPREAD_TOO_LARGE_RELATIVE_TO_RISK');

  if (probability?.status !== 'ESTIMATED' || probability?.authorized !== true || !finite(probability?.probability)) pending.push('VALIDATED_FORWARD_PROBABILITY_UNAVAILABLE');
  else if (probability.probability < minProbability || probability.probability > 1) hardFailures.push('PROBABILITY_BELOW_THRESHOLD_OR_INVALID');
  if (probability?.outOfSampleValidated !== true || probability?.calibrated !== true) pending.push('PROBABILITY_VALIDATION_OR_CALIBRATION_MISSING');

  if (gemini?.ok !== true || gemini?.status !== 'COMPLETED' || !gemini?.analysis) pending.push('GEMINI_ANALYSIS_UNAVAILABLE');
  else {
    if (gemini.analysis.status === 'CONFLICT') pending.push('GEMINI_IDENTIFIED_UNRESOLVED_CONFLICT');
    if (gemini.analysis.evidence_integrity?.assessment !== 'SUPPORTED' || (gemini.analysis.evidence_integrity?.unresolved_evidence_refs?.length ?? 0) > 0 || (gemini.analysis.evidence_integrity?.unsupported_claims?.length ?? 0) > 0) pending.push('GEMINI_EVIDENCE_AUDIT_NOT_CLEAN');
    if (gemini.analysis.status !== 'ANALYSED' && gemini.analysis.status !== 'CONFLICT' && gemini.analysis.status !== 'INSUFFICIENT_EVIDENCE') pending.push('GEMINI_STATUS_UNRECOGNIZED');
    if (gemini.analysis.status === 'INSUFFICIENT_EVIDENCE') pending.push('GEMINI_EVIDENCE_INSUFFICIENT');
    if (gemini.analysis.not_a_trade_authorization !== true) hardFailures.push('GEMINI_AUTHORITY_BOUNDARY_INVALID');
  }

  for (const [name, passed] of Object.entries(confirmations)) if (passed !== true) pending.push(`CONFIRMATION_NOT_PASSED:${name}`);
  if (hardFailures.length) return { status: 'REJECTED', authorized: false, reasons: [...new Set(hardFailures)], pending, metrics: levelCheck.ok ? { risk: levelCheck.risk, reward: levelCheck.reward, rewardRiskRatio: levelCheck.rewardRiskRatio } : null, publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION' };
  if (pending.length) return { status: 'WAITING', authorized: false, reasons: [...new Set(pending)], pending: [...new Set(pending)], metrics: levelCheck.ok ? { risk: levelCheck.risk, reward: levelCheck.reward, rewardRiskRatio: levelCheck.rewardRiskRatio } : null, publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION' };

  return {
    status: 'AUTHORIZED_FOR_PAPER_PUBLICATION', authorized: true,
    reasons: ['ALL_CONFIGURED_AUTHORIZATION_GATES_PASSED'], pending: [],
    publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION', brokerExecution: false,
    authorizedTrade: {
      candidateId: candidate.id, strategy: candidate.strategy, direction: candidate.direction,
      entry: candidate.tradeLevels.entry, stopLoss: candidate.tradeLevels.stopLoss, takeProfit: candidate.tradeLevels.takeProfit,
      estimatedProbability: probability.probability, probabilitySampleSize: probability.sampleSize ?? null,
      rewardRiskRatio: levelCheck.rewardRiskRatio
    }
  };
}
