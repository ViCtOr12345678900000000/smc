/** Deterministic live-price relationship to Engine-owned zones. No AI-generated geometry. */
const finite = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const upper = v => String(v ?? '').toUpperCase();

function directionOf(zone = {}) {
  const value = upper(`${zone.direction || ''} ${zone.side || ''} ${zone.type || ''}`);
  if (/BULL|DEMAND|SUPPORT/.test(value)) return 'BULLISH';
  if (/BEAR|SUPPLY|RESISTANCE/.test(value)) return 'BEARISH';
  return 'UNKNOWN';
}

function boundaries(zone = {}) {
  if (finite(zone.low) && finite(zone.high)) return { low: Math.min(Number(zone.low), Number(zone.high)), high: Math.max(Number(zone.low), Number(zone.high)) };
  const level = finite(zone.price) ? Number(zone.price) : finite(zone.level) ? Number(zone.level) : null;
  if (level === null) return null;
  const width = finite(zone.atr) && Number(zone.atr) > 0 ? Number(zone.atr) * 0.12 : Math.abs(level) * 0.0001;
  return { low: level - width, high: level + width };
}

export function classifyPriceAgainstZone({ zone, livePrice, previousPrice = null, lastCompletedCandle = null, atr = null } = {}) {
  const bounds = boundaries(zone);
  if (!bounds || !finite(livePrice)) return { state: 'UNAVAILABLE', reason: 'A valid live price and Engine zone boundaries are required.' };
  const price = Number(livePrice);
  const direction = directionOf(zone);
  const threshold = Math.max(finite(atr) && Number(atr) > 0 ? Number(atr) * 0.15 : 0, Math.abs(price) * 0.001);
  const distance = price > bounds.high ? price - bounds.high : price < bounds.low ? bounds.low - price : 0;
  const distancePct = distance / Math.max(Math.abs(price), 1) * 100;
  const candleClosed = lastCompletedCandle?.closed === true || lastCompletedCandle?.isClosed === true;
  const close = finite(lastCompletedCandle?.close) ? Number(lastCompletedCandle.close) : null;
  const invalidationConfirmed = candleClosed && close !== null && (
    (direction === 'BULLISH' && close < bounds.low) ||
    (direction === 'BEARISH' && close > bounds.high)
  );
  let state;
  if (invalidationConfirmed) state = 'BROKEN';
  else if (price >= bounds.low && price <= bounds.high) {
    state = finite(previousPrice) && (Number(previousPrice) < bounds.low || Number(previousPrice) > bounds.high) ? 'ENTERED_ZONE' : 'INSIDE_ZONE';
  } else if (lastCompletedCandle && finite(lastCompletedCandle.high) && finite(lastCompletedCandle.low)
      && Number(lastCompletedCandle.high) >= bounds.low && Number(lastCompletedCandle.low) <= bounds.high) {
    state = 'CANDLE_TOUCHED_UNCONFIRMED';
  } else if (distance <= threshold) state = 'APPROACHING';
  else state = price > bounds.high ? 'ABOVE_ZONE' : 'BELOW_ZONE';

  return {
    state, direction, zoneId: zone.id || null, zoneType: zone.type || null,
    low: bounds.low, high: bounds.high, livePrice: price,
    distance: Number(distance.toFixed(8)), distancePct: Number(distancePct.toFixed(4)),
    approachThreshold: Number(threshold.toFixed(8)),
    completedCandle: candleClosed ? { close, timestamp: lastCompletedCandle.timestamp || lastCompletedCandle.time || null } : null,
    breakConfirmed: state === 'BROKEN',
    reason: state === 'BROKEN' ? 'A completed candle closed beyond the Engine zone invalidation boundary.'
      : state === 'CANDLE_TOUCHED_UNCONFIRMED' ? 'The last supplied candle range overlaps the zone, but the close has not confirmed invalidation or rejection.'
      : state === 'ENTERED_ZONE' ? 'Live price moved from outside into the Engine-defined zone.'
      : state === 'INSIDE_ZONE' ? 'Live price is currently within the Engine-defined zone.'
      : state === 'APPROACHING' ? 'Live price is within the configured approach distance of the Engine-defined zone.'
      : `Live price is ${state === 'ABOVE_ZONE' ? 'above' : 'below'} the Engine-defined zone; this is not a confirmed break.`,
  };
}

export function buildPriceZoneIntelligence({ zones = [], livePrice = null, previousPrice = null, lastCompletedCandle = null, atr = null } = {}) {
  const evaluated = (Array.isArray(zones) ? zones : []).map(zone => {
    const result = classifyPriceAgainstZone({ zone, livePrice, previousPrice, lastCompletedCandle, atr: zone?.atr ?? atr });
    return { ...result, zoneId: result.zoneId || zone?.id || null, zoneName: zone?.name || null, timeframe: zone?.timeframe || zone?.tf || null, source: 'SMC_ENGINE' };
  }).filter(item => item.state !== 'UNAVAILABLE');
  const inside = evaluated.filter(z => ['ENTERED_ZONE', 'INSIDE_ZONE'].includes(z.state));
  const approaching = evaluated.filter(z => z.state === 'APPROACHING');
  const broken = evaluated.filter(z => z.state === 'BROKEN');
  const nearest = [...evaluated].sort((a, b) => a.distance - b.distance)[0] || null;
  return {
    owner: 'DETERMINISTIC_APPLICATION', source: 'SMC_ENGINE_ZONES_PLUS_LIVE_PRICE', livePrice: finite(livePrice) ? Number(livePrice) : null,
    overallState: inside.length ? 'INSIDE_ENGINE_ZONE' : approaching.length ? 'APPROACHING_ENGINE_ZONE' : broken.length ? 'ENGINE_ZONE_BREAK_CONFIRMED' : nearest?.state || 'NO_ELIGIBLE_ZONE',
    insideZoneIds: inside.map(z => z.zoneId), approachingZoneIds: approaching.map(z => z.zoneId), brokenZoneIds: broken.map(z => z.zoneId),
    nearestZone: nearest, zones: evaluated,
    instruction: 'These states are calculated by application code from live price and exact Engine boundaries. Gemini may interpret candle evidence but must not alter these states or zone geometry.',
  };
}
