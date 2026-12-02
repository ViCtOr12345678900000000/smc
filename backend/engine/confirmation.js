export function determineStatus({ inZone, rejection, engulfing, displacement, score, invalidationPrice, currentPrice, direction, liquiditySwept }) {
  if (direction === 'Bullish' && currentPrice < invalidationPrice) return { status: 'INVALIDATED', reason: `Price closed below invalidation ${invalidationPrice}`, missing: [] };
  if (direction === 'Bearish' && currentPrice > invalidationPrice) return { status: 'INVALIDATED', reason: `Price closed above invalidation ${invalidationPrice}`, missing: [] };
  if (!inZone) return { status: 'WAITING', reason: 'Price has not reached reaction zone', missing: ['Price in zone'] };
  const missing = [];
  if (!rejection && !engulfing) missing.push('Rejection / Engulfing');
  if (!displacement) missing.push('Displacement');
  if (!liquiditySwept) missing.push('Liquidity Sweep');
  if (score.total < 11) missing.push(`Score ${score.total}/14 < 11`);
  if (missing.length > 0) return { status: 'TESTING', reason: `In zone, waiting for: ${missing.join(', ')}`, missing };
  return { status: 'CONFIRMED', reason: 'All mandatory conditions met', missing: [] };
}