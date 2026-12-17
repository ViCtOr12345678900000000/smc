// Market-location framework: support/resistance and directional reaction zones are
// derived independently from OB/BB/FVG. A location is never a signal by itself.
const num = (v) => Number.isFinite(Number(v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const candle = (c, k) => Number(c?.[k] ?? c?.[k[0]]);

export function calculateATR(candles = [], period = 14) {
  const rows = candles.filter(c => c && c.complete !== false && c.isComplete !== false && c.closed !== false && c._stale !== true && num(c?.high) && num(c?.low) && num(c?.close));
  if (rows.length < 2) return 0;
  const sample = rows.slice(-period - 1);
  const tr = [];
  for (let i = 1; i < sample.length; i++) {
    const h = candle(sample[i], 'high'), l = candle(sample[i], 'low'), pc = candle(sample[i - 1], 'close');
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return tr.length ? tr.reduce((a,b)=>a+b,0)/tr.length : 0;
}

function pivotAt(rows, i, side, wing = 3) {
  const value = candle(rows[i], side === 'high' ? 'high' : 'low');
  for (let j = i - wing; j <= i + wing; j++) {
    if (j === i || j < 0 || j >= rows.length) continue;
    const other = candle(rows[j], side === 'high' ? 'high' : 'low');
    if (side === 'high' ? other > value : other < value) return false;
  }
  return true;
}

function countDistinctZoneVisits(rows, low, high, startIndex = 0, side = null) {
  let visits = 0;
  let lastVisit = -Infinity;
  let lastReaction = -Infinity;
  let reactions = 0;
  for (let i = Math.max(0, startIndex); i < rows.length; i++) {
    const c = rows[i];
    if (candle(c, 'low') > high || candle(c, 'high') < low) continue;
    // Consecutive candles inside one test count as one visit, not many touches.
    if (i - lastVisit >= 3) visits++;
    lastVisit = i;
    const bullishReject = side === 'low' && candle(c, 'close') > candle(c, 'open') && (Math.min(candle(c,'open'), candle(c,'close')) - candle(c,'low')) / Math.max(candle(c,'high')-candle(c,'low'), 1e-12) >= 0.25;
    const bearishReject = side === 'high' && candle(c, 'close') < candle(c, 'open') && (candle(c,'high') - Math.max(candle(c,'open'), candle(c,'close'))) / Math.max(candle(c,'high')-candle(c,'low'), 1e-12) >= 0.25;
    if ((bullishReject || bearishReject) && i - lastReaction >= 3) { reactions++; lastReaction = i; }
  }
  return { visits, reactions };
}

function clusterLevels(rows, side, atr, tf) {
  const start = Math.max(3, rows.length - 220);
  const tol = Math.max(atr * 0.35, Math.abs(candle(rows.at(-1), 'close')) * 0.00015);
  const clusters = [];
  for (let i = start; i < rows.length - 3; i++) {
    if (!pivotAt(rows, i, side, 3)) continue;
    const price = candle(rows[i], side);
    let group = clusters.find(g => Math.abs(g.price - price) <= tol);
    if (!group) { group = { price, touches: 0, indices: [], source: side === 'high' ? 'SWING_HIGH_CLUSTER' : 'SWING_LOW_CLUSTER' }; clusters.push(group); }
    // Adjacent/near-adjacent pivot candles are one swing event, not multiple
    // independent S/R touches. Require separation before increasing cluster weight.
    if (group.indices.some(index => Math.abs(i - index) < 3)) continue;
    group.touches++;
    group.price += (price - group.price) / group.touches;
    group.indices.push(i);
  }
  return clusters.map((g, i) => {
    const band = Math.max(atr * 0.22, Math.abs(g.price) * 0.00008);
    const type = side === 'high' ? 'RESISTANCE' : 'SUPPORT';
    const ageCandles = rows.length - 1 - Math.max(...g.indices);
    const visits = countDistinctZoneVisits(rows, g.price - band, g.price + band, Math.max(0, Math.min(...g.indices) + 1), side);
    const major = g.touches >= 3 && visits.reactions >= 2;
    return { id: `${tf}-${type}-${i}`, type, direction: side === 'high' ? 'Bearish' : 'Bullish', low: g.price - band, high: g.price + band, price: g.price, midpoint: g.price, touches: g.touches, pivotTouches: g.touches, reactionTouches: visits.reactions, ageCandles, mitigationCount: visits.visits, atr, tf, source: g.source, classification: major ? 'MAJOR' : 'MINOR', strength: major ? 'STRONG' : visits.reactions >= 1 ? 'MEDIUM' : 'WEAK', evidence: { pivotTouches: g.touches, distinctReactionTouches: visits.reactions, totalTouches: visits.visits, ageCandles, mitigationCount: visits.visits, atr } };
  });
}

function rejectionFor(zone, rows) {
  const c = rows.at(-1), p = rows.at(-2);
  if (!c || !p) return { rejected: false, direction: 'Neutral', reason: 'Insufficient closed candles' };
  const o = candle(c,'open'), h = candle(c,'high'), l = candle(c,'low'), cl = candle(c,'close');
  const range = Math.max(h-l, 1e-12), body = Math.abs(cl-o);
  const lowerWick = Math.min(o,cl)-l, upperWick = h-Math.max(o,cl);
  const intersects = l <= zone.high && h >= zone.low;
  const bull = zone.direction === 'Bullish' && intersects && cl > o && lowerWick/range >= 0.30 && (cl-l)/range >= 0.62;
  const bear = zone.direction === 'Bearish' && intersects && cl < o && upperWick/range >= 0.30 && (h-cl)/range >= 0.62;
  const prevClose = candle(p,'close');
  const bullFollow = bull && cl > prevClose;
  const bearFollow = bear && cl < prevClose;
  return { rejected: !!(bullFollow || bearFollow), direction: bullFollow ? 'Bullish' : bearFollow ? 'Bearish' : 'Neutral', reason: bullFollow ? 'Closed bullish rejection at zone with lower-wick recovery and follow-through' : bearFollow ? 'Closed bearish rejection at zone with upper-wick rejection and follow-through' : intersects ? 'Zone tested but no qualifying directional rejection yet' : 'No current zone interaction', candleTime: c.time ?? c.timestamp ?? null };
}

function buildReactionOriginZones(rows, atr, tf) {
  const zones = [];
  const start = Math.max(10, rows.length - 220);
  if (!(atr > 0)) return zones;
  for (let i = start; i < rows.length - 6; i++) {
    const c = rows[i], o = candle(c, 'open'), h = candle(c, 'high'), l = candle(c, 'low'), cl = candle(c, 'close');
    const range = Math.max(h - l, 1e-12), lower = Math.min(o, cl) - l, upper = h - Math.max(o, cl);
    const follow = rows.slice(i + 1, Math.min(rows.length, i + 7));
    if (follow.length < 4) continue;
    const maxClose = Math.max(...follow.map(x => candle(x, 'close')));
    const minClose = Math.min(...follow.map(x => candle(x, 'close')));
    const bullDeparture = (maxClose - Math.max(o, cl)) / atr;
    const bearDeparture = (Math.min(o, cl) - minClose) / atr;
    const bullImpulse = follow.some(x => candle(x, 'close') > candle(x, 'open') && candle(x, 'close') - candle(x, 'open') >= atr * 0.55);
    const bearImpulse = follow.some(x => candle(x, 'close') < candle(x, 'open') && candle(x, 'open') - candle(x, 'close') >= atr * 0.55);
    const bullishPivot = pivotAt(rows, i, 'low', 3);
    const bearishPivot = pivotAt(rows, i, 'high', 3);
    const compactBase = range <= atr * 1.25;
    const bullRejection = bullishPivot && lower / range >= 0.30 && bullDeparture >= 0.5 && follow.some(x => candle(x, 'close') > Math.max(o, cl));
    const bearRejection = bearishPivot && upper / range >= 0.30 && bearDeparture >= 0.5 && follow.some(x => candle(x, 'close') < Math.min(o, cl));
    const bullBase = bullishPivot && compactBase && bullImpulse && bullDeparture >= 0.8;
    const bearBase = bearishPivot && compactBase && bearImpulse && bearDeparture >= 0.8;
    const bullOrigin = bullRejection || bullBase;
    const bearOrigin = bearRejection || bearBase;
    const ageCandles = rows.length - 1 - i;
    if (bullOrigin) {
      const top = Math.max(l + atr * 0.04, Math.min(o, cl));
      const low = l, high = top;
      const visitStats = countDistinctZoneVisits(rows, low, high, i + 1, 'low');
      const mitigations = visitStats.visits;
      zones.push({ id: `${tf}-BULL-RZ-${i}`, type: 'BULLISH_REACTION', direction: 'Bullish', name: 'Bullish demand-origin reaction zone', low, high, midpoint: (low + high) / 2, tf, source: bullRejection ? 'WICK_REJECTION_ORIGIN' : 'BASE_DISPLACEMENT_ORIGIN', originIndex: i, pivotTouches: 1, touches: mitigations, reactionTouches: visitStats.reactions, mitigationCount: mitigations, ageCandles, departureATR: +bullDeparture.toFixed(2), atr, strength: bullDeparture >= 1.5 ? 'STRONG' : 'MEDIUM', quality: 'STRUCTURAL', evidence: { pivotTouches: 1, distinctReactionTouches: visitStats.reactions, totalTouches: mitigations, mitigationCount: mitigations, ageCandles, departureATR: +bullDeparture.toFixed(2), atr } });
    }
    if (bearOrigin) {
      const bottom = Math.min(h - atr * 0.04, Math.max(o, cl));
      const low = bottom, high = h;
      const visitStats = countDistinctZoneVisits(rows, low, high, i + 1, 'high');
      const mitigations = visitStats.visits;
      zones.push({ id: `${tf}-BEAR-RZ-${i}`, type: 'BEARISH_REACTION', direction: 'Bearish', name: 'Bearish supply-origin reaction zone', low, high, midpoint: (low + high) / 2, tf, source: bearRejection ? 'WICK_REJECTION_ORIGIN' : 'BASE_DISPLACEMENT_ORIGIN', originIndex: i, pivotTouches: 1, touches: mitigations, reactionTouches: visitStats.reactions, mitigationCount: mitigations, ageCandles, departureATR: +bearDeparture.toFixed(2), atr, strength: bearDeparture >= 1.5 ? 'STRONG' : 'MEDIUM', quality: 'STRUCTURAL', evidence: { pivotTouches: 1, distinctReactionTouches: visitStats.reactions, totalTouches: mitigations, mitigationCount: mitigations, ageCandles, departureATR: +bearDeparture.toFixed(2), atr } });
    }
  }
  const out = [];
  for (const z of zones.reverse()) {
    const overlap = out.find(x => x.direction === z.direction && z.low <= x.high && z.high >= x.low);
    if (!overlap) out.push(z);
  }
  return out.slice(0, 16);
}


// Method 3: swing-reaction detector. Unlike origin detection, this looks for
// confirmed pivot events that produce a measurable move away from the pivot.
// It captures defended swing locations even when no textbook origin candle exists.
function buildSwingReactionZones(rows, atr, tf) {
  const zones = [];
  if (!(atr > 0)) return zones;
  const start = Math.max(4, rows.length - 220);
  for (let i = start; i < rows.length - 6; i++) {
    for (const side of ['low', 'high']) {
      if (!pivotAt(rows, i, side, 3)) continue;
      const pivot = candle(rows[i], side);
      const follow = rows.slice(i + 1, i + 7);
      const departure = side === 'low'
        ? (Math.max(...follow.map(c => candle(c, 'close'))) - pivot) / atr
        : (pivot - Math.min(...follow.map(c => candle(c, 'close')))) / atr;
      if (departure < 0.8) continue;
      const c = rows[i], o = candle(c, 'open'), cl = candle(c, 'close');
      const band = Math.max(atr * 0.18, Math.abs(pivot) * 0.00008);
      const low = side === 'low' ? pivot : Math.max(pivot - band, Math.max(o, cl));
      const high = side === 'low' ? Math.min(pivot + band, Math.min(o, cl)) : pivot;
      if (!(high > low)) continue;
      const bullish = side === 'low';
      const stats = countDistinctZoneVisits(rows, low, high, i + 1, side);
      zones.push({
        id: `${tf}-${bullish ? 'BULL' : 'BEAR'}-SWING-REACTION-${i}`,
        type: bullish ? 'BULLISH_REACTION' : 'BEARISH_REACTION',
        direction: bullish ? 'Bullish' : 'Bearish',
        name: bullish ? 'Bullish swing-reaction zone' : 'Bearish swing-reaction zone',
        low, high, midpoint: (low + high) / 2, tf, source: 'SWING_REACTION',
        originIndex: i, pivotTouches: 1, touches: stats.visits,
        reactionTouches: stats.reactions, mitigationCount: stats.visits,
        ageCandles: rows.length - 1 - i, departureATR: +departure.toFixed(2), atr,
        strength: departure >= 1.5 ? 'STRONG' : 'MEDIUM', quality: 'STRUCTURAL',
        evidence: { pivotTouches: 1, distinctReactionTouches: stats.reactions, totalTouches: stats.visits, departureATR: +departure.toFixed(2), atr }
      });
    }
  }
  return zones;
}

// Method 4: compact consolidation/base followed by measurable expansion.
// This captures reaction areas that are not single-candle order-block origins.
function buildConsolidationExpansionZones(rows, atr, tf) {
  const zones = [];
  if (!(atr > 0)) return zones;
  const start = Math.max(5, rows.length - 220);
  for (let i = start; i < rows.length - 4; i++) {
    for (let width = 3; width <= 6 && i + width < rows.length - 1; width++) {
      const base = rows.slice(i, i + width);
      const baseHigh = Math.max(...base.map(c => candle(c, 'high')));
      const baseLow = Math.min(...base.map(c => candle(c, 'low')));
      if (baseHigh - baseLow > atr * 1.35) continue;
      const after = rows.slice(i + width, Math.min(rows.length, i + width + 4));
      if (after.length < 2) continue;
      const lastBaseClose = candle(base.at(-1), 'close');
      const up = Math.max(...after.map(c => candle(c, 'close'))) - baseHigh;
      const down = baseLow - Math.min(...after.map(c => candle(c, 'close')));
      const bull = up >= atr * 1.1 && up > down * 1.25;
      const bear = down >= atr * 1.1 && down > up * 1.25;
      if (!bull && !bear) continue;
      const low = baseLow, high = baseHigh;
      const direction = bull ? 'Bullish' : 'Bearish';
      const visits = countDistinctZoneVisits(rows, low, high, i + width, bull ? 'low' : 'high');
      zones.push({
        id: `${tf}-${bull ? 'BULL' : 'BEAR'}-BASE-EXPANSION-${i}-${width}`,
        type: bull ? 'BULLISH_REACTION' : 'BEARISH_REACTION', direction,
        name: bull ? 'Bullish consolidation-expansion reaction zone' : 'Bearish consolidation-expansion reaction zone',
        low, high, midpoint: (low + high) / 2, tf, source: 'CONSOLIDATION_EXPANSION',
        originIndex: i, pivotTouches: 1, touches: visits.visits, reactionTouches: visits.reactions,
        mitigationCount: visits.visits, ageCandles: rows.length - 1 - i,
        departureATR: +((bull ? up : down) / atr).toFixed(2), atr,
        strength: (bull ? up : down) >= atr * 1.8 ? 'STRONG' : 'MEDIUM', quality: 'STRUCTURAL',
        evidence: { pivotTouches: 1, distinctReactionTouches: visits.reactions, totalTouches: visits.visits, mitigationCount: visits.visits, ageCandles: rows.length - 1 - i, departureATR: +((bull ? up : down) / atr).toFixed(2), atr, baseCandles: width }
      });
    }
  }
  // Keep the earliest/strongest representative when adjacent windows describe the same base.
  const merged = [];
  for (const z of zones.sort((a,b) => b.departureATR - a.departureATR)) {
    if (!merged.some(x => x.direction === z.direction && z.low <= x.high && z.high >= x.low)) merged.push(z);
  }
  return merged;
}

function evaluateZone(zone, rows, price, atr) {
  const last = rows.at(-1), prev = rows.at(-2);
  const d = price < zone.low ? zone.low-price : price > zone.high ? price-zone.high : 0;
  const touched = rows.slice(-3).some(c => candle(c,'low') <= zone.high && candle(c,'high') >= zone.low);
  const buffer = Math.max(atr * 0.12, 0);
  const lastClose = last ? candle(last,'close') : price;
  const prevClose = prev ? candle(prev,'close') : lastClose;
  const brokenUp = (zone.type === 'RESISTANCE' || zone.type === 'BEARISH_REACTION') && lastClose > zone.high + buffer && prevClose > zone.high + buffer;
  const brokenDown = (zone.type === 'SUPPORT' || zone.type === 'BULLISH_REACTION') && lastClose < zone.low - buffer && prevClose < zone.low - buffer;
  const bullishRetest = (zone.type === 'RESISTANCE' || zone.type === 'BEARISH_REACTION') && prevClose > zone.high + buffer && candle(last,'low') <= zone.high + buffer && lastClose > zone.high;
  const bearishRetest = (zone.type === 'SUPPORT' || zone.type === 'BULLISH_REACTION') && prevClose < zone.low - buffer && candle(last,'high') >= zone.low - buffer && lastClose < zone.low;
  const rejection = rejectionFor(zone, rows);
  let status = 'FAR';
  if (bullishRetest || bearishRetest) status = 'BREAKOUT_RETEST_CONFIRMED';
  else if (brokenUp || brokenDown) status = 'BROKEN';
  else if (rejection.rejected) status = 'REJECTED';
  else if (touched) status = 'TESTING';
  else if (atr && d <= atr * 2) status = 'APPROACHING';
  return { ...zone, status, lifecycle: status, distanceToPrice: +d.toFixed(6), distanceATR: atr ? +(d/atr).toFixed(2) : null, rejection, breakoutDirection: bullishRetest || brokenUp ? 'Bullish' : bearishRetest || brokenDown ? 'Bearish' : null, breakoutRetestConfirmed: !!(bullishRetest || bearishRetest), isTradeSignal: false };
}

export function buildMarketLocations(candles = [], { price, tf = '1H', atr: suppliedATR } = {}) {
  const rows = (candles || []).filter(c => c && c.complete !== false && c.isComplete !== false && c.closed !== false && c._stale !== true && num(c?.open) && num(c?.high) && num(c?.low) && num(c?.close));
  const current = num(price) ? Number(price) : (rows.length ? candle(rows.at(-1),'close') : NaN);
  if (rows.length < 12 || !num(current)) return { supportResistance: [], reactionZones: [], zones: [], activeZone: null, interaction: { status:'WAITING', direction:'Neutral', confirmed:false }, summary:'Insufficient candles to map market locations' };
  const atr = num(suppliedATR) && Number(suppliedATR)>0 ? Number(suppliedATR) : calculateATR(rows);
  const allSR = [...clusterLevels(rows,'low',atr,tf), ...clusterLevels(rows,'high',atr,tf)]
    .map(z => evaluateZone(z, rows, current, atr));
  // Reaction zones are independent price-action locations derived from measured
  // origin + displacement. They are NOT populated from order blocks, breakers or FVGs.
  const allReactionZones = [...buildReactionOriginZones(rows, atr, tf), ...buildSwingReactionZones(rows, atr, tf), ...buildConsolidationExpansionZones(rows, atr, tf)].map(z => evaluateZone(z, rows, current, atr));

  // A broken location is historical evidence, never an active map location. Keep
  // searching the rolling candle window for the next valid level rather than
  // continuing to publish the broken one. Bound the visible map to avoid clutter.
  const isLive = z => !['BROKEN','INVALIDATED','EXPIRED'].includes(String(z.status || z.lifecycle || '').toUpperCase());
  // Score evidence and current usefulness separately. A distant historical
  // level may remain valid context, but must not outrank a credible nearby
  // location solely because it once produced a larger displacement.
  const quality = z => {
    const e = z.evidence || {};
    return (Number(z.departureATR || e.departureATR) || 0) * 3
      + (Number(z.reactionTouches || e.distinctReactionTouches) || 0) * 4
      + (Number(z.pivotTouches || e.pivotTouches) || 0) * 2
      + (Number(z.touches || e.totalTouches) || 0)
      + (String(z.classification || z.strength || '').match(/MAJOR|STRONG/i) ? 8 : 0)
      - (Number(z.ageCandles) || 0) * 0.015
      - (Number(z.mitigationCount) || 0) * 1.5;
  };
  const relevance = z => {
    const d = Number(z.distanceATR);
    if (!Number.isFinite(d)) return 0;
    // Nearby locations receive a meaningful, bounded preference. This is a
    // ranking adjustment, not a validity rule; distant HTF context can remain.
    return 12 / (1 + Math.max(0, d) * 0.7);
  };
  const rank = z => quality(z) + relevance(z);
  const selectSide = (list, side, limit = 2) => list
    .filter(z => isLive(z) && (side === 'Bullish' ? z.direction === 'Bullish' : z.direction === 'Bearish'))
    .sort((a,b) => rank(b)-rank(a) || a.distanceToPrice-b.distanceToPrice)
    .slice(0, limit)
    .sort((a,b) => a.distanceToPrice-b.distanceToPrice);

  // Reaction-origin zones take precedence over generic swing S/R when their
  // price bands overlap; this prevents drawing two descriptions of one location.
  const dedupeZones = list => {
    const kept = [];
    for (const z of [...list].sort((a,b) => (String(b.type).includes('REACTION') ? 100000 : 0) + rank(b) - ((String(a.type).includes('REACTION') ? 100000 : 0) + rank(a)))) {
      const overlap = kept.find(x => x.direction === z.direction && z.low <= x.high && z.high >= x.low);
      if (!overlap) kept.push({ ...z, detectionMethods: [z.source] });
      else {
        const methods = [...new Set([...(overlap.detectionMethods || [overlap.source]), z.source])];
        overlap.detectionMethods = methods;
        overlap.evidence = { ...(overlap.evidence || {}), corroboratingMethods: methods };
        if (rank(z) > rank(overlap)) { z.detectionMethods = methods; kept[kept.indexOf(overlap)] = z; }
      }
    }
    return kept;
  };
  // Merge overlapping locations across detector families, not just within
  // reaction zones. Reaction boxes are the canonical representation when an
  // S/R band describes the same price area; corroborating sources are retained.
  const crossTypePool = dedupeZones([...allReactionZones, ...allSR].filter(isLive));
  const reactionPool = crossTypePool.filter(z => String(z.type).includes('REACTION'));
  const reactionZones = [
    ...selectSide(reactionPool, 'Bullish', 2),
    ...selectSide(reactionPool, 'Bearish', 2),
  ];
  const liveSR = crossTypePool.filter(z => ['SUPPORT','RESISTANCE'].includes(z.type));
  const sr = [
    ...selectSide(liveSR, 'Bullish', 2),
    ...selectSide(liveSR, 'Bearish', 2),
  ];
  const candidates = [...reactionZones, ...sr].sort((a,b)=>a.distanceToPrice-b.distanceToPrice);
  const activeZone = candidates.find(z => z.status==='REJECTED' || z.status==='BREAKOUT_RETEST_CONFIRMED' || z.status==='TESTING') || candidates.find(z=>z.status==='APPROACHING') || null;
  const interaction = activeZone?.status === 'REJECTED'
    ? { status:'REACTION_CONFIRMED', direction:activeZone.rejection.direction, confirmed:true, zoneId:activeZone.id, reason:activeZone.rejection.reason }
    : activeZone?.status === 'BREAKOUT_RETEST_CONFIRMED'
      ? { status:'BREAKOUT_RETEST_CONFIRMED', direction:activeZone.breakoutDirection, confirmed:true, zoneId:activeZone.id, reason:'Price broke the level, retested it and closed back beyond the boundary' }
    : activeZone?.status === 'TESTING'
      ? { status:'ZONE_TESTED_WAITING', direction:'Neutral', confirmed:false, zoneId:activeZone.id, reason:'Price has reached the zone; wait for rejection or accepted breakout' }
      : activeZone?.status === 'APPROACHING'
        ? { status:'APPROACHING', direction:'Neutral', confirmed:false, zoneId:activeZone.id, reason:'Price approaching a mapped location; no setup yet' }
        : { status:'WAITING', direction:'Neutral', confirmed:false, reason:'No active location interaction' };
  return { supportResistance:sr, reactionZones, zones:candidates, activeZone, interaction, atr, price:current, tf, summary: activeZone ? `${activeZone.status} ${activeZone.name} ${activeZone.low}-${activeZone.high}` : 'No qualifying nearby location; retaining valid higher-timeframe context where available' };
}

export default buildMarketLocations;
