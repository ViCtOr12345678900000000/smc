
export function hasAllowedIndependentTrigger(engine) {
  const category = String(engine?.setupCategory || '').toUpperCase();
  return !!engine?.triggerConfirmed && [
    'OB_REACTION', 'FVG_RETRACEMENT', 'LIQUIDITY_SWEEP_REVERSAL', 'BREAKER_BLOCK_RETEST',
  ].includes(category);
}

function normalizeSide(value) {
  const side = String(value || '').toUpperCase();
  return side.includes('BUY') || side.includes('BULL') ? 'BUY'
    : side.includes('SELL') || side.includes('BEAR') ? 'SELL' : null;
}

/**
 * Gemini is the sole trade decision-maker. The Engine's independent signal,
 * score, direction and proposed prices are deliberately NOT inputs to this gate.
 * The Engine may supply structural context/zones to Gemini, but publication
 * validates Gemini's own side and levels only.
 */
export function qualifyGeminiPublication({ ai, minRR = 1.5, minScore = 15 } = {}) {
  const side = normalizeSide(ai?.side || ai?.direction);
  const entry = Number(ai?.entry), sl = Number(ai?.sl);
  const tp1 = Number(ai?.tp1), tp2Value = ai?.tp2 == null ? NaN : Number(ai.tp2);
  const score = Number(ai?.score20 ?? ai?.geminiScore20);
  const levelsPresent = ai?.entry != null && ai?.sl != null && ai?.tp1 != null;
  if (!side || !levelsPresent || ![entry, sl, tp1].every(Number.isFinite)) {
    return { pass: false, side, levels: null, rr: 0, reason: 'GEMINI_LEVELS_MISSING_OR_INVALID' };
  }
  const correctlyOriented = side === 'BUY'
    ? sl < entry && tp1 > entry
    : sl > entry && tp1 < entry;
  if (!correctlyOriented) return { pass: false, side, levels: null, rr: 0, reason: 'GEMINI_RISK_GEOMETRY_INVALID' };
  const risk = Math.abs(entry - sl), reward = Math.abs(tp1 - entry);
  const rr = risk > 0 ? reward / risk : 0;
  if (!(risk > 0 && reward > 0 && rr >= Number(minRR))) {
    return { pass: false, side, levels: null, rr, reason: 'GEMINI_RISK_REWARD_BELOW_MINIMUM' };
  }
  if (!Number.isFinite(score) || score < Number(minScore)) {
    return { pass: false, side, levels: null, rr, reason: 'GEMINI_SCORE_BELOW_MINIMUM' };
  }
  return {
    pass: true, side,
    levels: { side, entry, sl, tp1, tp2: Number.isFinite(tp2Value) ? tp2Value : null, rr: +rr.toFixed(2) },
    rr: +rr.toFixed(2), reason: 'GEMINI_QUALIFIED',
  };
}
