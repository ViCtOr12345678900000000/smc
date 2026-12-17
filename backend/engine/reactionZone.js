// backend/engine/reactionZone.js
// Reaction-zone state is deliberately separate from trade-signal state.
// INSIDE / APPROACHING / FAR describe price location only; they never mean BUY/SELL/CONFIRMED.

const finite = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function zoneDirection(zone = {}) {
  const raw = String(zone.direction || zone.bias || zone.type || zone.name || '').toLowerCase();
  if (/bull|demand|support|buy|long/.test(raw)) return 'Bullish';
  if (/bear|supply|resistance|sell|short/.test(raw)) return 'Bearish';
  return 'Neutral';
}

function zoneDistance(price, low, high) {
  if (price < low) return low - price;
  if (price > high) return price - high;
  return 0;
}

function qualityScore(zone, distanceATR) {
  const touches = Math.max(0, Number(zone.touches ?? zone.reactions ?? 0) || 0);
  const strength = String(zone.strength || zone.quality || '').toLowerCase();
  const strengthPoints = strength.includes('strong') || strength.includes('high') ? 3 : strength.includes('medium') || strength.includes('moderate') ? 2 : 1;
  const freshness = String(zone.freshness || '').toLowerCase();
  const freshnessPoints = /fresh|unmitigated|untested/.test(freshness) ? 3 : /mitigated|tested|old/.test(freshness) ? 0 : 1;
  const proximityPoints = distanceATR <= 0 ? 3 : distanceATR <= 1 ? 2 : distanceATR <= 2 ? 1 : 0;
  return clamp(Math.round(Math.min(touches, 3) + strengthPoints + freshnessPoints + proximityPoints), 0, 12);
}

export function runReactionZoneEngine({ price, zones = [], atr = 0 } = {}) {
  if (!Array.isArray(zones) || !zones.length) return { zones: [], activeZone: null, summary: 'No zones', geminiHint: 'No reaction zones' };
  if (!finite(price)) return { zones: [], activeZone: null, summary: 'No live price', geminiHint: 'No live price for reaction zones' };

  const currentPrice = Number(price);
  const validATR = finite(atr) && Number(atr) > 0 ? Number(atr) : 0;
  const cleaned = zones.map((zone, index) => {
    if (!zone || typeof zone !== 'object') return null;
    const rawLow = zone.low ?? zone.price ?? zone.midpoint ?? zone.mid;
    const rawHigh = zone.high ?? zone.price ?? zone.midpoint ?? zone.mid;
    if (!finite(rawLow) || !finite(rawHigh)) return null;
    const low = Math.min(Number(rawLow), Number(rawHigh));
    const high = Math.max(Number(rawLow), Number(rawHigh));
    if (high <= low) return null;
    return { ...zone, low, high, id: zone.id ?? `${zone.type || zone.name || 'ZONE'}-${low}-${high}-${index}` };
  }).filter(Boolean);

  if (!cleaned.length) return { zones: [], activeZone: null, summary: 'No valid zones', geminiHint: 'No valid reaction zones' };

  const enriched = cleaned.map(zone => {
    const midpoint = finite(zone.midpoint ?? zone.mid) ? Number(zone.midpoint ?? zone.mid) : (zone.low + zone.high) / 2;
    const distance = zoneDistance(currentPrice, zone.low, zone.high);
    const distanceATR = validATR ? distance / validATR : null;
    const direction = zoneDirection(zone);
    // A zone that price has already crossed is not 'approaching'. This is a
    // live-price location state only; completed-candle logic separately confirms breaks.
    const crossed = direction === 'Bullish' ? currentPrice < zone.low : direction === 'Bearish' ? currentPrice > zone.high : false;
    const status = distance === 0 ? 'INSIDE' : crossed
      ? (direction === 'Bullish' ? 'BELOW_ZONE_UNCONFIRMED' : 'ABOVE_ZONE_UNCONFIRMED')
      : (validATR && distanceATR <= 2 ? 'APPROACHING' : 'FAR');
    const touches = Math.max(0, Number(zone.touches ?? zone.reactions ?? 0) || 0);
    return {
      ...zone,
      midpoint,
      direction,
      distanceToPrice: +distance.toFixed(6),
      distanceATR: distanceATR == null ? null : +distanceATR.toFixed(2),
      status,
      zoneStatus: status,
      lifecycle: status,
      touches,
      strength: zone.strength || null,
      qualityScore: qualityScore(zone, distanceATR ?? 999),
      // Keep this explicit so consumers never interpret zone proximity as a trade signal.
      isTradeSignal: false,
    };
  });

  const byDistance = [...enriched].sort((a, b) =>
    a.distanceToPrice - b.distanceToPrice || b.qualityScore - a.qualityScore
  );
  const top = byDistance.slice(0, 6);
  const activeZone = top.find(z => z.status === 'INSIDE')
    || top.find(z => z.status === 'APPROACHING')
    || top[0]
    || null;

  return {
    zones: top,
    activeZone,
    summary: activeZone
      ? `Price ${activeZone.status} ${activeZone.name || activeZone.type || 'zone'} ${activeZone.low}-${activeZone.high}`
      : 'Price nowhere near zone',
    geminiHint: activeZone
      ? `ReactionZone: price ${activeZone.status} ${activeZone.name || activeZone.type || ''}; edgeDistanceATR=${activeZone.distanceATR ?? 'unavailable'}; quality=${activeZone.qualityScore}/12. ZONE LOCATION ONLY — NOT a trade signal or confirmation.`
      : 'ReactionZone: price nowhere near any zone; zone status only, NOT trade status',
  };
}
