import { buildMarketLocations } from './marketLocations.js';
import { runRegimeEngine } from './regime.js';
import { buildAdvancedLiquidity, detectBreakerBlocks } from './institutionalIntelligence.js';
import { scoreInstitutionalSetup, scoreMarketContext } from './scoring.js';
import { normalizeDirection, isDirectionAligned } from './direction.js';
// V7 deterministic SMC trader. Its own signal qualification is evaluated independently from Gemini.
// Engine now SCORES (0-20) + proposes entry/SL/TP + entryModel. It can NEVER send CONFIRMED.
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
function gradeFrom20(s) {
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
}


export function findNearestDirectionalTarget(direction, price, liquidityTarget = null, opposingSR = null) {
  const normalized = normalizeDirection(direction);
  const bullish = normalized === 'BULLISH';
  const bearish = normalized === 'BEARISH';
  if (!bullish && !bearish) return null;
  const candidates = [liquidityTarget?.price, opposingSR?.price].map(Number)
    .filter(value => Number.isFinite(value) && (bullish ? value > Number(price) : value < Number(price)));
  return candidates.sort((a, b) => Math.abs(a - Number(price)) - Math.abs(b - Number(price)))[0] ?? null;
}

export function hasHigherTimeframeInstitutionalReaction({ zones = [], candle, direction, bullishReject = false, bearishReject = false } = {}) {
  if (!Array.isArray(zones) || !candle || !['Bullish', 'Bearish'].includes(direction)) return false;
  return zones.some(zone => {
    const matchingDirection = String(zone.direction || '').toLowerCase() === direction.toLowerCase();
    const low = Number(zone.low), high = Number(zone.high);
    if (!Number.isFinite(low) || !Number.isFinite(high)) return false;
    const touched = Number(candle.low) <= high && Number(candle.high) >= low;
    const midpoint = Number(zone.midpoint ?? zone.mid ?? zone.price ?? ((low + high) / 2));
    const confirmedReject = direction === 'Bullish'
      ? bullishReject && Number(candle.close) > midpoint
      : bearishReject && Number(candle.close) < midpoint;
    return matchingDirection && touched && confirmedReject && zone.mitigated !== true && zone.invalidated !== true;
  });
}

export function runSMCEngine(candles = [], symbol = 'XAUUSD', htfBias = 'Neutral', tf = '1H', context = {}) {
  if (!candles?.length) {
    return {
      symbol, tf, entryTf: tf, setupTf: '4H',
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
  const breakers = detectBreakerBlocks(candles, orderBlocks, atr);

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

  const lastWickHigh = last.high > hi.price && last.close < hi.price;
  const lastWickLow = last.low < lo.price && last.close > lo.price;
  const advancedLiquidity = buildAdvancedLiquidity(candles, atr, context?.previousLevels || {});
  const liquiditySwept = !!advancedLiquidity.sweepDetail || lastWickHigh || lastWickLow;
  const swept = advancedLiquidity.sweepDetail
    ? `${advancedLiquidity.sweepDetail.side === 'BUY_SIDE' ? 'Buy-side' : 'Sell-side'} Sweep`
    : lastWickHigh ? 'Buy-side Sweep' : lastWickLow ? 'Sell-side Sweep' : null;
  const regime = runRegimeEngine({ candles1H: candles, candles4H: context?.candles4H?.length ? context.candles4H : candles, candles1D: context?.candles1D || [] });
  const htfDirection = normalizeDirection(htfBias);
  const htfBullish = htfDirection === 'BULLISH';
  const htfBearish = htfDirection === 'BEARISH';

  const bodies = candles.slice(-20).map(c => Math.abs(c.close - c.open));
  const avgBody = bodies.reduce((a, b) => a + b, 0) / Math.max(1, bodies.length);
  const lastBody = Math.abs(last.close - last.open);
  const bodyRatio = avgBody ? lastBody / avgBody : 0;
  const closePos = (last.high - last.low) ? (last.close - last.low) / (last.high - last.low) : 0.5;
  const isDisplacement = bodyRatio >= 1.5 && lastBody > atr * 0.7;

  // Primary decision path: mapped support/resistance + reaction. OB/BB/FVG are confluence,
  // never automatic entries. A touch/approach is not a trade; only a closed-candle rejection
  // at a mapped location can create a reversal candidate.
  const marketLocations = buildMarketLocations(candles, { symbol, price, tf, atr });
  const activeZone = marketLocations.activeZone;
  const interaction = marketLocations.interaction || { confirmed:false, direction:'Neutral', status:'WAITING' };
  let direction = interaction.confirmed ? interaction.direction : 'Neutral';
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
  const htfAligned = isDirectionAligned(direction, htfBias);
  const opposingSR = marketLocations.supportResistance.find(z =>
    z.status !== 'BROKEN' && ((direction === 'Bullish' && z.type === 'RESISTANCE' && z.price > price) || (direction === 'Bearish' && z.type === 'SUPPORT' && z.price < price))
  ) || null;

  const breakdown = {
    reactionLocation: interaction.confirmed ? 4 : 0,
    structure: ['BOS_UP','BOS_DOWN'].includes(structureType) ? 3 : 0,
    liquidity: liquiditySwept ? 2 : 0,
    displacement: isDisplacement ? 3 : (bodyRatio > 1.2 ? 1 : 0),
    orderBlock: hasOBConfluence ? 2 : 0,
    fvg: hasFVG ? 2 : 0,
    htf: htfAligned ? 2 : 0,
    supportResistance: activeZone ? 2 : 0,
  };
  let score = Object.values(breakdown).reduce((a,b)=>a+b,0);
  score = Math.max(0, Math.min(20, score));
  let grade = gradeFrom20(score);

  const candleRange = Math.max(last.high - last.low, Number.EPSILON);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  const bullishReject = last.close > last.open && lowerWick / candleRange >= 0.35;
  const bearishReject = last.close < last.open && upperWick / candleRange >= 0.35;
  const triggeredOB = liveOBs.find(z => z.type === 'DEMAND' && last.low <= z.high && last.close > z.mid && bullishReject)
    || liveOBs.find(z => z.type === 'SUPPLY' && last.high >= z.low && last.close < z.mid && bearishReject);
  const triggeredFVG = liveFVGs.find(z => z.type === 'BULLISH_FVG' && last.low <= z.high && last.close > z.mid && bullishReject)
    || liveFVGs.find(z => z.type === 'BEARISH_FVG' && last.high >= z.low && last.close < z.mid && bearishReject);
  const activeBreakers = breakers.filter(z => z.status === 'RETESTED' && !z.invalidated && z.mitigationStatus !== 'FULLY_MITIGATED' && z.retestFresh);
  const triggeredBreaker = activeBreakers.find(z => z.type === 'BULLISH_BREAKER' && last.low <= z.high && last.close > z.mid && bullishReject)
    || activeBreakers.find(z => z.type === 'BEARISH_BREAKER' && last.high >= z.low && last.close < z.mid && bearishReject);
  const sweepSide = advancedLiquidity.sweepDetail?.side === 'SELL_SIDE' && bullishReject ? 'Bullish' : advancedLiquidity.sweepDetail?.side === 'BUY_SIDE' && bearishReject ? 'Bearish' : (lastWickLow && bullishReject ? 'Bullish' : lastWickHigh && bearishReject ? 'Bearish' : null);
  let setupCategory = interaction.confirmed ? 'SR_REACTION' : triggeredBreaker ? 'BREAKER_BLOCK_RETEST' : triggeredOB ? 'OB_REACTION' : triggeredFVG ? 'FVG_RETRACEMENT' : sweepSide ? 'LIQUIDITY_SWEEP_REVERSAL' : null;
  if (!interaction.confirmed) direction = triggeredBreaker ? (triggeredBreaker.type === 'BULLISH_BREAKER' ? 'Bullish' : 'Bearish') : triggeredOB ? (triggeredOB.type === 'DEMAND' ? 'Bullish' : 'Bearish') : triggeredFVG ? (triggeredFVG.type === 'BULLISH_FVG' ? 'Bullish' : 'Bearish') : (sweepSide || 'Neutral');
  const liquidityTarget = direction === 'Bullish' ? advancedLiquidity.targetAbove : direction === 'Bearish' ? advancedLiquidity.targetBelow : null;
  const directionalOpposingSR = marketLocations.supportResistance.find(z => z.status !== 'BROKEN' && (
    (direction === 'Bullish' && z.type === 'RESISTANCE' && z.price > price) ||
    (direction === 'Bearish' && z.type === 'SUPPORT' && z.price < price)
  )) || null;
  const nearestDirectionalTarget = findNearestDirectionalTarget(direction, price, liquidityTarget, directionalOpposingSR);
  if (setupCategory && !interaction.confirmed) {
    if (triggeredBreaker) breakdown.orderBlock = 3;
    breakdown.orderBlock = triggeredOB ? 3 : breakdown.orderBlock;
    breakdown.fvg = triggeredFVG ? 3 : breakdown.fvg;
    breakdown.liquidity = sweepSide ? 3 : breakdown.liquidity;
    breakdown.reactionLocation = 0;
    score = Math.min(20, Object.values(breakdown).reduce((a,b)=>a+b,0));
  }
  let entry = null, sl = null, tp1 = null, tp2 = null, rr = 0, entryModel = null;
  let triggerEvidence = null;
  // BOS/CHOCH adds optional score; it is never a prerequisite for an independently
  // triggered OB, FVG, sweep, or mapped S/R/reaction setup.
  if (interaction.confirmed && activeZone && score >= 12) {
    entry = price;
    const buffer = atr * 0.2;
    if (direction === 'Bullish') {
      sl = activeZone.low - buffer;
      const risk = entry - sl;
      const target = nearestDirectionalTarget ?? entry + risk * 2;
      tp1 = target;
      tp2 = Math.max(entry + risk * 3, target + risk);
      rr = risk > 0 ? (tp1 - entry) / risk : 0;
    } else if (direction === 'Bearish') {
      sl = activeZone.high + buffer;
      const risk = sl - entry;
      const target = nearestDirectionalTarget ?? entry - risk * 2;
      tp1 = target;
      tp2 = Math.min(entry - risk * 3, target - risk);
      rr = risk > 0 ? (entry - tp1) / risk : 0;
    }
    entryModel = interaction.status === 'BREAKOUT_RETEST_CONFIRMED'
      ? 'Support/Resistance Breakout Retest'
      : (activeZone.type === 'BULLISH_REACTION' || activeZone.type === 'BEARISH_REACTION' ? 'Reaction Zone Rejection' : 'Support/Resistance Rejection');
    if (!(rr >= 2)) { entry = null; sl = null; tp1 = null; tp2 = null; rr = 0; entryModel = null; }
  }
  if (!interaction.confirmed && setupCategory && score >= 12) {
    const zone = triggeredBreaker || triggeredOB || triggeredFVG || (sweepSide ? { low: last.low, high: last.high } : null);
    if (zone && direction !== 'Neutral') {
      entry = last.close;
      const buffer = atr * 0.2;
      sl = direction === 'Bullish' ? Number(zone.low) - buffer : Number(zone.high) + buffer;
      const risk = direction === 'Bullish' ? entry - sl : sl - entry;
      tp1 = nearestDirectionalTarget ?? (direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2);
      tp2 = direction === 'Bullish' ? Math.max(entry + risk * 3, tp1 + risk) : Math.min(entry - risk * 3, tp1 - risk);
      rr = risk > 0 ? 2 : 0;
      entryModel = setupCategory;
      triggerEvidence = { category: setupCategory, candleTime: last.time ?? null, closedCandleRejection: true, zoneId: zone.id || null };
      if (!(risk > 0 && rr >= 2)) { entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null; }
    }
  }

  const legacyHeuristicScore = score;
  const legacyHeuristicGrade = gradeFrom20(legacyHeuristicScore);

  // Continuation-first directional control: a lower-timeframe countertrend rejection
  // is not promoted to a trade against a supplied HTF bias. Reversal needs independent
  // sweep + displacement evidence and is surfaced as a watch, not silently promoted.
  const counterTrend = (direction === 'Bullish' && htfBearish) || (direction === 'Bearish' && htfBullish);
  const htfInstitutionalZones = Array.isArray(context?.institutionalZones?.zones) ? context.institutionalZones.zones : [];
  const higherTimeframeLocationReaction = hasHigherTimeframeInstitutionalReaction({ zones: htfInstitutionalZones, candle: last, direction, bullishReject, bearishReject });
  const reversalEvidence = !!(sweepSide && liquiditySwept && isDisplacement && higherTimeframeLocationReaction);
  const directionGate = counterTrend && !reversalEvidence;
  const pullbackLocationGate = !!regime.lowerTimeframeRetracement && !higherTimeframeLocationReaction;
  const higherTimeframeLocationGate = (counterTrend || regime.lowerTimeframeRetracement) && !higherTimeframeLocationReaction;
  if (directionGate || pullbackLocationGate) {
    entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null;
  }
  const regimeSuitable = !['RANGING','CONSOLIDATING','UNKNOWN'].includes(regime.regime);
  // Range/unclear regimes are hard no-trade states, not merely score deductions.
  // Potential reversals are only retained when the same completed-candle sweep,
  // displacement and institutional-location evidence used by the direction gate exists.
  const reversalRegime = String(regime.regime || '').startsWith('REVERSAL_');
  const regimeGate = !regimeSuitable && !(reversalRegime && sweepSide && liquiditySwept && isDisplacement && activeZone && higherTimeframeLocationReaction);
  if (regimeGate) { entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null; }
  const weightedScore = scoreInstitutionalSetup({
    htfAligned, htfKnown: htfBullish || htfBearish, regime, direction,
    structureAligned: (direction === 'Bullish' && structureType === 'BOS_UP') || (direction === 'Bearish' && structureType === 'BOS_DOWN'),
    structurePresent: structureType !== 'RANGE',
    sweep: !!liquiditySwept, sweepReversal: !!(sweepSide && isDisplacement),
    breaker: !!triggeredBreaker, orderBlock: !!triggeredOB, fvg: !!triggeredFVG || hasFVG,
    displacement: !!isDisplacement, entryConfirmed: !!(triggeredBreaker || triggeredOB || triggeredFVG || interaction.confirmed || sweepSide),
    targetSpace: !!(nearestDirectionalTarget && Math.abs(nearestDirectionalTarget - price) > atr), rr,
  });
  score = weightedScore.total;
  grade = weightedScore.grade;
  if (entry != null && !weightedScore.isValid) { entry = sl = tp1 = tp2 = null; rr = 0; entryModel = null; }

  // V2 opportunity map: preserve independent evidence for several setup families.
  // These are candidates/watch states, not extra confirmed trades. A setup still needs
  // a completed-candle trigger, structural invalidation and >=2R geometry.
  const candidateModels = [
    { model: 'LIQUIDITY_SWEEP_REVERSAL', side: lastWickLow && bullishReject ? 'BUY' : lastWickHigh && bearishReject ? 'SELL' : null, evidence: [lastWickLow ? 'Sell-side liquidity swept' : lastWickHigh ? 'Buy-side liquidity swept' : null, bullishReject || bearishReject ? 'Rejection candle closed' : null].filter(Boolean), state: (lastWickLow && bullishReject) || (lastWickHigh && bearishReject) ? 'TESTING' : (liquiditySwept ? 'WATCHING' : 'NOT_PRESENT') },
    { model: 'BREAKER_BLOCK_RETEST', side: triggeredBreaker ? (triggeredBreaker.type === 'BULLISH_BREAKER' ? 'BUY' : 'SELL') : null, evidence: ['Failed order block structurally broken', triggeredBreaker ? 'Breaker retested and rejected on a closed candle' : null].filter(Boolean), state: triggeredBreaker ? 'TESTING' : activeBreakers.length ? 'WATCHING' : breakers.length ? 'INVALIDATED_OR_MITIGATED' : 'NOT_PRESENT' },
    { model: 'OB_REACTION', side: bullishReject && liveOBs.some(z => z.type === 'DEMAND' && last.low <= z.high && last.low >= z.low - atr * .15) ? 'BUY' : bearishReject && liveOBs.some(z => z.type === 'SUPPLY' && last.high >= z.low && last.high <= z.high + atr * .15) ? 'SELL' : null, evidence: ['Unmitigated directional order block', bullishReject || bearishReject ? 'Rejection candle' : null].filter(Boolean), state: liveOBs.some(z => (z.type === 'DEMAND' && last.low <= z.high && last.low >= z.low - atr * .15) || (z.type === 'SUPPLY' && last.high >= z.low && last.high <= z.high + atr * .15)) ? ((bullishReject || bearishReject) ? 'TESTING' : 'WATCHING') : 'NOT_PRESENT' },
    { model: 'FVG_RETRACEMENT', side: liveFVGs.some(z => z.type === 'BULLISH_FVG' && last.low <= z.high && last.close >= z.low) && bullishReject ? 'BUY' : liveFVGs.some(z => z.type === 'BEARISH_FVG' && last.high >= z.low && last.close <= z.high) && bearishReject ? 'SELL' : null, evidence: ['Unmitigated directional fair-value gap', bullishReject || bearishReject ? 'Rejection candle' : null].filter(Boolean), state: liveFVGs.some(z => (z.type === 'BULLISH_FVG' && last.low <= z.high && last.close >= z.low) || (z.type === 'BEARISH_FVG' && last.high >= z.low && last.close <= z.high)) ? (bullishReject || bearishReject ? 'TESTING' : 'WATCHING') : 'NOT_PRESENT' },
    { model: 'SR_REJECTION_BREAKOUT_RETEST', side: interaction.confirmed ? (direction === 'Bullish' ? 'BUY' : direction === 'Bearish' ? 'SELL' : null) : null, evidence: [activeZone ? 'Mapped support/resistance or reaction zone' : null, interaction.confirmed ? 'Completed-candle location reaction' : null].filter(Boolean), state: interaction.confirmed ? 'TESTING' : activeZone ? 'WATCHING' : 'NOT_PRESENT' },
  ];
  const candidateCount = candidateModels.filter(c => c.state !== 'NOT_PRESENT').length;
  const rejectionDiagnostics = {
    candlesAvailable: candles.length, activeLocation: !!activeZone, locationInteraction: !!interaction.confirmed, higherTimeframeLocationReaction, higherTimeframeLocationGate, pullbackLocationGate,
    liquiditySweep: !!liquiditySwept, liquiditySweepDetail: advancedLiquidity.sweepDetail, displacement: !!isDisplacement, alignedOB: !!nearestOB, breakerBlocks: activeBreakers.length, breakerLifecycle: breakers, regime: regime.regime, counterTrend, directionGate, regimeSuitable, regimeGate,
    directionalFVG: !!hasFVG, htfAligned: !!htfAligned, candidateModels: candidateCount,
    entryGeometryValid: !!(entry != null && sl != null && tp1 != null && rr >= 2),
    rejectedAt: entry == null ? (directionGate ? 'COUNTERTREND_WITHOUT_HTF_INSTITUTIONAL_REACTION' : pullbackLocationGate ? 'PULLBACK_WAITING_FOR_HTF_INSTITUTIONAL_REACTION' : regimeGate ? 'REGIME_NOT_TRADEABLE' : setupCategory && score < 15 ? 'SCORE_BELOW_THRESHOLD' : !activeZone && !setupCategory ? 'NO_QUALIFYING_SETUP_LOCATION_OR_TRIGGER' : !interaction.confirmed && !setupCategory ? 'WAITING_FOR_LOCATION_REACTION_OR_INDEPENDENT_TRIGGER' : 'RISK_REWARD_OR_GEOMETRY') : null,
  };
  const marketContextScore = scoreMarketContext({ regime, structureType, htfBias });

  const reason = entry != null && score >= 12
    ? `SMC candidate: ${regime.regime}; ${structureType} ${direction}; ${entryModel}; score ${score}/20; ${liquidityTarget ? `next liquidity ${liquidityTarget.price.toFixed(2)}` : 'no mapped opposing liquidity target'}.`
    : `Engine: ${regime.regime}; ${structureType} ${direction}; score ${score}/20; ${candidateCount} setup model(s) observed; ${rejectionDiagnostics.rejectedAt || 'WAITING_FOR_CONFIRMATION'}.`;

  return {
    symbol, tf, entryTf: tf, setupTf: '4H',
    price, direction, trend, bias: direction,
    status: 'TESTING', validatedStatus: 'TESTING',
    noTrade: entry == null || score < 15,
    structure: { type: structureType, label: structureType, bias: direction, valid: structureType === 'BOS_UP' || structureType === 'BOS_DOWN' },
    liquidity: { ...advancedLiquidity, swept, liquiditySwept, sweepReversal: { isReversal: !!(sweepSide && isDisplacement), type: swept, direction: sweepSide } },
    marketRegime: regime,
    continuationContext: { htfBias: htfBias || 'Neutral', counterTrend, reversalEvidence, higherTimeframeLocationReaction, higherTimeframeLocationGate, pullbackLocationGate, directionGate, regimeGate, regimeSuitable, policy: 'CONTINUATION_FIRST' },
    liquidityTarget,
    orderBlocks: liveOBs.slice(0, 10),
    marketLocations,
    reactionZones: marketLocations.reactionZones,
    reactionEvent: interaction,
    reactionConfirmed: !!interaction.confirmed,
    breakers,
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
    score: { total: score, grade, label: `Institutional score ${score}/20`, breakdown: weightedScore.breakdown }, grade,
    score20: score, scoreBreakdown: weightedScore.breakdown, marketContextScore,
    legacyHeuristicScore, legacyHeuristicGrade,
    candidateModels, rejectionDiagnostics,
    reason, explanation: reason,
    entryModel, setupCategory, triggerConfirmed: !!triggerEvidence || !!interaction.confirmed, triggerEvidence,
    activeZone,
    zoneSource: 'SMC-ENGINE',
    displacement: { isDisplacement, bodyRatio: +bodyRatio.toFixed(2) },
    atr,
  };
}
export default runSMCEngine;
export const runEngine = runSMCEngine;
export const runSMC = runSMCEngine;
export const analyzeSMC = runSMCEngine;
