// backend/engine/reactionZone.js
export function runReactionZoneEngine({ price, zones = [], atr = 0 } = {}) {
  if (!zones.length) return { zones: [], activeZone: null, summary: 'No zones', geminiHint: 'No reaction zones' };
  const enriched = zones.slice(0, 6).map(z => {
    const low = z.low ?? z.price;
    const high = z.high ?? z.price;
    const mid = z.midpoint ?? (low + high) / 2;
    const dist = Math.abs(price - mid);
    const distAtr = atr > 0 ? dist / atr : 999;
    let status = 'APPROACHING';
    if (price >= low && price <= high) status = 'TESTING';
    else if (distAtr > 5) status = 'EXPIRED';
    return { ...z, low, high, midpoint: mid, distanceToPrice: +dist.toFixed(2), distanceATR: +distAtr.toFixed(2), status, lifecycle: status };
  });
  const activeZone = enriched.find(z => z.status === 'TESTING') || enriched.sort((a, b) => a.distanceToPrice - b.distanceToPrice)[0] || null;
  return {
    zones: enriched,
    activeZone,
    summary: activeZone ? `Price ${activeZone.status} ${activeZone.name || activeZone.type} ${activeZone.low}-${activeZone.high}` : 'Price nowhere near zone',
    geminiHint: `ReactionZone: ${activeZone?.status} ${activeZone?.name || ''} DistATR=${activeZone?.distanceATR}`
  };
}