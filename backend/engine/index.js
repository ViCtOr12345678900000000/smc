// engine/index.js - DEFINES + EXPORTS runSMCEngine
// Gemini Boss: engine = data feed / chart context only. Gemini decides zones/entry/score.
// This file must EXPORT runSMCEngine, otherwise server.js + analysis.js crash on Render.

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
      entryModel: null, activeZone: null, zoneSource: 'ENGINE-CONTEXT',
      displacement: { isDisplacement: false, bodyRatio: 0 },
    };
  }

  const last = lastCandle(candles);
  const price = last.close;
  const hi = swingHigh(candles, 30);
  const lo = swingLow(candles, 30);

  // Simple structure: price vs recent swing midpoint + last 5 candles momentum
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

  // Order Blocks: last bearish candle before up move = demand, last bullish before down = supply
  const orderBlocks = [];
  for (let i = Math.max(1, candles.length - 30); i < candles.length; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    // Demand OB: bearish candle then strong bullish displacement
    if (prev.close < prev.open && cur.close > cur.open && (cur.close - cur.open) > (prev.open - prev.close)) {
      orderBlocks.push({ id: `OB-D-${i}`, type: 'DEMAND', name: 'Demand OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
    // Supply OB: bullish then strong bearish
    if (prev.close > prev.open && cur.close < cur.open && (prev.close - prev.open) < (cur.open - cur.close)) {
      orderBlocks.push({ id: `OB-S-${i}`, type: 'SUPPLY', name: 'Supply OB', low: prev.low, high: prev.high, midpoint: (prev.low + prev.high) / 2, mid: (prev.low + prev.high) / 2, tf });
    }
  }
  // Most recent first
  orderBlocks.reverse();
  const activeZone = orderBlocks[0] || null;

  // Liquidity: sweep of recent swing high/low
  let swept = null;
  let liquiditySwept = false;
  if (price > hi.price) { swept = 'Buy Sweep'; liquiditySwept = true; }
  else if (price < lo.price) { swept = 'Sell Sweep'; liquiditySwept = true; }

  // Displacement: last candle body > 60% of range
  const range = last.high - last.low || 1;
  const body = Math.abs(last.close - last.open);
  const bodyRatio = body / range;
  const isDisplacement = bodyRatio > 0.6;

  return {
    symbol, tf, entryTf: tf, setupTf: '4H',
    price, direction, trend, bias: direction,
    status: 'TESTING', validatedStatus: 'TESTING',
    structure: { type: structureType, label: structureType, bias: direction },
    liquidity: { swept, liquiditySwept, sweepReversal: { isReversal: liquiditySwept, type: swept } },
    orderBlocks: orderBlocks.slice(0, 10),
    breakers: [],
    fvgs: [],
    srZones: [
      { price: hi.price, type: 'RESISTANCE', touches: 1, strength: 'Medium', tf, source: 'SWING_HIGH' },
      { price: lo.price, type: 'SUPPORT', touches: 1, strength: 'Medium', tf, source: 'SWING_LOW' },
    ],
    srZonesHTF: [
      { price: hi.price, type: 'RESISTANCE', touches: 1, strength: 'Medium', tf, source: 'SWING_HIGH' },
      { price: lo.price, type: 'SUPPORT', touches: 1, strength: 'Medium', tf, source: 'SWING_LOW' },
    ],
    entry: null, sl: null, tp1: null, tp2: null, rr: 0, invalidation: null,
    score: { total: 0, grade: 'C', label: 'Engine context only - Gemini decides' }, grade: 'C',
    reason: `Engine context: ${structureType} ${direction} - Gemini decides`,
    explanation: `Engine context: ${structureType} ${direction} - Gemini decides`,
    entryModel: null,
    activeZone,
    zoneSource: 'ENGINE-CONTEXT',
    displacement: { isDisplacement, bodyRatio },
    candles,
  };
}

// Also export as default + aliases so ANY import style works
export default runSMCEngine;
export const runEngine = runSMCEngine;
export const runSMC = runSMCEngine;
export const analyzeSMC = runSMCEngine;
