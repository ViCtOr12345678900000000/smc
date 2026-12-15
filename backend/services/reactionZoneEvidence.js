const num = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
const sideOf = (z) => {
  const value = `${z?.side || ''} ${z?.direction || ''} ${z?.type || ''} ${z?.name || ''}`.toLowerCase();
  if (/bull|demand/.test(value)) return 'BULLISH';
  if (/bear|supply/.test(value)) return 'BEARISH';
  return null;
};
const timeframeOf = (z) => String(z?.timeframe || z?.tf || z?.timeFrame || '').toUpperCase().replace(/^H4$/, '4H').replace(/^H2$/, '2H');

function trueRange(c, prev) {
  const high = num(c?.high), low = num(c?.low), close = num(prev?.close);
  if (high === null || low === null) return null;
  return close === null ? high - low : Math.max(high - low, Math.abs(high - close), Math.abs(low - close));
}

function atrOf(candles, endIndex) {
  const ranges = [];
  const start = Math.max(1, endIndex - 13);
  for (let i = start; i <= endIndex; i++) {
    const tr = trueRange(candles[i], candles[i - 1]);
    if (tr !== null && tr > 0) ranges.push(tr);
  }
  if (!ranges.length) return null;
  return ranges.reduce((a, b) => a + b, 0) / ranges.length;
}


/** Report which sides of Gemini's independently validated 4H map are absent.
 * A 2H fallback is permitted only when exactly one side is missing.
 */
export function getMissing4HReactionSides(validatedZones = []) {
  const present = new Set((Array.isArray(validatedZones) ? validatedZones : [])
    .map(sideOf).filter(Boolean));
  const missingSides = ['BULLISH', 'BEARISH'].filter(side => !present.has(side));
  return {
    missingSides,
    missing4HSide: missingSides.length === 1 ? missingSides[0] : null,
    status: missingSides.length === 0 ? 'COMPLETE' : missingSides.length === 1 ? 'ONE_SIDE_MISSING' : 'BOTH_SIDES_MISSING',
  };
}

/** Validate Gemini's proposed 4H reaction zone against the actual 4H OHLC sequence.
 * A valid reaction zone must overlap a real origin candle, be a local swing extreme,
 * and be followed by a directional departure of at least 0.8 ATR within six candles.
 */
export function validateReactionZoneEvidence(zones = [], candles = [], expectedTf = '4H') {
  expectedTf = String(expectedTf || '4H').toUpperCase();
  const source = Array.isArray(candles) ? candles.filter(c => [c?.open,c?.high,c?.low,c?.close].every(v => num(v) !== null)) : [];
  if (source.length < 12) return { zones: [], rejected: [{ reason: 'INSUFFICIENT_4H_CANDLES', count: source.length }] };
  const valid = [], rejected = [];
  for (const zone of Array.isArray(zones) ? zones : []) {
    const side = sideOf(zone);
    const tf = timeframeOf(zone);
    const low = num(zone?.low), high = num(zone?.high);
    if (tf !== expectedTf || !side || low === null || high === null || low <= 0 || high <= low) {
      rejected.push({ id: zone?.id || null, reason: `INVALID_${expectedTf}_ZONE_METADATA_OR_BOUNDS` });
      continue;
    }
    let best = null;
    for (let i = 2; i < source.length - 2; i++) {
      const c = source[i];
      if (num(c.low) > high || num(c.high) < low) continue;
      const atr = atrOf(source, i);
      if (!atr || atr <= 0) continue;
      const before = source.slice(i - 2, i);
      const after = source.slice(i + 1, Math.min(source.length, i + 7));
      if (after.length < 2) continue;
      const pivot = side === 'BULLISH'
        ? before.every(x => num(c.low) <= num(x.low)) && source.slice(i + 1, i + 3).every(x => num(c.low) <= num(x.low))
        : before.every(x => num(c.high) >= num(x.high)) && source.slice(i + 1, i + 3).every(x => num(c.high) >= num(x.high));
      const departure = side === 'BULLISH'
        ? (Math.max(...after.map(x => num(x.high))) - high) / atr
        : (low - Math.min(...after.map(x => num(x.low)))) / atr;
      const originRange = num(c.high) - num(c.low);
      const zoneOverlap = Math.max(0, Math.min(high, num(c.high)) - Math.max(low, num(c.low)));
      const overlapRatio = originRange > 0 ? zoneOverlap / originRange : 0;
      const score = (pivot ? 3 : 0) + Math.min(5, departure) + Math.min(1, overlapRatio);
      if (!best || score > best.score) best = { index: i, atr, pivot, departure, overlapRatio, score, candle: c };
    }
    if (!best || !best.pivot || best.departure < 0.8 || best.overlapRatio < 0.15) {
      rejected.push({ id: zone?.id || null, reason: !best ? 'NO_ORIGIN_CANDLE_OVERLAP' : !best.pivot ? 'NOT_A_CONFIRMED_LOCAL_SWING_ORIGIN' : best.departure < 0.8 ? 'INSUFFICIENT_POST_ORIGIN_DISPLACEMENT' : 'WEAK_ORIGIN_OVERLAP', evidence: best ? { pivot: best.pivot, departureATR: +best.departure.toFixed(2), overlapRatio: +best.overlapRatio.toFixed(2) } : null });
      continue;
    }
    valid.push({ ...zone, timeframe: expectedTf, tf: expectedTf, side, evidenceValidation: {
      passed: true, originIndex: best.index, originTime: best.candle.time ?? best.candle.timestamp ?? null,
      departureATR: +best.departure.toFixed(2), swingPivot: true, originOverlap: +best.overlapRatio.toFixed(2),
      evidence: side === 'BULLISH' ? `${expectedTf} local swing-low origin followed by bullish displacement` : `${expectedTf} local swing-high origin followed by bearish displacement`,
    }, structuralQuality: +(best.score).toFixed(2) });
  }
  return { zones: valid, rejected };
}
