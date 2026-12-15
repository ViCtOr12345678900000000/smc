// backend/engine/confirmation.js
// Mandatory: invalidation + RR + 1 entry model + score >= 15/20
// Confluence: everything else only adds score, never blocks alone
export function determineStatus({ inZone, rejection, engulfing, displacement, score, invalidationPrice, currentPrice, direction, liquiditySwept, rr, entryModel, breakoutRetest, sweepReversal, srRejection }) {
  // FIXED: was currentPrice < invalidation. A wick below shouldn't invalidate — only a CLOSE.
  // Caller must pass last CLOSE as currentPrice, not live price.
  const close = currentPrice;
  if (invalidationPrice != null) {
    if (direction === 'Bullish' && close < invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed below invalidation ${invalidationPrice}`, missing: [] };
    if (direction === 'Bearish' && close > invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed above invalidation ${invalidationPrice}`, missing: [] };
  }
  if (!inZone) return { status: 'WAITING', grade: 'C', reason: 'Price has not reached reaction zone', missing: ['Price in zone'] };

  const missing = [];
  const hasConfirmation = !!(rejection || engulfing || srRejection?.rejected || breakoutRetest?.isRetest || sweepReversal?.isReversal);
  if (!hasConfirmation) missing.push('Rejection / Engulfing / Retest / Sweep Reversal');
  if (!entryModel) missing.push('Entry model');
  // RR is mandatory: missing/non-finite geometry must never pass confirmation.
  if (typeof rr !== 'number' || !Number.isFinite(rr)) missing.push('Risk/reward unavailable — executable entry, SL and TP1 are required');
  else if (rr < 2) missing.push(`RR ${rr.toFixed(2)}R < 2R`);
  // FIXED: was /16 < 11. Now /20 < 15 — matches scoring.js + gemini.js minScore20.
  const total = Number(score?.total ?? 0);
  const minimumScore = 15;
  if (total < minimumScore) missing.push(`Score ${total}/20 < ${minimumScore}`);
  // NOTE: displacement and liquiditySwept are NO LONGER mandatory. They are confluence only.
  if (missing.length > 0) return { status: 'TESTING', grade: score?.grade || 'B', reason: `In zone, waiting for: ${missing.join(', ')}`, missing };
  return { status: 'CONFIRMED', grade: score?.grade || 'A', reason: `All mandatory conditions met • Grade ${score?.grade || 'A'} • ${entryModel}`, missing: [] };
}
