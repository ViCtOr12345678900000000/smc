import { normalizeInstitutionalScoreBreakdown } from '../engine/scoring.js';

const VALID_STATES = new Set(['WATCHING', 'TESTING', 'CONFIRMED', 'INVALIDATED', 'NO_TRADE']);
// null, undefined and '' are missing values, never zero. Number(null) === 0 must not leak into prices.
const asNumber = (value) => (value === null || value === undefined || value === '') ? null : (Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * Deterministic lifecycle monitor for Gemini-discovered setups.
 * It never creates a trade or promotes a setup from price proximity alone.
 * A caller must supply a CLOSED candle to confirm trigger/invalidation events.
 */
export function monitorGeminiCandidate(previous = {}, candidate = {}, market = {}) {
  const priorState = String(previous.state || candidate.state || 'WATCHING').toUpperCase();
  let state = VALID_STATES.has(priorState) ? priorState : 'WATCHING';
  const side = String(candidate.side || previous.side || '').toUpperCase();
  const close = asNumber(market.closedCandleClose);
  const current = asNumber(market.currentPrice);
  const candleClosed = market.candleClosed === true && close !== null;
  const invalidationPrice = asNumber(candidate.invalidationPrice ?? previous.invalidationPrice);
  const expiresAt = asNumber(candidate.expiresAt ?? previous.expiresAt);
  const now = asNumber(market.timestamp) ?? Date.now();
  const score = normalizeInstitutionalScoreBreakdown(candidate.scoreBreakdown || previous.scoreBreakdown || {});
  const notes = [];

  if (state === 'INVALIDATED' || state === 'NO_TRADE') {
    return { ...previous, ...candidate, state, monitoring: { ...(previous.monitoring || {}), event: 'TERMINAL_STATE', lastCheckedAt: previous.monitoring?.lastCheckedAt ?? now, notes: ['Terminal states cannot be revived automatically.'] } };
  }

  if (expiresAt !== null && now > expiresAt) {
    state = 'INVALIDATED';
    notes.push('Candidate expired before confirmation.');
  }

  if (candleClosed && invalidationPrice !== null) {
    const broken = side === 'BUY' ? close < invalidationPrice : side === 'SELL' ? close > invalidationPrice : false;
    if (broken) {
      state = 'INVALIDATED';
      notes.push(`Closed candle ${close} crossed the ${side} invalidation price ${invalidationPrice}.`);
    }
  }

  const entryLow = asNumber(candidate.entryZone?.low ?? previous.entryZone?.low);
  const entryHigh = asNumber(candidate.entryZone?.high ?? previous.entryZone?.high);
  const zoneTouched = current !== null && entryLow !== null && entryHigh !== null && current >= Math.min(entryLow, entryHigh) && current <= Math.max(entryLow, entryHigh);
  const triggerConfirmed = candidate.triggerConfirmed === true;

  if (state !== 'INVALIDATED') {
    if (triggerConfirmed && candleClosed && score.total >= 15 && candidate.executionValid === true) {
      state = 'CONFIRMED';
      notes.push('Completed-candle trigger, shared score threshold and execution validation are all satisfied.');
    } else if (zoneTouched || triggerConfirmed || state === 'TESTING') {
      state = 'TESTING';
      if (zoneTouched) notes.push('Price is inside the candidate entry zone; proximity alone is not confirmation.');
      if (!triggerConfirmed || !candleClosed) notes.push('Wait for the setup-specific trigger on a completed confirmation candle.');
      if (score.total < 15) notes.push(`Shared Engine score is ${score.total}/20; 15/20 is required.`);
      if (candidate.executionValid !== true) notes.push('Execution geometry and risk checks are not yet validated.');
    } else {
      state = 'WATCHING';
      notes.push('Setup remains on watch; no completed entry trigger is present.');
    }
  }

  return {
    ...previous,
    ...candidate,
    state,
    monitoring: {
      event: state === 'INVALIDATED' ? 'INVALIDATED' : state === 'CONFIRMED' ? 'CONFIRMED' : zoneTouched ? 'ZONE_TEST' : 'MONITORING',
      zoneTouched,
      lastObservedPrice: current,
      lastClosedCandle: close,
      lastCheckedAt: now,
      notes,
    },
  };
}

/** Selects the strongest already-confirmed candidate without promoting others. */
export function rankGeminiCandidates(candidates = []) {
  return [...candidates]
    .filter((candidate) => String(candidate.state || '').toUpperCase() === 'CONFIRMED'
      && Number(candidate.score20) >= 15
      && Number(candidate.calculatedRR) >= 1.5
      && candidate.triggerConfirmed === true)
    .sort((a, b) => Number(b.score20) - Number(a.score20)
      || Number(b.calculatedRR) - Number(a.calculatedRR));
}
