import { buildMarketLocations } from './marketLocations.js';
import { runRegimeEngine } from './regime.js';
import { runBreakoutEngine } from './breakout.js';
import { evaluateHTFLocationGate } from './htfLocationGate.js';
import { detectInstitutional4HReactionZones } from './institutionalReactionZones.js';
import { detectOpportunityFamilies } from './opportunityDetectors.js';
import { findLiquidity } from './liquidity.js';
// V7 deterministic SMC trader. Its own signal qualification is evaluated independently from Gemini.
// The 0-20 score measures directional confluence; execution readiness is evaluated separately.
function lastCandle(candles) {
  return candles?.length ? candles[candles.length - 1] : null;
}
function swingHigh(candles, n = 20) {
  let h = -Infinity, idx = -1;
  const start = Math.max(0, candles.length - n);
  for (let i = start; i < candles.length; i++) {
    if (candles[i].high > h) { h = candles[i].high; idx = i; }
  }
  return { price: h, idx };
}
function swingLow(candles, n = 20) {
  let l = Infinity, idx = -1;
  const start = Math.max(0, candles.length - n);
  for (let i = start; i < candles.length; i++) {
    if (candles[i].low < l) { l = candles[i].low; idx = i; }
  }
  return { price: l, idx };
}
function calcATR(candles, period = 14) {
  if (!candles?.length) return 0;
  let tr = 0, n = 0;
  for (let i = Math.max(1, candles.length - period); i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close;
    tr += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); n++;
  }
  return n ? tr / n : 0;
}

function zoneDirection(zone) {
  const value = String(zone?.direction || zone?.type || '').toUpperCase();
  if (value.includes('BULL') || ['SUPPORT', 'DEMAND'].includes(value)) return 'Bullish';
  if (value.includes('BEAR') || ['RESISTANCE', 'SUPPLY'].includes(value)) return 'Bearish';
  return null;
}

// Build the Engine's own 4H structural map. It is deliberately calculated from
// 4H candles and never imports or consumes Gemini's persisted zone pair.
export function buildEngine4HZoneMap(candles4H, entryCandles, price, fallbackAtr) {
  const source = (candles4H || []).filter(c => c && c.complete !== false && c.isComplete !== false && c.closed !== false && c._stale !== true)
    .sort((a, b) => Number(a.time ?? a.timestamp ?? 0) - Number(b.time ?? b.timestamp ?? 0));
  // Always return a map, even when a symbol has too little 4H history. This lets
  // the UI explain why no zone is displayed instead of silently looking broken.
  const detection = detectInstitutional4HReactionZones(source, price);
  const raw = source.length >= 20
    ? buildMarketLocations(source, { price, tf: '4H', atr: detection.atr || calcATR(source, 14) || fallbackAtr })
    : { supportResistance: [] };
  const rows = (entryCandles || []).filter(c => c && c.complete !== false && c.isComplete !== false && c.closed !== false && c._stale !== true);
  const last = rows.at(-1), prev = rows.at(-2);
  const currentPrice = Number(price);
  const atr = detection.atr || calcATR(source, 14) || fallbackAtr || 0;
  const mapped = detection.zones.map(zone => {
    const low = Number(zone.low), high = Number(zone.high);
    const livePriceInside = Number.isFinite(currentPrice) && currentPrice >= low && currentPrice <= high;
    const candleIntersects = !!(last && Number(last.low) <= high && Number(last.high) >= low);
    const intersects = livePriceInside || candleIntersects;
    const o = Number(last?.open), h = Number(last?.high), l = Number(last?.low), close = Number(last?.close);
    const range = Math.max(h - l, 1e-12), body = Math.abs(close - o);
    const lowerWick = Math.min(o, close) - l, upperWick = h - Math.max(o, close);
    const bullishReject = zone.direction === 'Bullish' && intersects && close > o && lowerWick / range >= 0.25 && (close - l) / range >= 0.60 && (!prev || close > Number(prev.close));
    const bearishReject = zone.direction === 'Bearish' && intersects && close < o && upperWick / range >= 0.25 && (h - close) / range >= 0.60 && (!prev || close < Number(prev.close));
    const distance = currentPrice < low ? low - currentPrice : currentPrice > high ? currentPrice - high : 0;
    let status = 'FRESH';
    if (bullishReject || bearishReject) status = 'REJECTED';
    else if (intersects) status = 'TESTING';
    else if (zone.direction === 'Bullish' && currentPrice < low) status = 'BELOW_ZONE_UNCONFIRMED';
    else if (zone.direction === 'Bearish' && currentPrice > high) status = 'ABOVE_ZONE_UNCONFIRMED';
    else if (atr > 0 && distance <= atr * 2) status = 'APPROACHING';
    else status = 'FAR';
    const rejectionPatterns = bullishReject ? ['Completed bullish rejection at 4H reaction zone'] : bearishReject ? ['Completed bearish rejection at 4H reaction zone'] : [];
    return {
      ...zone,
      low, high, direction: zone.direction, timeframe: '4H', tf: '4H',
      status, lifecycle: status, livePriceInside, candleIntersects,
      distanceToPrice: +distance.toFixed(8), distanceATR: atr ? +(distance / atr).toFixed(2) : null,
      rejectionPatterns, rejectionEvidence: rejectionPatterns[0] || null,
      isEngineOwned: true, isTradeSignal: false, candidateOnly: false,
      evidence: { ...zone.evidence, atr, unmitigatedByClose: true },
    };
  });
  // Display coverage is deliberately separate from trade-eligible institutional
  // zones. When one side has no qualifying fresh institutional origin, expose a
  // clearly labelled provisional 4H structural range for chart context only.
  const displayZones = [...mapped];
  if (source.length >= 2 && atr > 0) {
    const sample = source.slice(-50);
    const lowCandle = sample.reduce((best, c) => Number(c.low) < Number(best.low) ? c : best, sample[0]);
    const highCandle = sample.reduce((best, c) => Number(c.high) > Number(best.high) ? c : best, sample[0]);
    const provisional = [
      { direction: 'Bullish', candle: lowCandle, low: Number(lowCandle.low), high: Number(lowCandle.low) + atr * 0.25 },
      { direction: 'Bearish', candle: highCandle, low: Number(highCandle.high) - atr * 0.25, high: Number(highCandle.high) },
    ];
    for (const item of provisional) {
      if (mapped.some(z => z.direction === item.direction)) continue;
      if (!(Number.isFinite(item.low) && Number.isFinite(item.high) && item.high > item.low)) continue;
      const midpoint = (item.low + item.high) / 2;
      const distance = Number.isFinite(currentPrice) ? (currentPrice < item.low ? item.low-currentPrice : currentPrice > item.high ? currentPrice-item.high : 0) : null;
      displayZones.push({
        id: `ENGINE-4H-${item.direction.toUpperCase()}-PROVISIONAL-${String(item.candle.time ?? item.candle.timestamp ?? source.indexOf(item.candle))}`,
        type: item.direction === 'Bullish' ? 'BULLISH_REACTION' : 'BEARISH_REACTION',
        direction: item.direction, name: `${item.direction} 4H provisional structural reaction zone`,
        low: item.low, high: item.high, midpoint, price: midpoint, tf: '4H', timeframe: '4H',
        source: '4H_RECENT_EXTREME_ATR_BAND', quality: 'PROVISIONAL_STRUCTURAL', strength: 'PROVISIONAL',
        status: 'PROVISIONAL', lifecycle: 'PROVISIONAL', freshness: 'STRUCTURAL_REFERENCE_ONLY',
        candidateOnly: true, isTradeSignal: false, isEngineOwned: true, isReactionZone: true,
        originCandleTime: item.candle.time ?? item.candle.timestamp ?? null,
        distanceToPrice: distance, livePriceInside: distance === 0,
        evidence: { derivation: 'Recent 50 completed 4H candle extreme with 0.25 ATR band', atr, institutionalQualification: false },
      });
    }
  }
  const displayBullishZone = displayZones.find(z => z.direction === 'Bullish') || null;
  const displayBearishZone = displayZones.find(z => z.direction === 'Bearish') || null;
  const activeZone = mapped.filter(z => ['REJECTED','TESTING','APPROACHING','BELOW_ZONE_UNCONFIRMED','ABOVE_ZONE_UNCONFIRMED','FRESH','FAR'].includes(z.status))
    .sort((a,b) => Number(a.distanceToPrice) - Number(b.distanceToPrice))[0] || null;
  const bullishZone = mapped.find(z => z.direction === 'Bullish') || null;
  const bearishZone = mapped.find(z => z.direction === 'Bearish') || null;
  const interaction = activeZone?.status === 'REJECTED'
    ? { status: 'REACTION_CONFIRMED', direction: activeZone.direction, confirmed: true, zoneId: activeZone.id, reason: 'A completed entry-timeframe candle rejected the Engine-owned, unmitigated 4H institutional reaction zone.' }
    : activeZone?.status === 'TESTING'
      ? { status: 'ZONE_TESTED_WAITING', direction: 'Neutral', confirmed: false, zoneId: activeZone.id, reason: 'Price has entered or wicked into the 4H reaction zone; wait for completed-candle confirmation.' }
      : activeZone?.status === 'APPROACHING'
        ? { status: 'APPROACHING', direction: 'Neutral', confirmed: false, zoneId: activeZone.id, reason: 'Price is approaching an unmitigated 4H institutional reaction zone.' }
        : { status: 'WAITING', direction: 'Neutral', confirmed: false, zoneId: activeZone?.id || null, reason: 'Waiting for price to reach an eligible, unmitigated 4H reaction zone.' };
  return {
    ...raw,
    tf: '4H', timeframe: '4H',
    zones: mapped, reactionZones: mapped, displayReactionZones: displayZones,
    bullishZone, bearishZone, displayBullishZone, displayBearishZone, activeZone, interaction,
    supportResistance: raw.supportResistance || [],
    dealingRange: detection.dealingRange,
    zoneDetection: detection.diagnostics,
    owner: 'SMC_ENGINE', independentOfGemini: true,
    summary: activeZone
      ? `${activeZone.status} Engine 4H ${activeZone.direction} reaction zone ${activeZone.low}-${activeZone.high}`
      : detection.diagnostics?.reason === 'INSUFFICIENT_4H_HISTORY'
        ? `Insufficient completed 4H candles (${detection.diagnostics.candles}/35); reaction-zone scan needs more history.`
        : 'No qualifying unmitigated 4H institutional reaction zone found; inspect zoneDetection rejection diagnostics.',
  };
}

function gradeFromScore100(s) {
  if (s >= 90) return 'A+';
  if (s >= 75) return 'A';
  if (s >= 60) return 'B';
  return 'C';
}

export function runSMCEngine(candles = [], symbol = 'XAUUSD', htfBias = 'Neutral', tf = '1H', context = {}) {
  candles = (candles || []).filter(c => c && c.complete !== false && c.closed !== false && c.isClosed !== false && c._stale !== true);
  context = context || {};
  if (!candles?.length) {
    return {
      symbol, tf, entryTf: tf, setupTf: tf === '1H' ? '4H' : tf === '4H' ? '1D' : tf === '1D' ? '1W' : '1W',
      price: 0, direction: 'Neutral', trend: 'Neutral', bias: 'Neutral',
      status: 'TESTING', validatedStatus: 'TESTING',
      structure: { type: 'NONE', label: 'NONE' },
      liquidity: { swept: null, liquiditySwept: false, sweepReversal: { isReversal: false } },
      orderBlocks: [], breakers: [], fvgs: [], srZones: [], srZonesHTF: [],
      entry: null, sl: null, tp1: null, tp2: null, rr: 0, invalidation: null,
      score: { total: 0, grade: 'C', label: 'No data' }, grade: 'C',
      reason: 'No candles', explanation: 'No candles',
      entryModel: null, activeZone: null, zoneSource: 'SMC-ENGINE',
      displacement: { isDisplacement: false, bodyRatio: 0 },
    };
  }

  const last = lastCandle(candles);
  const price = last.close;
  const locationPrice = Number.isFinite(Number(context.livePrice)) && Number(context.livePrice) > 0 ? Number(context.livePrice) : price;
  const atr = calcATR(candles, 14) || (price * 0.001);
  const priorCandles = candles.slice(0, -1);
  const hi = swingHigh(priorCandles, 30);
  const lo = swingLow(priorCandles, 30);

  // INTEGRATED FIX: was prevHi/prevLo from candles.slice(0, -30) — a swing 30+ candles ago, not the prior swing.
  // Now prior swing = swing before hi/lo, from the same 30-candle window, excluding hi/lo themselves.
  const prevHi = swingHigh(priorCandles.filter((_, i) => i !== hi.idx), 30);
  const prevLo = swingLow(priorCandles.filter((_, i) => i !== lo.idx), 30);
  let structureType = 'RANGE';
  if (price > hi.price && hi.price > prevHi.price) structureType = 'BOS_UP';
  else if (price < lo.price && lo.price < prevLo.price) structureType = 'BOS_DOWN';
  else if (price > hi.price) structureType = 'BOS_UP';
  else if (price < lo.price) structureType = 'BOS_DOWN';
  // INTEGRATED FIX: was else if (htfBias === 'Bullish') direction = 'Bullish' — HTF bias became a fake BOS.
  // No BOS = Neutral, even if HTF is Bullish. HTF only scores +3 when a real BOS agrees with it. The SMC engine evaluates its own setup.

  const orderBlocks = [];
  for (let i = Math.max(1, candles.length - 30); i < candles.length; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    const prevBody = Math.abs(prev.close - prev.open);
    const curBody = Math.abs(cur.close - cur.open);
    const isDisplaced = curBody > atr * 0.7;
    if (prev.close < prev.open && cur.close > cur.open && curBody > prevBody && isDisplaced) {
      orderBlocks.push({ id: `OB-D-${i}`, idx: i, type: 'DEMAND', name: 'Demand OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
    if (prev.close > prev.open && cur.close < cur.open && curBody > prevBody && isDisplaced) {
      orderBlocks.push({ id: `OB-S-${i}`, idx: i, type: 'SUPPLY', name: 'Supply OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
  }
  orderBlocks.reverse();

  const fvgs = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2], b = candles[i - 1], c = candles[i];
    if (c.low > a.high) fvgs.push({ type: 'BULLISH_FVG', low: a.high, high: c.low, mid: (a.high + c.low) / 2, idx: i, tf });
    if (c.high < a.low) fvgs.push({ type: 'BEARISH_FVG', low: c.high, high: a.low, mid: (a.low + c.high) / 2, idx: i, tf });
  }

  const liveOBs = orderBlocks.filter(ob => {
    const after = candles.slice((ob.idx ?? 0) + 1);
    if (ob.type === 'DEMAND') return !after.some(c => c.close < ob.low);
    if (ob.type === 'SUPPLY') return !after.some(c => c.close > ob.high);
    return true;
  });
  // INTEGRATED FIX: was after.some(close inside [low, high]) = mitigated — killed the FVG being retested.
  // Now mitigated = close THROUGH the far side only. Close inside = retest, FVG stays live.
  const liveFVGs = fvgs.filter(f => {
    const after = candles.slice((f.idx ?? 0) + 1);
    if (f.type === 'BULLISH_FVG') return !after.some(c => c.close < f.low);
    if (f.type === 'BEARISH_FVG') return !after.some(c => c.close > f.high);
    return true;
  });

  // Engine-owned liquidity map: cluster confirmed swing pools, detect completed
  // wick-and-reclaim raids, and expose nearest external targets to Gemini.
  const swingPools = { highs: [], lows: [] };
  for (let i = 2; i < candles.length - 2; i++) {
    if (candles[i].high > candles[i-1].high && candles[i].high > candles[i-2].high && candles[i].high > candles[i+1].high && candles[i].high > candles[i+2].high) swingPools.highs.push({ index: i, price: candles[i].high });
    if (candles[i].low < candles[i-1].low && candles[i].low < candles[i-2].low && candles[i].low < candles[i+1].low && candles[i].low < candles[i+2].low) swingPools.lows.push({ index: i, price: candles[i].low });
  }
  const liquidityAnalysis = findLiquidity(candles, swingPools, 0.05, atr, locationPrice);
  const swept = liquidityAnalysis.swept ? `${liquidityAnalysis.swept} Sweep` : null;
  const liquiditySwept = liquidityAnalysis.liquiditySwept === true;
  const lastWickHigh = liquidityAnalysis.sweepDetail?.side === 'Buy-side' || liquidityAnalysis.swept === 'Buy-side';
  const lastWickLow = liquidityAnalysis.sweepDetail?.side === 'Sell-side' || liquidityAnalysis.swept === 'Sell-side';

  const bodies = candles.slice(-20).map(c => Math.abs(c.close - c.open));
  const avgBody = bodies.reduce((a, b) => a + b, 0) / Math.max(1, bodies.length);
  const lastBody = Math.abs(last.close - last.open);
  const bodyRatio = avgBody ? lastBody / avgBody : 0;
  const closePos = (last.high - last.low) ? (last.close - last.low) / (last.high - last.low) : 0.5;
  const isDisplacement = bodyRatio >= 1.5 && lastBody > atr * 0.7;

  // Primary decision path: mapped support/resistance + reaction. OB/BB/FVG are confluence,
  // never automatic entries. A touch/approach is not a trade; only a closed-candle rejection
  // at a mapped location can create a reversal candidate.
  const marketLocations = buildMarketLocations(candles, { price: locationPrice, tf, atr });
  const regime = runRegimeEngine({ candles1H: context.candles1H || (tf === '1H' ? candles : []), candles4H: context.candles4H || (tf === '4H' ? candles : []), candles1D: context.candles1D || (tf === '1D' ? candles : []) });
  const htfCandles = context.candlesSetup || context.candles4H || (tf === '4H' ? (context.candles1D || candles) : []);
  const htfTf = context.setupTf || (tf === '1H' ? '4H' : tf === '4H' ? '1D' : '1W');
  const setupMarketMap = htfCandles.length >= 20 ? buildMarketLocations(htfCandles, { price, tf: htfTf, atr: calcATR(htfCandles, 14) || atr }) : null;
  // The Engine's mandatory location reference is always its own 4H map.
  // Lower-timeframe candles are used only to evaluate interaction with those fixed 4H boundaries.
  const htfMarketMap = buildEngine4HZoneMap(context.candles4H || (tf === '4H' ? candles : []), candles, locationPrice, atr);
  const breakout = runBreakoutEngine({ candles, srZonesHTF: [...(marketLocations.supportResistance || []).filter(z => z.timeframe === '4H' || z.tf === '4H'), ...(context.srZonesHTF || [])] });
  // Engine trade qualification is anchored to its independently calculated 4H zones.
  // If 4H candles are unavailable, do not silently fall back to an entry-timeframe zone.
  const activeZone = htfMarketMap?.activeZone || null;
  const interaction = htfMarketMap?.interaction || { confirmed:false, direction:'Neutral', status:'WAITING', reason:'Engine 4H zone map unavailable; waiting for 4H candles.' };
  const entryLocation = marketLocations.activeZone || null;
  const entryLocationInteraction = marketLocations.interaction || { confirmed:false, direction:'Neutral', status:'WAITING' };
  // The Engine scores both its independent 4H map and the entry-timeframe map.
  // A nearby major S/R level must be visible in the analysis even before a candle
  // has completed a rejection; confirmation rules remain separate.
  const scoringLocation = activeZone || entryLocation;
  const locationInside = !!(scoringLocation && locationPrice >= Number(scoringLocation.low) && locationPrice <= Number(scoringLocation.high));
  const scoringInteraction = interaction.confirmed ? interaction : entryLocationInteraction;
  let direction = interaction.confirmed ? interaction.direction : (entryLocationInteraction.confirmed ? entryLocationInteraction.direction : 'Neutral');
  const breakoutEvent = breakout.events?.find(e => e.status === 'RETEST_HELD') || null;
  const failedBreakoutEvent = breakout.events?.find(e => e.type === 'FAILED_BREAKOUT' || e.type === 'FAILED_BREAKDOWN') || null;
  const failedBreakoutSide = failedBreakoutEvent?.direction || null;
  const breakoutSide = breakoutEvent?.type?.includes('BULLISH') ? 'Bullish' : breakoutEvent?.type?.includes('BEARISH') ? 'Bearish' : null;
  let trend = structureType === 'BOS_UP' ? 'Bullish' : structureType === 'BOS_DOWN' ? 'Bearish' : 'Neutral';

  const validOBs = liveOBs.filter(ob =>
    (direction === 'Bullish' && ob.type === 'DEMAND') ||
    (direction === 'Bearish' && ob.type === 'SUPPLY')
  );
  const nearestOB = validOBs.reduce((best, ob) => {
    if (!best) return ob;
    return Math.abs(price - ob.mid) < Math.abs(price - best.mid) ? ob : best;
  }, null);
  const obDistATR = nearestOB ? Math.abs(price - nearestOB.mid) / atr : null;
  const hasOBConfluence = !!(nearestOB && obDistATR <= 1.5);
  const hasFVG = liveFVGs.some(f =>
    (direction === 'Bullish' && f.type === 'BULLISH_FVG') ||
    (direction === 'Bearish' && f.type === 'BEARISH_FVG')
  );
  const htfBull = htfBias === 'Bullish' || htfBias === 'BUY';
  const htfBear = htfBias === 'Bearish' || htfBias === 'SELL';
  let htfAligned = (direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear);
  const opposingSR = marketLocations.supportResistance.find(z =>
    z.status !== 'BROKEN' && ((direction === 'Bullish' && z.type === 'RESISTANCE' && z.price > price) || (direction === 'Bearish' && z.type === 'SUPPORT' && z.price < price))
  ) || null;

  let breakdown = {};
  let score = 0;
  let grade = gradeFromScore100(score);

  const candleRange = Math.max(last.high - last.low, Number.EPSILON);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  // Rejection is based on wick dominance and close location, not candle colour
  // alone. This recognises a hammer/shooting-star style rejection even when
  // the candle body finishes marginally opposite its wick direction.
  const bullishReject = lowerWick / candleRange >= 0.30 && lowerWick >= Math.max(Math.abs(last.close - last.open) * 0.9, Number.EPSILON) && closePos >= 0.60;
  const bearishReject = upperWick / candleRange >= 0.30 && upperWick >= Math.max(Math.abs(last.close - last.open) * 0.9, Number.EPSILON) && closePos <= 0.40;
  const triggeredOB = liveOBs.find(z => z.type === 'DEMAND' && last.low <= z.high && last.close > z.mid && bullishReject)
    || liveOBs.find(z => z.type === 'SUPPLY' && last.high >= z.low && last.close < z.mid && bearishReject);
  const triggeredFVG = liveFVGs.find(z => z.type === 'BULLISH_FVG' && last.low <= z.high && last.close > z.mid && bullishReject)
    || liveFVGs.find(z => z.type === 'BEARISH_FVG' && last.high >= z.low && last.close < z.mid && bearishReject);
  const sweepSide = liquidityAnalysis.sweepReversal?.isReversal === true ? liquidityAnalysis.sweepReversal.direction : null;
  const scoringLocationSide = zoneDirection(scoringLocation);
  const locationCandleReaction = !!(locationInside && scoringLocationSide && (
    (scoringLocationSide === 'Bullish' && bullishReject) ||
    (scoringLocationSide === 'Bearish' && bearishReject)
  ));
  // A completed directional rejection at mapped major S/R is a first-class
  // Engine setup even when the map labels the level SUPPORT/RESISTANCE rather
  // than BULLISH/BEARISH_REACTION. A mere touch still does not set direction.
  const locationReactionConfirmed = !!(interaction.confirmed || entryLocationInteraction.confirmed || locationCandleReaction);
  const locationReactionDirection = locationCandleReaction ? scoringLocationSide : null;
  let setupCategory = locationReactionConfirmed ? 'SR_REACTION' : triggeredOB ? 'OB_REACTION' : triggeredFVG ? 'FVG_RETRACEMENT' : sweepSide ? 'LIQUIDITY_SWEEP_REVERSAL' : failedBreakoutEvent ? 'FAILED_BREAKOUT_REVERSAL' : breakoutEvent ? 'BREAKOUT_RETEST' : null;
  if (!interaction.confirmed && !entryLocationInteraction.confirmed) direction = locationReactionDirection || (triggeredOB ? (triggeredOB.type === 'DEMAND' ? 'Bullish' : 'Bearish') : triggeredFVG ? (triggeredFVG.type === 'BULLISH_FVG' ? 'Bullish' : 'Bearish') : (sweepSide || failedBreakoutSide || breakoutSide || 'Neutral'));
  // Directional context is scored only after an independent setup family has
  // established its side. The ten displayed factors below are the canonical 0-2
  // components and always add exactly to the Engine's 20-point score.
  htfAligned = (direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear);
  let structureAligned = (direction === 'Bullish' && structureType === 'BOS_UP') || (direction === 'Bearish' && structureType === 'BOS_DOWN');
  let entry = null, sl = null, tp1 = null, tp2 = null, rr = 0, entryModel = null;
  let triggerEvidence = null;
  // BOS/CHOCH adds optional score; it is never a prerequisite for an independently
  // triggered OB, FVG, sweep, or mapped S/R/reaction setup.
  if (locationReactionConfirmed && (scoringLocation || activeZone || entryLocation)) {
    const reactionZone = locationCandleReaction ? scoringLocation : interaction.confirmed ? activeZone : entryLocation;
    entry = price;
    const buffer = atr * 0.2;
    if (direction === 'Bullish') {
      sl = reactionZone.low - buffer;
      const risk = entry - sl;
      const target = opposingSR?.price && opposingSR.price > entry ? opposingSR.price : entry + risk * 2;
      tp1 = target;
      tp2 = entry + risk * 3;
      rr = risk > 0 ? (tp1 - entry) / risk : 0;
    } else if (direction === 'Bearish') {
      sl = reactionZone.high + buffer;
      const risk = sl - entry;
      const target = opposingSR?.price && opposingSR.price < entry ? opposingSR.price : entry - risk * 2;
      tp1 = target;
      tp2 = entry - risk * 3;
      rr = risk > 0 ? (entry - tp1) / risk : 0;
    }
    entryModel = (interaction.confirmed ? interaction : entryLocationInteraction).status === 'BREAKOUT_RETEST_CONFIRMED'
      ? 'Support/Resistance Breakout Retest'
      : (reactionZone.type === 'BULLISH_REACTION' || reactionZone.type === 'BEARISH_REACTION' ? 'Reaction Zone Rejection' : 'Support/Resistance Rejection');
    if (!(rr > 1)) { entry = null; sl = null; tp1 = null; tp2 = null; rr = 0; entryModel = null; }
  }
  if (!interaction.confirmed && setupCategory) {
    const zone = triggeredOB || triggeredFVG || (sweepSide ? { low: last.low, high: last.high } : (breakoutEvent?.level ?? failedBreakoutEvent?.level) != null ? { low: (breakoutEvent?.level ?? failedBreakoutEvent.level) - atr * 0.1, high: (breakoutEvent?.level ?? failedBreakoutEvent.level) + atr * 0.1, id: `BR-${breakoutEvent?.level ?? failedBreakoutEvent.level}` } : null);
    if (zone && direction !== 'Neutral') {
      entry = last.close;
      const buffer = atr * 0.2;
      sl = direction === 'Bullish' ? Number(zone.low) - buffer : Number(zone.high) + buffer;
      const risk = direction === 'Bullish' ? entry - sl : sl - entry;
      tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
      tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
      rr = risk > 0 ? 2 : 0;
      entryModel = setupCategory;
      triggerEvidence = { category: setupCategory, candleTime: last.time ?? null, closedCandleRejection: !!(triggeredOB || triggeredFVG || sweepSide), breakoutRetest: !!breakoutEvent, failedBreakout: !!failedBreakoutEvent, zoneId: zone.id || null };
      if (!(risk > 0 && rr > 1)) { entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null; }
    }
  }

  htfAligned = (direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear);
  const opportunityMap = detectOpportunityFamilies({
    candles, reactionZones: htfMarketMap?.reactionZones || marketLocations.reactionZones || [],
    orderBlocks, liveOrderBlocks: liveOBs, fairValueGaps: fvgs, liveFvgs: liveFVGs,
    breakout, regime, structure: { type: structureType, bias: trend }, liquidity: liquidityAnalysis,
    atr, htfBias, reactionConfirmed: locationReactionConfirmed,
    reactionDirection: locationReactionDirection || direction, sweepSide, triggeredOB, triggeredFVG,
    failedBreakoutEvent, breakoutEvent, displacement: isDisplacement,
  });
  // Trend continuation is a distinct setup family: it requires an established
  // directional regime, an Engine-owned fresh OB/FVG pullback and a completed
  // candle resuming the trend. A trend label alone never creates an entry.
  const continuation = opportunityMap.candidates.find(c => c.family === 'TREND_CONTINUATION' && c.state === 'CONFIRMED');
  // Build a separate, independently validated Engine candidate for EVERY
  // confirmed family. Do not collapse the six-family map to its first result.
  // These are analysis candidates only; Gemini and Hybrid/risk gates still apply.
  const confirmedSetupCandidates = opportunityMap.candidates
    .filter(c => c.state === 'CONFIRMED' && c.triggerConfirmed === true && c.owner === 'SMC_ENGINE')
    .map(c => {
      const band = c.location;
      const side = c.side;
      const candidateEntry = Number(last.close);
      const validBand = band && Number.isFinite(Number(band.low)) && Number.isFinite(Number(band.high)) && Number(band.high) > Number(band.low);
      const stop = validBand ? (side === 'Bullish' ? Number(band.low) - atr * 0.2 : Number(band.high) + atr * 0.2) : null;
      const risk = stop == null ? null : (side === 'Bullish' ? candidateEntry - stop : stop - candidateEntry);
      const validGeometry = validBand && ['Bullish','Bearish'].includes(side) && Number.isFinite(candidateEntry) && Number.isFinite(risk) && risk > 0 && (side === 'Bullish' ? candidateEntry > Number(band.high) - (Number(band.high)-Number(band.low)) : candidateEntry < Number(band.low) + (Number(band.high)-Number(band.low)));
      const candidateTarget = validGeometry ? (side === 'Bullish' ? candidateEntry + risk * 2 : candidateEntry - risk * 2) : null;
      return {
        id: c.id, family: c.family, side, state: validGeometry ? 'CONFIRMED_CANDIDATE' : 'CONFIRMED_SETUP_INVALID_GEOMETRY',
        triggerConfirmed: true, owner: 'SMC_ENGINE', location: band ? { ...band } : null,
        entry: validGeometry ? candidateEntry : null, sl: validGeometry ? stop : null,
        tp1: validGeometry ? candidateTarget : null, tp2: validGeometry ? (side === 'Bullish' ? candidateEntry + risk * 3 : candidateEntry - risk * 3) : null,
        rr: validGeometry ? 2 : null, geometryValid: !!validGeometry,
        evidence: [...(c.evidence || []), ...(validGeometry ? ['Engine-derived entry, invalidation and 2R target geometry validated'] : ['No valid Engine-owned band or positive directional stop geometry; not eligible for promotion'])],
        timeframe: band?.timeframe || 'ENTRY',
      };
    });
  // If the legacy setup classifier did not select a model, promote the first
  // independently CONFIRMED six-family result with a real Engine-owned band.
  // WATCHING/NOT_PRESENT observations remain visible but cannot create entries.
  const confirmedLocatedOpportunity = opportunityMap.candidates.find(c =>
    c.state === 'CONFIRMED' && c.triggerConfirmed === true && c.owner === 'SMC_ENGINE' &&
    c.location && Number.isFinite(Number(c.location.low)) && Number.isFinite(Number(c.location.high)) &&
    Number(c.location.high) > Number(c.location.low) && ['Bullish','Bearish'].includes(c.side)
  );
  if (!setupCategory && confirmedLocatedOpportunity) {
    setupCategory = confirmedLocatedOpportunity.family;
    direction = confirmedLocatedOpportunity.side;
    const zone = confirmedLocatedOpportunity.location;
    entry = Number(last.close);
    const buffer = atr * 0.2;
    sl = direction === 'Bullish' ? Number(zone.low) - buffer : Number(zone.high) + buffer;
    const risk = direction === 'Bullish' ? entry - sl : sl - entry;
    tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
    tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
    rr = risk > 0 ? 2 : 0;
    entryModel = setupCategory;
    triggerEvidence = { category: setupCategory, candleTime: last.time ?? null, completedCandle: true, locationId: zone.id || confirmedLocatedOpportunity.id, locationType: zone.type || setupCategory, opportunityId: confirmedLocatedOpportunity.id, opportunityEvidence: confirmedLocatedOpportunity.evidence || [] };
    if (!(risk > 0 && rr > 1)) { entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null; triggerEvidence = null; }
  }

  htfAligned = (direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear);
  structureAligned = (direction === 'Bullish' && structureType === 'BOS_UP') || (direction === 'Bearish' && structureType === 'BOS_DOWN');
  const alignedRegime = (regime.regime === 'TRENDING_BULLISH' && direction === 'Bullish') || (regime.regime === 'TRENDING_BEARISH' && direction === 'Bearish');
  const directionalCandle = direction === 'Bullish' ? bullishReject : direction === 'Bearish' ? bearishReject : false;
  const activeLocationQuality = scoringLocation && ['REJECTED','TESTING','APPROACHING','DEVELOPING_CANDIDATE','BREAKOUT_RETEST_CONFIRMED'].includes(String(scoringLocation.status).toUpperCase());
  const locationStrong = ['STRONG','MEDIUM'].includes(String(scoringLocation?.strength || '').toUpperCase());
  const opposingDistance = opposingSR && Number.isFinite(Number(opposingSR.price)) ? Math.abs(Number(opposingSR.price) - price) : null;
  const riskForScore = entry != null && sl != null ? Math.abs(entry - sl) : 0;
  const targetSpacePoints = opposingDistance == null ? 1 : (riskForScore > 0 && opposingDistance >= riskForScore * 2 ? 2 : 0);
  breakdown = {
    htfContext: Math.min(2, (htfAligned ? 1 : 0) + (alignedRegime ? 1 : 0)),
    srLocation: (locationReactionConfirmed || (locationInside && locationStrong) || triggeredOB || triggeredFVG || continuation) ? 2 : activeLocationQuality || locationInside || breakoutEvent || failedBreakoutEvent ? 1 : 0,
    structure: structureAligned ? 2 : ['BOS_UP','BOS_DOWN'].includes(structureType) ? 1 : 0,
    liquidity: liquiditySwept ? 2 : 0,
    obFvg: (triggeredOB || triggeredFVG) ? 2 : (hasOBConfluence || hasFVG) ? 1 : 0,
    displacement: isDisplacement ? 2 : bodyRatio >= 1.2 ? 1 : 0,
    candleConfirmation: locationReactionConfirmed || interaction.confirmed ? 2 : directionalCandle ? 1 : 0,
    ltfConfirmation: (triggerEvidence || interaction.confirmed || breakoutEvent || failedBreakoutEvent) ? 2 : activeZone && activeZone.status === 'TESTING' ? 1 : 0,
    targetSpace: targetSpacePoints,
    rrQuality: rr >= 2 ? 2 : rr >= 1.5 ? 1.5 : rr > 1 ? 1 : 0,
  };
  breakdown = Object.fromEntries(Object.entries(breakdown).map(([key, value]) => [key, value * 5]));
  score = Object.values(breakdown).reduce((a, b) => a + b, 0);
  grade = gradeFromScore100(score);

  // Mandatory HTF location gate: for 1H entries the 4H map is authoritative.
  // A direction-aligned Engine location OR a strictly validated independent setup may pass;
  // a trend label or unconfirmed candidate never bypasses the higher-timeframe check.
  const htfLocationGate = evaluateHTFLocationGate({
    htfMarketMap,
    side: direction,
    score,
    sweepReversal: !!sweepSide,
    displacement: !!isDisplacement,
    independentSetup: {
      family: setupCategory, side: direction,
      triggerConfirmed: !!triggerEvidence || !!breakoutEvent || !!failedBreakoutEvent,
      completedCandle: !!(triggerEvidence?.completedCandle || triggerEvidence?.candleTime != null || last?.complete === true || last?.closed === true),
      hasEngineLocation: !!(triggeredOB || triggeredFVG || continuation?.location || confirmedLocatedOpportunity?.location || breakoutEvent || failedBreakoutEvent),
      higherTimeframeAligned: !!htfAligned,
      displacement: !!isDisplacement || !!confirmedLocatedOpportunity?.evidence?.some(e => /displacement/i.test(String(e))),
    },
  });
  if (entry != null && !htfLocationGate.allowed) {
    entry = sl = tp1 = tp2 = null;
    rr = 0;
    entryModel = null;
    triggerEvidence = null;
  }

  // V2 opportunity map: preserve independent evidence for several setup families.
  // These are candidates/watch states, not extra confirmed trades. A setup still needs
  // a completed-candle trigger, structural invalidation and valid reward/risk geometry (>1R).
  const candidateModels = [
    { model: 'LIQUIDITY_SWEEP_REVERSAL', side: lastWickLow && bullishReject ? 'BUY' : lastWickHigh && bearishReject ? 'SELL' : null, evidence: [lastWickLow ? 'Sell-side liquidity swept' : lastWickHigh ? 'Buy-side liquidity swept' : null, bullishReject || bearishReject ? 'Rejection candle closed' : null].filter(Boolean), state: (lastWickLow && bullishReject) || (lastWickHigh && bearishReject) ? 'TESTING' : (liquiditySwept ? 'WATCHING' : 'NOT_PRESENT') },
    { model: 'OB_REACTION', side: bullishReject && liveOBs.some(z => z.type === 'DEMAND' && last.low <= z.high && last.low >= z.low - atr * .15) ? 'BUY' : bearishReject && liveOBs.some(z => z.type === 'SUPPLY' && last.high >= z.low && last.high <= z.high + atr * .15) ? 'SELL' : null, evidence: ['Unmitigated directional order block', bullishReject || bearishReject ? 'Rejection candle' : null].filter(Boolean), state: liveOBs.some(z => (z.type === 'DEMAND' && last.low <= z.high && last.low >= z.low - atr * .15) || (z.type === 'SUPPLY' && last.high >= z.low && last.high <= z.high + atr * .15)) ? ((bullishReject || bearishReject) ? 'TESTING' : 'WATCHING') : 'NOT_PRESENT' },
    { model: 'FVG_RETRACEMENT', side: liveFVGs.some(z => z.type === 'BULLISH_FVG' && last.low <= z.high && last.close >= z.low) && bullishReject ? 'BUY' : liveFVGs.some(z => z.type === 'BEARISH_FVG' && last.high >= z.low && last.close <= z.high) && bearishReject ? 'SELL' : null, evidence: ['Unmitigated directional fair-value gap', bullishReject || bearishReject ? 'Rejection candle' : null].filter(Boolean), state: liveFVGs.some(z => (z.type === 'BULLISH_FVG' && last.low <= z.high && last.close >= z.low) || (z.type === 'BEARISH_FVG' && last.high >= z.low && last.close <= z.high)) ? (bullishReject || bearishReject ? 'TESTING' : 'WATCHING') : 'NOT_PRESENT' },
    { model: 'SR_REJECTION_BREAKOUT_RETEST', side: locationReactionConfirmed ? (direction === 'Bullish' ? 'BUY' : direction === 'Bearish' ? 'SELL' : null) : null, evidence: [scoringLocation ? `Mapped ${scoringLocation.type || 'support/resistance'} location (${scoringLocation.status})` : null, locationReactionConfirmed ? 'Completed-candle location reaction' : null].filter(Boolean), state: locationReactionConfirmed ? 'TESTING' : scoringLocation ? 'WATCHING' : 'NOT_PRESENT' },
    { model: 'BREAKOUT_RETEST', side: breakoutSide === 'Bullish' ? 'BUY' : breakoutSide === 'Bearish' ? 'SELL' : null, evidence: breakoutEvent ? [breakoutEvent.type, breakoutEvent.note || breakoutEvent.status] : [], state: breakoutEvent ? 'TESTING' : 'NOT_PRESENT' },
    { model: 'FAILED_BREAKOUT_REVERSAL', side: failedBreakoutSide === 'BULLISH' ? 'BUY' : failedBreakoutSide === 'BEARISH' ? 'SELL' : null, evidence: failedBreakoutEvent ? [failedBreakoutEvent.type, 'Directional candle closed back inside the prior range'] : [], state: failedBreakoutEvent ? 'TESTING' : 'NOT_PRESENT' },
  ];
  // The full six-family opportunity map is exposed for the scanner, chart and
  // Hybrid layer. Candidate states never imply a trade by themselves.
  candidateModels.push(...opportunityMap.candidates.map(c => ({ model: c.family, side: c.side === 'Bullish' ? 'BUY' : c.side === 'Bearish' ? 'SELL' : null, evidence: c.evidence, state: c.state === 'CONFIRMED' ? 'TESTING' : c.state === 'WATCHING' ? 'WATCHING' : 'NOT_PRESENT', locationId: c.locationId, triggerConfirmed: c.triggerConfirmed })));
  const candidateCount = candidateModels.filter(c => c.state !== 'NOT_PRESENT').length;
  const rejectionDiagnostics = {
    candlesAvailable: candles.length, activeLocation: !!scoringLocation, locationInteraction: !!(interaction.confirmed || entryLocationInteraction.confirmed), entryTimeframeLocation: entryLocation?.type || null, entryTimeframeLocationStatus: entryLocation?.status || null, scoredLocation: scoringLocation?.type || null,
    regime: regime.regime, volatility: regime.volatility, breakoutEvents: breakout.events?.length || 0, htfMapAvailable: !!htfMarketMap, htfMapTimeframe: htfMarketMap?.timeframe || htfMarketMap?.tf || null, htfBullishZoneAvailable: !!htfMarketMap?.bullishZone, htfBearishZoneAvailable: !!htfMarketMap?.bearishZone, htfActiveLocation: htfMarketMap?.activeZone?.type || null, htfLocationAllowed: htfLocationGate.allowed,
    liquiditySweep: !!liquiditySwept, displacement: !!isDisplacement, alignedOB: !!nearestOB,
    directionalFVG: !!hasFVG, htfAligned: !!htfAligned, candidateModels: candidateCount, opportunityFamilies: opportunityMap.candidates.map(c => ({ family: c.family, state: c.state, side: c.side })),
    entryGeometryValid: !!(entry != null && sl != null && tp1 != null && rr > 1),
    rejectedAt: entry == null ? (!htfLocationGate.allowed ? 'WAITING_FOR_4H_LOCATION' : setupCategory && score < 75 ? 'SCORE_BELOW_THRESHOLD' : !activeZone && !setupCategory ? 'NO_QUALIFYING_SETUP_LOCATION_OR_TRIGGER' : !locationReactionConfirmed && !setupCategory ? 'WAITING_FOR_LOCATION_REACTION_OR_INDEPENDENT_TRIGGER' : 'RISK_REWARD_OR_GEOMETRY') : null,
    releaseGateSnapshot: { score: { value: score, max: 100, minimum: 75, passed: score >= 75 }, riskReward: { value: rr || null, minimumExclusive: 1, passed: Number.isFinite(rr) && rr > 1 }, htfLocation: { passed: !!htfLocationGate.allowed, reason: htfLocationGate.reason }, geometry: { entry: entry ?? null, sl: sl ?? null, tp1: tp1 ?? null, passed: !!(entry != null && sl != null && tp1 != null && rr > 1) }, trigger: { confirmed: !!(locationReactionConfirmed || triggerEvidence), category: triggerEvidence?.category || setupCategory || null } },
    locationCandleReaction, locationReactionConfirmed, scoringLocationType: scoringLocation?.type || null, scoringLocationStatus: scoringLocation?.status || null,
  };
  const preparationDirection = !locationReactionConfirmed && scoringLocation && ['TESTING','APPROACHING','DEVELOPING_CANDIDATE'].includes(String(scoringLocation.status).toUpperCase()) ? zoneDirection(scoringLocation) : null;
  const preparationState = preparationDirection ? `PREPARING_${preparationDirection.toUpperCase()}` : locationReactionConfirmed ? `REACTION_${direction.toUpperCase()}` : 'WAITING';
  const reason = score >= 75 && entry != null
    ? `SMC engine candidate: ${structureType} ${direction} • Score ${score}/100 • ${entryModel} • Entry ${entry?.toFixed(2) ?? '—'} — The SMC engine evaluates its own setup.`
    : preparationDirection ? `Engine: ${structureType} • ${preparationState} at ${scoringLocation.name || scoringLocation.type} (${scoringLocation.low}-${scoringLocation.high}) • waiting for a completed-candle ${preparationDirection.toLowerCase()} reaction/trigger. Score ${score}/100; no trade entry yet.`
    : `Engine: ${structureType} ${direction} • Score ${score}/100 • ${candidateCount} setup model(s) under observation — ${rejectionDiagnostics.rejectedAt}.`;

  const classification = entry != null && score >= 90 ? 'EXCEPTIONAL' : entry != null && score >= 75 ? 'STRONG' : candidateCount > 0 ? (score >= 50 ? 'DEVELOPING' : 'NOT_READY') : 'NOT_READY';
  const decision = entry != null && score >= 75 && htfLocationGate.allowed ? (direction === 'Bullish' ? 'BUY' : direction === 'Bearish' ? 'SELL' : 'WAIT') : 'WAIT';
  const keyZones = [
    ...(marketLocations.supportResistance || []).slice(0, 8),
    ...(marketLocations.reactionZones || []).slice(0, 8),
    ...liveOBs.slice(0, 6), ...liveFVGs.slice(-6),
  ];
  const analysis = {
    marketBias: direction === 'Neutral' ? trend : direction,
    structure: structureType,
    currentPrice: price,
    keyZones,
    setup: setupCategory || candidateModels.find(c => c.state !== 'NOT_PRESENT')?.model || null,
    confirmation: {
      observed: [locationReactionConfirmed && 'Closed-candle reaction at mapped major S/R or reaction zone', liquiditySwept && 'Liquidity sweep', isDisplacement && 'Displacement', breakoutEvent && 'Breakout retest held', failedBreakoutEvent && 'Failed breakout'].filter(Boolean),
      missing: [!locationReactionConfirmed && 'No confirmed reaction at mapped location', !liquiditySwept && 'No current-candle liquidity sweep', !isDisplacement && 'No qualifying displacement', !htfMarketMap && 'Higher-timeframe map unavailable', !htfAligned && 'Higher-timeframe directional alignment not established'].filter(Boolean),
      htfLocation: htfLocationGate.reason,
    },
    score: { total: score, max: 100, grade, meaning: 'Directional confluence only; not an executable-trade or confirmation score.', breakdown },
    executionReadiness: {
      ready: !!(entry != null && sl != null && tp1 != null && rr > 1 && htfLocationGate.allowed && (locationReactionConfirmed || triggerEvidence)),
      status: entry != null && sl != null && tp1 != null && rr > 1 && htfLocationGate.allowed ? 'ENGINE_CANDIDATE_AWAITING_RELEASE_VALIDATION' : 'WAITING',
      missing: [!activeZone && !setupCategory ? 'No qualifying entry location or independent setup trigger' : null, !locationReactionConfirmed && !triggerEvidence ? 'No completed-candle reaction/trigger' : null, !htfLocationGate.allowed ? htfLocationGate.reason : null, !(entry != null && sl != null && tp1 != null) ? 'Entry/SL/TP geometry not established' : null, rr > 0 && rr <= 1 ? 'Risk/reward must be greater than 1R' : null].filter(Boolean),
    },
    opportunityMap,
    classification, decision,
    entry: entry ?? null, sl: sl ?? null, tp1: tp1 ?? null, tp2: tp2 ?? null,
    riskReward: rr || null,
    invalidation: sl ?? null,
    rationale: reason,
  };

  return {
    symbol, tf, entryTf: tf, setupTf: tf === '1H' ? '4H' : tf === '4H' ? '1D' : tf === '1D' ? '1W' : '1W',
    price, direction, trend, bias: direction, analysis,
    status: 'TESTING', validatedStatus: 'TESTING',
    noTrade: entry == null || score < 75,
    structure: { type: structureType, label: structureType, bias: direction, valid: structureType === 'BOS_UP' || structureType === 'BOS_DOWN' },
    liquidity: { ...liquidityAnalysis, swept, liquiditySwept, sweepReversal: liquidityAnalysis.sweepReversal || { isReversal: false } },
    orderBlocks: liveOBs.slice(0, 10),
    marketLocations,
    reactionZones: marketLocations.reactionZones,
    reactionEvent: locationCandleReaction ? { status: 'REACTION_CONFIRMED', direction, confirmed: true, zoneId: scoringLocation?.id || null, reason: 'Engine independently detected a completed directional rejection candle inside its mapped major support/resistance or reaction zone.' } : interaction,
    reactionConfirmed: !!locationReactionConfirmed,
    breakers: [],
    fvgs: liveFVGs.slice(-5),
    srZones: [
      { price: hi.price, type: 'RESISTANCE', touches: 1, strength: 'Medium', tf, source: 'SWING_HIGH' },
      { price: lo.price, type: 'SUPPORT', touches: 1, strength: 'Medium', tf, source: 'SWING_LOW' },
    ],
    srZonesHTF: [
      { price: hi.price, type: 'RESISTANCE', touches: 1, strength: 'Medium', tf, source: 'SWING_HIGH' },
      { price: lo.price, type: 'SUPPORT', touches: 1, strength: 'Medium', tf, source: 'SWING_LOW' },
    ],
    entry, sl, tp1, tp2, rr, invalidation: sl,
    score: { total: score, grade, label: `SMC engine score ${score}/100`, breakdown }, grade,
    score100: score, scoreBreakdown: breakdown,
    candidateModels, opportunityMap, confirmedSetupCandidates, rejectionDiagnostics, regime, breakout, htfMarketMap, engine4HZoneMap: htfMarketMap?.owner === 'SMC_ENGINE' ? htfMarketMap : null, setupMarketMap, htfLocationGate, primaryHTFZone: htfMarketMap?.activeZone || null, classification, decision, lifecycleState: entry != null && score >= 75 ? 'CONFIRMED_CANDIDATE' : interaction.confirmed ? 'WAITING_CONFIRMATION' : activeZone || candidateCount ? 'TESTING' : 'SCANNING',
    reason, explanation: reason,
    entryModel, setupCategory, triggerConfirmed: !!triggerEvidence || !!locationReactionConfirmed || breakoutEvent?.status === 'RETEST_HELD' || !!failedBreakoutEvent, triggerEvidence: triggerEvidence || (locationCandleReaction ? { category: 'SR_REACTION', candleTime: last.time ?? null, closedCandleRejection: true, zoneId: scoringLocation?.id || null, locationType: scoringLocation?.type || null } : breakoutEvent ? { category: 'BREAKOUT_RETEST', event: breakoutEvent, candleTime: last.time ?? null } : failedBreakoutEvent ? { category: 'FAILED_BREAKOUT_REVERSAL', event: failedBreakoutEvent, candleTime: last.time ?? null } : null),
    activeZone: scoringLocation,
    htfActiveZone: activeZone,
    preparationState, preparationDirection, locationPrice,
    entryTimeframeActiveZone: entryLocation,
    zoneSource: 'SMC-ENGINE',
    displacement: { isDisplacement, bodyRatio: +bodyRatio.toFixed(2) },
    atr,
  };
}
export default runSMCEngine;
export const runEngine = runSMCEngine;
export const runSMC = runSMCEngine;
export const analyzeSMC = runSMCEngine;
