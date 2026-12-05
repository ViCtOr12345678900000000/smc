// engine/index.js - HYBRID: Engine = TERMINAL, proposes real setup. Gemini = TRADER, decides.
// Engine now SCORES (0-16) + proposes entry/SL/TP + entryModel. It can NEVER send CONFIRMED.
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
    const h = candles[i].high, l = candles[i].low, pc = candles[i-1].close;
    tr += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); n++;
  }
  return n ? tr / n : 0;
}
function gradeFrom16(s) {
  // FIX #2: Match frontend 0-20 grades.
  // Frontend: A+ >=18/20, A >=15/20, B >=12/20, else C
  // Converted to 0-16 scale: A+ >=14.4, A >=12, B >=9.6
  // Using integer thresholds: A+ >=15, A >=12, B >=10
  if (s >= 15) return 'A+';
  if (s >= 12) return 'A';
  if (s >= 10) return 'B';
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
  // FIXED: swing must EXCLUDE the last candle — otherwise last.high > hi is always false
  // and sweep detection is dead code. hi/lo are the prior swing, last candle is tested against it.
  const priorCandles = candles.slice(0, -1);
  const hi = swingHigh(priorCandles, 30);
  const lo = swingLow(priorCandles, 30);

  // --- Structure: price vs midpoint + momentum ---
  const mid = (hi.price + lo.price) / 2;
  const recent = candles.slice(-5);
  const up = recent.filter(c => c.close > c.open).length;
  const down = recent.filter(c => c.close < c.open).length;

  let direction = 'Neutral';
  let trend = 'Neutral';
  let structureType = 'RANGE';
  if (price > mid && up >= 3) { direction = 'Bullish'; trend = 'Bullish'; structureType = 'BOS_UP'; }
  else if (price < mid && down >= 3) { direction = 'Bearish'; trend = 'Bearish'; structureType = 'BOS_DOWN'; }
  else if (htfBias === 'Bullish' || htfBias === 'BUY') { direction = 'Bullish'; trend = 'Bullish'; }
  else if (htfBias === 'Bearish' || htfBias === 'SELL') { direction = 'Bearish'; trend = 'Bearish'; }

  // --- Order Blocks ---
  const orderBlocks = [];
  for (let i = Math.max(1, candles.length - 30); i < candles.length; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    if (prev.close < prev.open && cur.close > cur.open && (cur.close - cur.open) > (prev.open - prev.close)) {
      orderBlocks.push({ id: `OB-D-${i}`, idx: i, type: 'DEMAND', name: 'Demand OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
    if (prev.close > prev.open && cur.close < cur.open && (prev.close - prev.open) < (cur.open - cur.close)) {
      // FIX #1: Supply OB was missing idx — live filter used (ob.idx ?? 0) so every Supply OB
      // was checked against almost all history and marked dead. Now matches Demand OB.
      orderBlocks.push({ id: `OB-S-${i}`, idx: i, type: 'SUPPLY', name: 'Supply OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
  }
  orderBlocks.reverse();

  // --- FVGs: 3-candle gap ---
  const fvgs = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i-2], b = candles[i-1], c = candles[i];
    if (c.low > a.high) fvgs.push({ type: 'BULLISH_FVG', low: a.high, high: c.low, mid: (a.high + c.low)/2, idx: i, tf });
    // FIXED: bearish mid was (c.low + c.high)/2 — midpoint of candle c, not the gap.
    // Gap is [c.high, a.low], so mid is (a.low + c.high)/2.
    if (c.high < a.low) fvgs.push({ type: 'BEARISH_FVG', low: c.high, high: a.low, mid: (a.low + c.high)/2, idx: i, tf });
  }

  // --- Filter dead zones BEFORE scoring / entry ---
  // OB is dead if price closed through it AFTER it printed (DEMAND: close < low, SUPPLY: close > high)
  // FVG is dead if price closed back inside the gap AFTER it printed.
  // Old code returned every OB/FVG from last 30 candles, even ones that already failed.
  const liveOBs = orderBlocks.filter(ob => {
    const after = candles.slice((ob.idx ?? 0) + 1);
    if (ob.type === 'DEMAND') return !after.some(c => c.close < ob.low);
    if (ob.type === 'SUPPLY') return !after.some(c => c.close > ob.high);
    return true;
  });
  const liveFVGs = fvgs.filter(f => {
    const after = candles.slice((f.idx ?? 0) + 1);
    return !after.some(c => c.close >= f.low && c.close <= f.high);
  });

  // --- Liquidity sweep ---
  // Now works: hi/lo exclude last candle, so a wick beyond prior swing can actually be detected.
  let swept = null, liquiditySwept = false;
  const lastWickHigh = last.high > hi.price && last.close < hi.price;
  const lastWickLow = last.low < lo.price && last.close > lo.price;
  if (lastWickHigh) { swept = 'Sell Sweep'; liquiditySwept = true; }
  else if (lastWickLow) { swept = 'Buy Sweep'; liquiditySwept = true; }
  else if (price > hi.price) { swept = 'Buy Sweep'; liquiditySwept = true; }
  else if (price < lo.price) { swept = 'Sell Sweep'; liquiditySwept = true; }

  // --- Displacement: strongest of last 3 candles, not just last ---
  // Old code: one doji last candle hid a displacement leg from the candle before it.
  const last3 = candles.slice(-3);
  let bodyRatio = 0;
  for (const c of last3) {
    const r = (c.high - c.low) || 1;
    bodyRatio = Math.max(bodyRatio, Math.abs(c.close - c.open) / r);
  }
  const isDisplacement = bodyRatio > 0.6;

  // --- SCORING (0-16) — Engine actually scores now ---
  let score = 0;
  const breakdown = {};
  if (structureType === 'BOS_UP' || structureType === 'BOS_DOWN') { score += 3; breakdown.structure = 3; }
  else if (direction !== 'Neutral') { score += 1; breakdown.structure = 1; }
  else breakdown.structure = 0;
  if (liquiditySwept) {
    const sweepBull = /buy/i.test(swept);
    const sweepBear = /sell/i.test(swept);
    if ((direction === 'Bullish' && sweepBull) || (direction === 'Bearish' && sweepBear)) { score += 3; breakdown.liquidity = 3; }
    else { score += 1; breakdown.liquidity = 1; }
  } else breakdown.liquidity = 0;
  if (isDisplacement) { score += 3; breakdown.displacement = 3; }
  else if (bodyRatio > 0.4) { score += 1; breakdown.displacement = 1; }
  else breakdown.displacement = 0;
  // OB proximity: price within 1.5 ATR of a LIVE OB in direction
  const validOBs = liveOBs.filter(ob => (direction === 'Bullish' && ob.type === 'DEMAND') || (direction === 'Bearish' && ob.type === 'SUPPLY'));
  // FIXED: nearestOB was validOBs[0] = most recent OB, not closest to price.
  // Now picked by distance — entry is proposed at the zone price is actually on.
  const nearestOB = validOBs.reduce((best, ob) => {
    if (!best) return ob;
    return Math.abs(price - ob.mid) < Math.abs(price - best.mid) ? ob : best;
  }, null);
  let obDistATR = null;
  if (nearestOB) {
    obDistATR = Math.abs(price - nearestOB.mid) / atr;
    if (obDistATR <= 1.5) { score += 3; breakdown.orderBlock = 3; }
    else if (obDistATR <= 3) { score += 1; breakdown.orderBlock = 1; }
    else breakdown.orderBlock = 0;
  } else breakdown.orderBlock = 0;
  // FVG in direction — LIVE FVGs only, dead ones no longer count
  const hasFVG = liveFVGs.some(f => (direction === 'Bullish' && f.type === 'BULLISH_FVG') || (direction === 'Bearish' && f.type === 'BEARISH_FVG'));
  if (hasFVG) { score += 2; breakdown.fvg = 2; } else breakdown.fvg = 0;
  const htfBull = htfBias === 'Bullish' || htfBias === 'BUY';
  const htfBear = htfBias === 'Bearish' || htfBias === 'SELL';
  if ((direction === 'Bullish' && htfBull) || (direction === 'Bearish' && htfBear)) { score += 2; breakdown.htf = 2; }
  else if (htfBias === 'Neutral' || !htfBias) breakdown.htf = 0;
  else breakdown.htf = 0;

  score = Math.max(0, Math.min(16, score));
  const score20 = Math.round((score / 16) * 20);
  const grade = gradeFrom16(score);

  // --- ENTRY / SL / TP — Engine proposes, Gemini decides ---
  let entry = null, sl = null, tp1 = null, tp2 = null, rr = 0, entryModel = null, activeZone = null;
  if (direction !== 'Neutral' && nearestOB && score >= 7) {
    activeZone = nearestOB;
    if (direction === 'Bullish') {
      entry = nearestOB.mid;
      sl = nearestOB.low - (atr * 0.2);
      const risk = entry - sl;
      tp1 = entry + risk * 1.5;
      tp2 = entry + risk * 2.5;
      // FIX #3: Was hardcoded rr = 2.5 (TP2). Now calculated from actual TP1.
      rr = risk > 0 ? (tp1 - entry) / risk : 0;
      entryModel = liquiditySwept ? 'Sweep + OB + Displacement' : 'OB Retest + BOS';
    } else {
      entry = nearestOB.mid;
      sl = nearestOB.high + (atr * 0.2);
      const risk = sl - entry;
      tp1 = entry - risk * 1.5;
      tp2 = entry - risk * 2.5;
      // FIX #3: Was hardcoded rr = 2.5 (TP2). Now calculated from actual TP1.
      rr = risk > 0 ? (entry - tp1) / risk : 0;
      entryModel = liquiditySwept ? 'Sweep + OB + Displacement' : 'OB Retest + BOS';
    }
  } else {
    activeZone = validOBs[0] || liveOBs[0] || null;
  }

  const reason = score >= 7
    ? `Engine proposal: ${structureType} ${direction} • Score ${score}/16 (${score20}/20) • ${entryModel} • Entry ${entry?.toFixed(2) ?? '—'} — Gemini decides.`
    : `Engine: ${structureType} ${direction} • Score ${score}/16 (${score20}/20) — too weak to propose entry, waiting for better structure. Gemini decides.`;

  return {
    symbol, tf, entryTf: tf, setupTf: '4H',
    price, direction, trend, bias: direction,
    status: 'TESTING', validatedStatus: 'TESTING',
    structure: { type: structureType, label: structureType, bias: direction },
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
    score: { total: score, grade, label: `Engine proposal ${score}/16`, breakdown }, grade,
    score20, scoreBreakdown: breakdown,
    reason, explanation: reason,
    entryModel,
    activeZone,
    zoneSource: 'ENGINE-PROPOSAL',
    displacement: { isDisplacement, bodyRatio },
    atr,
    candles,
  };
}
export default runSMCEngine;
export const runEngine = runSMCEngine;
export const runSMC = runSMCEngine;
export const analyzeSMC = runSMCEngine;