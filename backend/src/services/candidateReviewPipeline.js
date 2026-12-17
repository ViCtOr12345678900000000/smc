import { authorizeTrade } from './tradeAuthorization.js';

/**
 * Orchestrates the final review chain. Providers are injected deliberately: without a
 * real calibrated cohort and a real Gemini evidence bundle, publication fails closed.
 */
export async function reviewCandidateForPublication({ candidate, market, strategyValidation, evidenceRegister = [], chartImageBase64 = null }, {
  probabilityProvider,
  geminiReviewer,
  notifier,
  authorization = authorizeTrade
} = {}) {
  const blocked = (stage, reason, extra = {}) => ({
    status: 'BLOCKED', authorized: false, published: false,
    stages: { strategy: 'NOT_PASSED', probability: 'NOT_RUN', gemini: 'NOT_RUN', authorization: 'BLOCKED', telegram: 'NOT_RUN', blockedAt: stage },
    reasons: [reason], ...extra
  });

  if (!candidate?.id || !candidate?.strategy || !['BULLISH', 'BEARISH'].includes(candidate?.direction)) {
    return blocked('INPUT', 'INVALID_CANDIDATE');
  }
  if (strategyValidation?.status !== 'VALIDATED_FOR_FURTHER_REVIEW' || strategyValidation?.strategyValidated !== true) {
    return blocked('STRATEGY', 'STRATEGY_SPECIFIC_EVIDENCE_NOT_VALIDATED', { strategyValidation });
  }
  if (market?.dataHealth !== 'HEALTHY' || market?.latestCandleComplete !== true || market?.stale === true) {
    return blocked('MARKET', 'MARKET_DATA_HEALTH_OR_CANDLE_COMPLETENESS_NOT_CONFIRMED');
  }
  if (typeof probabilityProvider !== 'function') return blocked('PROBABILITY', 'CALIBRATED_OUT_OF_SAMPLE_PROBABILITY_PROVIDER_NOT_CONFIGURED');
  const probability = await probabilityProvider({ candidate, market, strategyValidation });
  if (probability?.status !== 'ESTIMATED' || probability?.authorized !== true || probability?.outOfSampleValidated !== true || probability?.calibrated !== true) {
    return blocked('PROBABILITY', 'PROBABILITY_NOT_OUT_OF_SAMPLE_VALIDATED_AND_CALIBRATED', { probability: probability ?? null, stages: { strategy: 'PASSED', probability: 'BLOCKED', gemini: 'NOT_RUN', authorization: 'BLOCKED', telegram: 'NOT_RUN', blockedAt: 'PROBABILITY' } });
  }
  if (typeof geminiReviewer !== 'function') return blocked('GEMINI', 'GEMINI_REVIEWER_NOT_CONFIGURED', { probability, stages: { strategy: 'PASSED', probability: 'PASSED', gemini: 'BLOCKED', authorization: 'BLOCKED', telegram: 'NOT_RUN', blockedAt: 'GEMINI' } });
  const gemini = await geminiReviewer({ candidate, market, strategyValidation, probability, evidence: evidenceRegister, chartImageBase64 });
  if (gemini?.ok !== true || gemini?.status !== 'COMPLETED') {
    return blocked('GEMINI', 'GEMINI_REVIEW_NOT_COMPLETED', { probability, gemini: gemini ?? null, stages: { strategy: 'PASSED', probability: 'PASSED', gemini: 'BLOCKED', authorization: 'BLOCKED', telegram: 'NOT_RUN', blockedAt: 'GEMINI' } });
  }
  const auth = authorization({ candidate, market, probability, gemini, confirmations: { strategyValidated: true, evidenceRegisterPresent: evidenceRegister.length > 0 } });
  if (auth?.authorized !== true || auth?.status !== 'AUTHORIZED_FOR_PAPER_PUBLICATION') {
    return blocked('AUTHORIZATION', 'FINAL_AUTHORIZATION_DENIED', { probability, gemini, authorization: auth, stages: { strategy: 'PASSED', probability: 'PASSED', gemini: 'PASSED', authorization: 'BLOCKED', telegram: 'NOT_RUN', blockedAt: 'AUTHORIZATION' } });
  }
  if (!notifier || typeof notifier.notify !== 'function') {
    return blocked('TELEGRAM', 'TELEGRAM_NOTIFIER_NOT_CONFIGURED', { probability, gemini, authorization: auth, stages: { strategy: 'PASSED', probability: 'PASSED', gemini: 'PASSED', authorization: 'PASSED', telegram: 'BLOCKED', blockedAt: 'TELEGRAM' } });
  }
  const result = await notifier.notify({
    type: 'CONFIRMED_SETUP_AUTHORIZED', confirmed: true,
    opportunityId: candidate.id, symbol: market.symbol, timeframe: market.timeframe,
    direction: candidate.direction, strategy: candidate.strategy,
    state: 'AUTHORIZED_FOR_PAPER_PUBLICATION', evidenceStatus: 'SUPPORTED',
    tradeLevels: candidate.tradeLevels, probability, gemini, authorization: auth,
    strategyValidation: { strategyValidated: true },
    entry: candidate.tradeLevels.entry, stopLoss: candidate.tradeLevels.stopLoss,
    takeProfit: candidate.tradeLevels.takeProfit,
    rewardRiskRatio: auth.authorizedTrade?.rewardRiskRatio,
    geminiAssessment: gemini.analysis?.analyst_conclusion,
    confirmationEvidence: strategyValidation.passed ?? [],
    invalidation: (gemini.analysis?.invalidation_conditions ?? []).join('; ')
  }, { dedupeKey: `CONFIRMED_SETUP_AUTHORIZED:${candidate.id}` });
  return { status: result?.delivered ? 'PUBLISHED' : 'AUTHORIZED_NOT_DELIVERED', authorized: true, published: Boolean(result?.delivered), probability, gemini, authorization: auth, telegram: result, stages: { strategy: 'PASSED', probability: 'PASSED', gemini: 'PASSED', authorization: 'PASSED', telegram: result?.delivered ? 'DELIVERED' : 'FAILED_OR_SKIPPED' } };
}
