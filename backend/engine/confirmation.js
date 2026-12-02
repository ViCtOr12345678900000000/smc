// Mandatory: invalidation + RR + 1 entry model + score >= 11
// Confluence: everything else only adds score, never blocks alone
export function determineStatus({ inZone, rejection, engulfing, displacement, score, invalidationPrice, currentPrice, direction, liquiditySwept, rr, entryModel, breakoutRetest, sweepReversal, srRejection }) {
  if (direction === 'Bullish' && currentPrice < invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed below invalidation ${invalidationPrice}`, missing: [] };
  if (direction === 'Bearish' && currentPrice > invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed above invalidation ${invalidationPrice}`, missing: [] };
  if (!inZone) return { status: 'WAITING', grade: 'C', reason: 'Price has not reached reaction zone', missing: ['Price in zone'] };

  const missing = [];
  const hasConfirmation = !!(rejection || engulfing || srRejection?.rejected || breakoutRetest?.isRetest || sweepReversal?.isReversal);
  if (!hasConfirmation) missing.push('Rejection / Engulfing / Retest / Sweep Reversal');
  if (!entryModel) missing.push('Entry model');
  if (typeof rr === 'number' && rr < 2) missing.push(`RR ${rr.toFixed(2)}R < 2R`);
  if (score.total < 11) missing.push(`Score ${score.total}/16 < 11`);
  // NOTE: displacement and liquiditySwept are NO LONGER mandatory. They are confluence only.
  if (missing.length > 0) return { status: 'TESTING', grade: score.grade || 'B', reason: `In zone, waiting for: ${missing.join(', ')}`, missing };
  return { status: 'CONFIRMED', grade: score.grade || 'A', reason: `All mandatory conditions met • Grade ${score.grade || 'A'} • ${entryModel}`, missing: [] };
}