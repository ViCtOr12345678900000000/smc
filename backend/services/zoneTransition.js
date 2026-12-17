export function zoneIdentity(zone) {
  return `${zone?.id || zone?.zoneId || zone?.side || 'zone'}:${zone?.low}:${zone?.high}`;
}

export function insideZone(price, zone) {
  const p = Number(price), low = Number(zone?.low), high = Number(zone?.high);
  return [p, low, high].every(Number.isFinite) && p >= low && p <= high;
}

export function zoneDistancePct(price, zone) {
  const p = Number(price), low = Number(zone?.low), high = Number(zone?.high);
  if (![p, low, high].every(Number.isFinite) || p <= 0) return Infinity;
  if (p >= low && p <= high) return 0;
  return (p < low ? low - p : p - high) / p * 100;
}

// Approach arms lightweight monitoring; only a transition into the zone is an entry.
export function classifyZoneTransition(price, zone, prior = null, approachPct = 0.35) {
  const inside = insideZone(price, zone);
  const id = zoneIdentity(zone);
  const approaching = !inside && zoneDistancePct(price, zone) <= approachPct;
  return { inside, approaching, entered: inside && (prior?.zone !== id || !prior?.inside), zone: id };
}
