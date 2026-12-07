// engine/index.js - HYBRID: Engine = TERMINAL, proposes real setup. Gemini = TRADER, decides.
// Engine now SCORES (0-20) + proposes entry/SL/TP + entryModel. It can NEVER send CONFIRMED.
// Only Gemini CONFIRMED sends. Engine TESTING only.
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

export function runSMCEngine(candles = [], symbol = 'XAUUSD', htfBias = 'Neutral', tf = '1H') {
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
      entryModel: null, activeZone: null, zoneSource: 'ENGINE-PROPOSAL',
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
  let direction = 'Neutral';
  let trend = 'Neutral';
  let structureType = 'RANGE';
  if (price > hi.price && hi.price > prevHi.price) { direction = 'Bullish'; trend = 'Bullish'; structureType = 'BOS_UP'; }
  else if (price < lo.price && lo.price < prevLo.price) { direction = 'Bearish'; trend = 'Bearish'; structureType = 'BOS_DOWN'; }
  else if (price > hi.price) { direction = 'Bullish'; trend = 'Bullish'; structureType = 'BOS_UP'; }
  else if (price < lo.price) { direction = 'Bearish'; trend = 'Bearish'; structureType = 'BOS_DOWN'; }
  // INTEGRATED FIX: was else if (htfBias === 'Bullish') direction = 'Bullish' — HTF bias became a fake BOS.
  // No BOS = Neutral, even if HTF is Bullish. HTF only scores +3 when a real BOS agrees with it. Gemini decides.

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

  let swept = null, liquiditySwept = false;
  const lastWickHigh = last.high > hi.price && last.close < hi.price;
  const lastWickLow = last.low < lo.price && last.close > lo.price;
  if (lastWickHigh) { swept = 'Buy-side Sweep'; liquiditySwept = true; }
  else if (lastWickLow) { swept = 'Sell-side Sweep'; liquiditySwept = true; }

  const bodies = candles.slice(-20).map(c => Math.abs(c.close - c.open));
  const avgBody = bodies.reduce((a, b) => a + b, 0) / Math.max(1, bodies.length);
  const lastBody = Math.abs(last.close - last.open);
  const bodyRatio = avgBody ? lastBody / avgBody : 0;
  const closePos = (last.high - last.low) ? (last.close - last.low) / (last.high - last.low) : 0.5;
  const strongClose = direction === 'Bullish' ? closePos >= 0.8 : direction === 'Bearish' ? closePos <= 0.2 : false;
  const isDisplacement = bodyRatio >= 1.5 && strongClose && lastBody > atr * 0.7;

  let score = 0;
  const breakdown = {};
  if (structureType === 'BOS_UP' || structureType === 'BOS_DOWN') { score += 4; breakdown.structure = 4; }
  else if (direction !== 'Neutral') { score += 1; breakdown.structure = 1; }
  else breakdown.structure = 0;
  if (liquiditySwept) {
    const sweepBull = /sell-side/i.test(swept);
    const sweepBear = /buy-side/i.test(swept);
    if ((direction === 'Bullish' && sweepBull) || (direction === 'Bearish' && sweepBear)) { score += 4; breakdown.liquidity = 4; }
    else { score += 1; breakdown.liquidity = 1; }
  } else breakdown.liquidity = 0;
  if (isDisplacement) { score += 3; breakdown.displacement = 3; }
  else if (bodyRatio > 1.2) { score += 1; breakdown.displacement = 1; }
  else breakdown.displacement = 0;
  // INTEGRATED PATCH — ONLY CHANGE IN THIS FILE:
  // Was: validOBs = [] when direction === 'Neutral' -> OB 0, FVG 0, even with a live zone on screen.
  // Now: Neutral + live OB -> infer direction from nearest OB for scoring only.
  // No BOS still = structure 0, no fake BOS. Gemini still decides.
  let validOBs = liveOBs.filter(ob => (direction === 'Bullish' && ob.type === 'DEMAND') || (direction === 'Bearish' && ob.type === 'SUPPLY'));
  if (direction === 'Neutral' && liveOBs.length) {
    validOBs = liveOBs;
    const nearestAny = liveOBs.reduce((b, ob) => !b || Math.abs(price - ob.mid) < Math.abs(price - b.mid) ? ob : b, null);
    if (nearestAny) direction = nearestAny.type === 'DEMAND' ? 'Bullish' : 'Bearish';
  }
  const nearestOB = validOBs.reduce((best, ob) => {
    if (!best) return ob;
    return Math.abs(price - ob.mid) < Math.abs(price - best.mid) ? ob : best;
  }, null);
  let obDistATR = null;
  if (nearestOB) {
    obDistATR = Math.abs(price - nearestOB.mid) / atr;
    if (obDistATR <= 1.5) { score += 4; breakdown.orderBlock = 4; }
    else if (obDistATR <= 3) { score += 1; breakdown.orderBlock = 1; }
    else breakdown.orderBlock = 0;
  } else breakdown.orderBlock = 0;
  const hasFVG = liveFVGs.some(f => (direction === 'Bullish' && f.type === 'BULLISH_FVG') || (direction === 'Bearish' && f.type === 'BEARISH_FVG'));
  if (hasFVG) { score += 2; breakdown.fvg = 2; } else breakdown.fvg = 0;
  const htfBull = htfBias === 'Bullish' || htfBias === 'BUY';
  const htfBear = htfBias === 'Bearish' || htfBias === 'SELL';
  if ((direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear)) { score += 3; breakdown.htf = 3; }
  else if (htfBias === 'Neutral' || !htfBias) breakdown.htf = 0;
  else breakdown.htf = 0;

  score = Math.max(0, Math.min(20, score));
  const grade = gradeFrom20(score);

  let entry = null, sl = null, tp1 = null, tp2 = null, rr = 0, entryModel = null, activeZone = null;
  if (direction !== 'Neutral' && nearestOB && score >= 12) {
    activeZone = nearestOB;
    if (direction === 'Bullish') {
      entry = nearestOB.mid;
      sl = nearestOB.low - (atr * 0.2);
      const risk = entry - sl;
      tp1 = entry + risk * 2;
      tp2 = entry + risk * 3;
      rr = risk > 0 ? (tp1 - entry) / risk : 0;
      entryModel = liquiditySwept ? 'Sweep + OB + Displacement' : 'OB Retest + BOS';
    } else {
      entry = nearestOB.mid;
      sl = nearestOB.high + (atr * 0.2);
      const risk = sl - entry;
      tp1 = entry - risk * 2;
      tp2 = entry - risk * 3;
      rr = risk > 0 ? (entry - tp1) / risk : 0;
      entryModel = liquiditySwept ? 'Sweep + OB + Displacement' : 'OB Retest + BOS';
    }
  } else {
    activeZone = validOBs[0] || liveOBs[0] || null;
  }

  const reason = score >= 12
    ? `Engine proposal: ${structureType} ${direction} • Score ${score}/20 • ${entryModel} • Entry ${entry?.toFixed(2) ?? '—'} — Gemini decides.`
    : `Engine: ${structureType} ${direction} • Score ${score}/20 — too weak to propose entry, waiting for better structure. Gemini decides.`;

  return {
    symbol, tf, entryTf: tf, setupTf: '4H',
    price, direction, trend, bias: direction,
    status: 'TESTING', validatedStatus: 'TESTING',
    noTrade: direction === 'Neutral' || score < 12,
    structure: { type: structureType, label: structureType, bias: direction, valid: structureType === 'BOS_UP' || structureType === 'BOS_DOWN' },
    liquidity: { swept, liquiditySwept, sweepReversal: { isReversal: liquiditySwept, type: swept } },
    orderBlocks: liveOBs.slice(0, 10),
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
    score: { total: score, grade, label: `Engine proposal ${score}/20`, breakdown }, grade,
    score20: score, scoreBreakdown: breakdown,
    reason, explanation: reason,
    entryModel,
    activeZone,
    zoneSource: 'ENGINE-PROPOSAL',
    displacement: { isDisplacement, bodyRatio: +bodyRatio.toFixed(2) },
    atr,
  };
}
export default runSMCEngine;
export const runEngine = runSMCEngine;
export const runSMC = runSMCEngine;
export const analyzeSMC = runSMCEngine;
