// backend/engine/reactionZone.js
// INTEGRATED v2: distance ≠ expired. Price inside ≠ TESTING setup.
// Status here is ZONE status only: INSIDE / APPROACHING / FAR — never TESTING / EXPIRED / INVALIDATED.
// CONFIRMED-only rule lives in gemini.js / analysis.js, not here. Zones stay on TESTING ideas.

export function runReactionZoneEngine({ price, zones = [], atr = 0 } = {}) {
  if (!zones.length) return { zones: [], activeZone: null, summary: 'No zones', geminiHint: 'No reaction zones' };
  if (!Number.isFinite(Number(price))) return { zones: [], activeZone: null, summary: 'No live price', geminiHint: 'No live price for reaction zones' };

  // INTEGRATED FIX: was zones.slice(0, 6) BEFORE sorting — kept 6 arbitrary zones, could drop the nearest.
  // Now: clean + score ALL zones, then take nearest 6.
  const cleaned = zones
    .map(z => {
      const rawLow = z.low ?? z.price;
      const rawHigh = z.high ?? z.price;
      if (!Number.isFinite(Number(rawLow)) || !Number.isFinite(Number(rawHigh))) return null;
      const low = Math.min(Number(rawLow), Number(rawHigh));
      const high = Math.max(Number(rawLow), Number(rawHigh));
      if (high <= low) return null;
      return { ...z, low, high };
    })
    .filter(Boolean);
  if (!cleaned.length) return { zones: [], activeZone: null, summary: 'No valid zones', geminiHint: 'No valid reaction zones' };

  const enriched = cleaned.map(z => {
    const mid = z.midpoint ?? (z.low + z.high) / 2;
    const dist = Math.abs(Number(price) - mid);
    const distAtr = atr > 0 ? dist / atr : 999;
    // INTEGRATED FIX: was price inside = 'TESTING' (conflated with Gemini TESTING idea).
    // Now: INSIDE. Far = FAR, not EXPIRED — a far zone is still valid structure.
    let status = 'FAR';
    if (Number(price) >= z.low && Number(price) <= z.high) status = 'INSIDE';
    else if (distAtr <= 2) status = 'APPROACHING';
    return {
      ...z,
      low: z.low,
      high: z.high,
      midpoint: mid,
      distanceToPrice: +dist.toFixed(2),
      distanceATR: +distAtr.toFixed(2),
      status,
      lifecycle: status,
      // Keep touches/strength if caller passed them — gemini.js enriches these, don't wipe them.
      touches: Number(z.touches ?? z.reactions ?? 0) || 0,
      strength: z.strength || null,
    };
  });

  // INTEGRATED FIX: was enriched.sort() mutating the array in place. Now copy before sorting.
  const byDistance = [...enriched].sort((a, b) => a.distanceToPrice - b.distanceToPrice);
  const top = byDistance.slice(0, 6);
  // Active = inside first, else nearest approaching, else nearest overall (for context, not a trade).
  const activeZone = top.find(z => z.status === 'INSIDE') || top.find(z => z.status === 'APPROACHING') || top[0] || null;

  return {
    zones: top,
    activeZone,
    summary: activeZone
      ? `Price ${activeZone.status} ${activeZone.name || activeZone.type || 'zone'} ${activeZone.low}-${activeZone.high}`
      : 'Price nowhere near zone',
    // INTEGRATED FIX: was geminiHint with TESTING/EXPIRED words — Gemini took those as trade status.
    // Now explicit: this is ZONE status, not trade status.
    geminiHint: activeZone
      ? `ReactionZone: price ${activeZone.status} ${activeZone.name || ''} DistATR=${activeZone.distanceATR} — zone status only, NOT trade status`
      : 'ReactionZone: price nowhere near any zone',
  };
}
