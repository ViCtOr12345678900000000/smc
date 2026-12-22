import { stableCandleIdentity, stableZoneId } from './zoneIdentity.js';
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const n = (c, key) => Number(c?.[key]);
const body = c => Math.abs(n(c, 'close') - n(c, 'open'));
const bullish = c => n(c, 'close') > n(c, 'open');
const bearish = c => n(c, 'close') < n(c, 'open');

function atrOf(rows, period = 14, endExclusive = rows.length) {
  const end = Math.max(0, Math.min(rows.length, endExclusive));
  const sample = rows.slice(Math.max(0, end - period - 1), end);
  const ranges = [];
  for (let i = 1; i < sample.length; i++) {
    const c = sample[i], prev = sample[i - 1];
    ranges.push(Math.max(n(c, 'high') - n(c, 'low'), Math.abs(n(c, 'high') - n(prev, 'close')), Math.abs(n(c, 'low') - n(prev, 'close'))));
  }
  return ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : 0;
}

function isPivot(rows, index, side, wing = 2) {
  const value = n(rows[index], side);
  for (let i = index - wing; i <= index + wing; i++) {
    if (i < 0 || i >= rows.length) return false;
    if (i === index) continue;
    if (side === 'high' ? n(rows[i], 'high') >= value : n(rows[i], 'low') <= value) return false;
  }
  return true;
}

function lastBrokenSwing(rows, legStart, side) {
  // Only use pivots fully formed before the displacement leg began.
  const from = Math.max(2, legStart - 40);
  for (let i = legStart - 3; i >= from; i--) {
    if (isPivot(rows, i, side, 2)) return { index: i, price: n(rows[i], side) };
  }
  return null;
}

function findStructureBreak(rows, legStart, legEnd, direction, swingPrice) {
  for (let i = Math.max(1, legStart); i <= legEnd; i++) {
    const previousClose = n(rows[i - 1], 'close');
    const close = n(rows[i], 'close');
    const crossed = direction === 'Bullish'
      ? previousClose <= swingPrice && close > swingPrice
      : previousClose >= swingPrice && close < swingPrice;
    if (crossed) return i;
  }
  return -1;
}

function displacementLeg(rows, breakIndex, direction, atr) {
  // Include up to three consecutive directional candles. This catches a genuine
  // multi-candle displacement rather than requiring one unusually large candle.
  let start = breakIndex;
  const isDirectional = c => direction === 'Bullish' ? bullish(c) : bearish(c);
  while (start > Math.max(2, breakIndex - 2) && isDirectional(rows[start - 1])) start--;
  const leg = rows.slice(start, breakIndex + 1);
  const directionalBody = leg.reduce((sum, c) => sum + (isDirectional(c) ? body(c) : 0), 0);
  const totalRange = leg.reduce((sum, c) => sum + Math.max(0, n(c, 'high') - n(c, 'low')), 0);
  const netMove = direction === 'Bullish'
    ? n(rows[breakIndex], 'close') - n(rows[start], 'open')
    : n(rows[start], 'open') - n(rows[breakIndex], 'close');
  const efficiency = totalRange > 0 ? directionalBody / totalRange : 0;
  const valid = netMove >= atr * 1.0 && directionalBody >= atr * 1.0 && efficiency >= 0.48;
  return { start, end: breakIndex, netMove, directionalBody, efficiency, valid };
}

function findOrigin(rows, legStart, direction) {
  // The origin is the final opposing candle immediately before the displacement
  // leg. A small lookback tolerates a neutral/doji candle but not a distant OB.
  for (let i = legStart - 1; i >= Math.max(0, legStart - 4); i--) {
    if ((direction === 'Bullish' && bearish(rows[i])) || (direction === 'Bearish' && bullish(rows[i]))) return i;
  }
  return -1;
}

function findAdjacentFvg(rows, legStart, breakIndex, direction, atr, origin) {
  const gaps = [];
  for (let i = Math.max(2, legStart); i <= breakIndex; i++) {
    const a = rows[i - 2], c = rows[i];
    let gap = null;
    if (direction === 'Bullish' && n(c, 'low') > n(a, 'high')) gap = { low: n(a, 'high'), high: n(c, 'low'), type: 'BULLISH_FVG', candleIndex: i };
    if (direction === 'Bearish' && n(c, 'high') < n(a, 'low')) gap = { low: n(c, 'high'), high: n(a, 'low'), type: 'BEARISH_FVG', candleIndex: i };
    if (!gap || gap.high <= gap.low) continue;
    const distance = gap.low > origin.high ? gap.low - origin.high : origin.low > gap.high ? origin.low - gap.high : 0;
    if (distance <= atr * 0.75) gaps.push({ ...gap, distanceFromOrigin: distance });
  }
  return gaps.sort((a, b) => a.distanceFromOrigin - b.distanceFromOrigin)[0] || null;
}

function isMitigatedByClose(rows, breakIndex, low, high, direction) {
  for (let i = breakIndex + 1; i < rows.length; i++) {
    const close = n(rows[i], 'close');
    const entered = close >= low && close <= high;
    const closedThrough = direction === 'Bullish' ? close < low : close > high;
    if (entered || closedThrough) return {
      mitigated: true, index: i, close,
      reason: entered ? 'LATER_4H_CLOSE_ENTERED_ZONE' : 'LATER_4H_CLOSE_BROKE_ZONE',
    };
  }
  return { mitigated: false, index: null, close: null, reason: null };
}

function dealingRange(rows, endIndex, lookback = 50) {
  const end = Math.max(0, endIndex);
  const sample = rows.slice(Math.max(0, end - lookback + 1), end + 1);
  if (!sample.length) return null;
  return {
    high: Math.max(...sample.map(c => n(c, 'high'))),
    low: Math.min(...sample.map(c => n(c, 'low'))),
  };
}

/**
 * 4H institutional reaction zones:
 * 1) completed-candle displacement (single or multi-candle),
 * 2) close-confirmed BOS through a fully formed swing,
 * 3) final opposing origin candle immediately before displacement,
 * 4) merge a nearby FVG only when it is part of the same displacement leg,
 * 5) bullish origins must be in discount; bearish origins in premium,
 * 6) reject zones revisited by any later completed 4H close.
 * Wick-only revisits are deliberately not treated as close-based mitigation.
 */
export function detectInstitutional4HReactionZones(candles = [], currentPrice = null, { symbol = 'UNKNOWN' } = {}) {
  const rows = (candles || []).filter(c => c && c.complete !== false && c.isComplete !== false && c.closed !== false && c._stale !== true
    && ['open', 'high', 'low', 'close'].every(k => finite(c[k])));
  if (rows.length < 35) return { zones: [], atr: 0, dealingRange: null, diagnostics: { candles: rows.length, reason: 'INSUFFICIENT_4H_HISTORY' } };
  const atr = atrOf(rows, 14);
  if (!(atr > 0)) return { zones: [], atr, dealingRange: null, diagnostics: { candles: rows.length, reason: 'ATR_UNAVAILABLE' } };

  const candidates = [];
  const rejected = { noStructureBreak: 0, weakDisplacement: 0, noOrigin: 0, wrongDealingRangeHalf: 0, mitigated: 0 };
  const rejectedBySide = { Bullish: { noStructureBreak: 0, weakDisplacement: 0, noOrigin: 0, wrongDealingRangeHalf: 0, mitigated: 0 }, Bearish: { noStructureBreak: 0, weakDisplacement: 0, noOrigin: 0, wrongDealingRangeHalf: 0, mitigated: 0 } };
  const startScan = Math.max(12, rows.length - 180);
  for (let breakIndex = startScan; breakIndex < rows.length; breakIndex++) {
    for (const direction of ['Bullish', 'Bearish']) {
      // Volatility is measured immediately before this historical impulse, not
      // from today's ATR. This avoids rejecting valid zones on symbols whose
      // volatility regime has materially changed over the scan window.
      const initialLeg = displacementLeg(rows, breakIndex, direction, atr);
      const localAtr = atrOf(rows, 14, initialLeg.start);
      const leg = displacementLeg(rows, breakIndex, direction, localAtr || atr);
      if (!leg.valid) { rejected.weakDisplacement++; rejectedBySide[direction].weakDisplacement++; continue; }

      const swing = lastBrokenSwing(rows, leg.start, direction === 'Bullish' ? 'high' : 'low');
      if (!swing) { rejected.noStructureBreak++; rejectedBySide[direction].noStructureBreak++; continue; }
      // A multi-candle displacement may break structure on its first or middle
      // candle. Requiring the final candle alone to cross the swing caused valid
      // impulses to be missed when later candles continued beyond the BOS level.
      const bosIndex = findStructureBreak(rows, leg.start, breakIndex, direction, swing.price);
      if (bosIndex < 0) { rejected.noStructureBreak++; rejectedBySide[direction].noStructureBreak++; continue; }

      const originIndex = findOrigin(rows, leg.start, direction);
      if (originIndex < 0) { rejected.noOrigin++; rejectedBySide[direction].noOrigin++; continue; }
      const originCandle = rows[originIndex];
      const origin = { low: n(originCandle, 'low'), high: n(originCandle, 'high') };
      const fvg = findAdjacentFvg(rows, leg.start, breakIndex, direction, atr, origin);
      const low = fvg ? Math.min(origin.low, fvg.low) : origin.low;
      const high = fvg ? Math.max(origin.high, fvg.high) : origin.high;
      if (!(high > low)) continue;

      // Use the dealing range immediately before the displacement begins; do not
      // let the impulse candle itself distort the Premium/Discount calculation.
      const rangeAtBreak = dealingRange(rows, leg.start - 1, 50);
      if (!rangeAtBreak) continue;
      const equilibrium = (rangeAtBreak.high + rangeAtBreak.low) / 2;
      const midpoint = (low + high) / 2;
      const premiumDiscount = midpoint < equilibrium ? 'DISCOUNT' : midpoint > equilibrium ? 'PREMIUM' : 'EQUILIBRIUM';
      if ((direction === 'Bullish' && premiumDiscount !== 'DISCOUNT') || (direction === 'Bearish' && premiumDiscount !== 'PREMIUM')) {
        rejected.wrongDealingRangeHalf++;
        rejectedBySide[direction].wrongDealingRangeHalf++;
        continue;
      }

      const mitigation = isMitigatedByClose(rows, leg.start, low, high, direction);
      if (mitigation.mitigated) { rejected.mitigated++; rejectedBySide[direction].mitigated++; continue; }
      const effectiveAtr = localAtr || atr;
      const departureATR = leg.netMove / effectiveAtr;
      const zone = {
        id: stableZoneId({ symbol, timeframe: '4H', direction, zoneType: direction === 'Bullish' ? 'BULLISH_REACTION' : 'BEARISH_REACTION', originCandle, originContext: rows, originTime: originCandle.time ?? originCandle.timestamp ?? null, low, high, anchor: `BOS:${stableCandleIdentity(rows[bosIndex], rows) || 'NO_BOS_CANDLE'}:SWING:${Number(swing.price).toPrecision(14)}` }),
        type: direction === 'Bullish' ? 'BULLISH_REACTION' : 'BEARISH_REACTION',
        direction,
        name: `${direction} 4H institutional reaction zone`,
        low, high, midpoint, price: midpoint, tf: '4H', timeframe: '4H',
        source: '4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN',
        originIndex, originCandleTime: originCandle.time ?? originCandle.timestamp ?? null,
        originCandle: { open: n(originCandle, 'open'), high: origin.high, low: origin.low, close: n(originCandle, 'close') },
        displacementStartIndex: leg.start, displacementIndex: breakIndex,
        displacementCandleTime: rows[breakIndex].time ?? rows[breakIndex].timestamp ?? null,
        displacement: { netMove: leg.netMove, directionalBody: leg.directionalBody, efficiency: +leg.efficiency.toFixed(3), candles: breakIndex - leg.start + 1 },
        structureBreak: { type: direction === 'Bullish' ? 'BOS_UP' : 'BOS_DOWN', level: swing.price, pivotIndex: swing.index, candleIndex: bosIndex },
        fvg, hasAdjacentFvg: !!fvg, premiumDiscount, equilibrium, dealingRange: rangeAtBreak,
        departureATR: +departureATR.toFixed(2), atr: effectiveAtr,
        // Rank already-detected candidates by independent confluence evidence.
        // This is a display/selection score, not a prediction or trade signal.
        confluenceScore: 3 + (fvg ? 2 : 0) + (departureATR >= 1.5 ? 2 : 1)
          + (leg.efficiency >= 0.65 ? 1 : 0),
        confluenceFactors: ['CLOSE_CONFIRMED_BOS', 'PREMIUM_DISCOUNT_ALIGNMENT', 'FRESH_UNMITIGATED_ORIGIN',
          ...(fvg ? ['ADJACENT_FVG'] : []), ...(departureATR >= 1.5 ? ['STRONG_DISPLACEMENT'] : []),
          ...(leg.efficiency >= 0.65 ? ['HIGH_DISPLACEMENT_EFFICIENCY'] : [])],
        strength: departureATR >= 1.5 ? 'STRONG' : 'MEDIUM', quality: 'INSTITUTIONAL_ORIGIN',
        freshness: 'UNMITIGATED_BY_4H_CLOSE', mitigationCount: 0, touches: 0, reactionTouches: 0, pivotTouches: 1,
        ageCandles: rows.length - 1 - originIndex,
        status: 'FRESH', lifecycle: 'FRESH', isEngineOwned: true, isTradeSignal: false,
        evidence: { departureATR: +departureATR.toFixed(2), displacementEfficiency: +leg.efficiency.toFixed(3), displacementCandles: breakIndex - leg.start + 1, pivotTouches: 1, distinctReactionTouches: 0, totalTouches: 0, mitigationCount: 0, ageCandles: rows.length - 1 - originIndex, atr: effectiveAtr, structureBreak: true, structureBreakIndex: bosIndex, premiumDiscount, unmitigatedByClose: true },
      };
      candidates.push(zone);
    }
  }

  // Retain up to the two strongest qualifying origins on each side. Detection
  // still evaluates the full scan window; only the published institutional-zone
  // shortlist is capped. Confluence leads, with recency as a tie-breaker.
  const zones = ['Bullish', 'Bearish'].flatMap(direction => candidates
    .filter(z => z.direction === direction)
    .sort((a, b) => b.confluenceScore - a.confluenceScore
      || b.departureATR - a.departureATR
      || b.displacementIndex - a.displacementIndex)
    .slice(0, 2));
  const lastRange = dealingRange(rows, rows.length - 1, 50);
  const price = finite(currentPrice) ? Number(currentPrice) : n(rows.at(-1), 'close');
  return {
    zones, atr,
    dealingRange: lastRange ? { ...lastRange, equilibrium: (lastRange.high + lastRange.low) / 2 } : null,
    diagnostics: {
      candles: rows.length, candidatesFound: candidates.length,
      validBullish: zones.some(z => z.direction === 'Bullish'), validBearish: zones.some(z => z.direction === 'Bearish'),
      publishedBySide: { Bullish: zones.filter(z => z.direction === 'Bullish').length, Bearish: zones.filter(z => z.direction === 'Bearish').length },
      rejected, rejectedBySide,
      missingDirections: ['Bullish', 'Bearish'].filter(direction => !zones.some(z => z.direction === direction)),
      sideStatus: {
        Bullish: zones.some(z => z.direction === 'Bullish') ? 'ZONE_FOUND' : 'NO_QUALIFYING_FRESH_ZONE',
        Bearish: zones.some(z => z.direction === 'Bearish') ? 'ZONE_FOUND' : 'NO_QUALIFYING_FRESH_ZONE',
      },
      noZoneReason: zones.length ? null : 'NO_FRESH_ZONE_MET_ALL_STRUCTURE_DISPLACEMENT_PREMIUM_DISCOUNT_AND_MITIGATION_FILTERS',
      methodology: '4H_MULTI_CANDLE_DISPLACEMENT_LOCAL_ATR_CLOSE_CONFIRMED_BOS_FINAL_OPPOSING_ORIGIN_ADJACENT_FVG_PREMIUM_DISCOUNT_CLOSE_BASED_FRESHNESS_TOP_2_PER_SIDE_BY_CONFLUENCE',
    },
    currentPrice: price,
  };
}
