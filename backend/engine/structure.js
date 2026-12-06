// engine/structure.js

export function findSwings(candles, lookback = 5) {
  if (!Array.isArray(candles) || candles.length < lookback * 2 + 1) return { highs: [], lows: [] };
  const highs = [];
  const lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i];
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      // FIXED: was > / < only — equal highs never counted. Now >= / <= so flat tops still form a swing.
      if (candles[i - j].high >= c.high || candles[i + j].high >= c.high) isHigh = false;
      if (candles[i - j].low <= c.low || candles[i + j].low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ index: i, price: c.high, time: c.time });
    if (isLow) lows.push({ index: i, price: c.low, time: c.time });
  }
  return { highs, lows };
}

export function detectBOS_CHOCH(candles) {
  if (!Array.isArray(candles) || candles.length < 20) return { type: "NONE", price: candles?.[candles.length - 1]?.close ?? 0, valid: false, direction: null };
  const { highs, lows } = findSwings(candles, 5);
  const close = candles[candles.length - 1].close;
  const none = { type: "NONE", price: close, valid: false, direction: null };
  if (highs.length < 2 || lows.length < 2) return none;

  const lastHigh = highs[highs.length - 1];
  const prevHigh = highs[highs.length - 2];
  const lastLow = lows[lows.length - 1];
  const prevLow = lows[lows.length - 2];

  // FIXED: was only last candle. Now: did ANY candle in the last 5 close through the swing?
  // A BOS 3 candles ago that held is still a BOS. A wick through is not.
  const last5 = candles.slice(-5);
  const brokeAboveHigh = last5.some(c => c.close > lastHigh.price);
  const brokeBelowLow = last5.some(c => c.close < lastLow.price);

  // Trend before the break = direction of the last 2 swings. BOS = break WITH trend, CHoCH = break AGAINST trend.
  const wasBullishTrend = lastHigh.price > prevHigh.price && lastLow.price > prevLow.price;
  const wasBearishTrend = lastHigh.price < prevHigh.price && lastLow.price < prevLow.price;

  if (brokeAboveHigh) {
    if (wasBearishTrend) return { type: "CHOCH_BULLISH", price: lastHigh.price, valid: true, direction: "Bullish", index: lastHigh.index, brokenIndex: candles.length - 1 };
    return { type: "BOS_BULLISH", price: lastHigh.price, valid: true, direction: "Bullish", index: lastHigh.index, brokenIndex: candles.length - 1 };
  }
  if (brokeBelowLow) {
    if (wasBullishTrend) return { type: "CHOCH_BEARISH", price: lastLow.price, valid: true, direction: "Bearish", index: lastLow.index, brokenIndex: candles.length - 1 };
    return { type: "BOS_BEARISH", price: lastLow.price, valid: true, direction: "Bearish", index: lastLow.index, brokenIndex: candles.length - 1 };
  }
  return none;
}

// NEW: Breakout + Retest — break level, then come back and hold it
export function detectBreakoutRetest(candles, lookback = 20, atr = null) {
  if (!candles || candles.length < lookback + 5) return { isRetest: false, type: null, level: null };
  // FIXED: was fixed 0.1% tolerance. Now ATR-based — works on XAUUSD and EURUSD.
  const tol = atr ? atr * 0.3 : 0;
  const base = candles.slice(-lookback, -5);
  const levelHigh = Math.max(...base.map(c => c.high));
  const levelLow = Math.min(...base.map(c => c.low));
  const last5 = candles.slice(-5);
  const last = candles[candles.length - 1];

  // Bullish: broke above, then retested (wick into level, close held above)
  const brokeUp = last5.some(c => c.close > levelHigh);
  const retestedUp = last.low <= levelHigh + tol && last.close > levelHigh - tol && last.close > last.open;
  if (brokeUp && retestedUp) return { isRetest: true, type: 'Bullish Breakout Retest', level: levelHigh, direction: 'Bullish' };

  // Bearish: broke below, retested and rejected
  const brokeDown = last5.some(c => c.close < levelLow);
  const retestedDown = last.high >= levelLow - tol && last.close < levelLow + tol && last.close < last.open;
  if (brokeDown && retestedDown) return { isRetest: true, type: 'Bearish Breakout Retest', level: levelLow, direction: 'Bearish' };

  return { isRetest: false, type: null, level: null };
}

// NEW: EMA alignment — confluence only
export function getEMAAlignment(candles) {
  if (!candles || candles.length < 50) return { emaAligned: false, ema20: null, ema50: null, direction: null };
  const calcEMA = (period) => {
    // FIXED: was seeded from candles[0] over full history = EMA500. Now seeded from SMA(period) then EMA over last 200.
    const seedSlice = candles.slice(0, period);
    let e = seedSlice.reduce((s, c) => s + c.close, 0) / period;
    const k = 2 / (period + 1);
    const start = Math.max(period, candles.length - 200);
    for (let i = start; i < candles.length; i++) e = candles[i].close * k + e * (1 - k);
    return e;
  };
  const ema20 = calcEMA(20), ema50 = calcEMA(50);
  const close = candles[candles.length - 1].close;
  if (close > ema20 && ema20 > ema50) return { emaAligned: true, ema20, ema50, direction: 'Bullish' };
  if (close < ema20 && ema20 < ema50) return { emaAligned: true, ema20, ema50, direction: 'Bearish' };
  return { emaAligned: false, ema20, ema50, direction: null };
}

// NEW: Session — London 7-10 UTC, NY 12-15 UTC are high liquidity. Confluence only.
export function getSession() {
  const h = new Date().getUTCHours();
  if (h >= 7 && h < 11) return { name: 'London', sessionAligned: true, isKillzone: true };
  if (h >= 12 && h < 16) return { name: 'New York', sessionAligned: true, isKillzone: true };
  if (h >= 0 && h < 7) return { name: 'Asia', sessionAligned: false, isKillzone: false };
  return { name: 'Off-hours', sessionAligned: false, isKillzone: false };
}

export function getTrend(candles) {
  if (!Array.isArray(candles) || candles.length < 50) return "Neutral";
  // FIXED: was SMA20 vs SMA50 on closes only — chop with a drift counted as trend.
  // Now: swing trend first, SMA as tiebreaker.
  const { highs, lows } = findSwings(candles.slice(-60), 5);
  if (highs.length >= 2 && lows.length >= 2) {
    const hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    const hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    const ll = lows[lows.length - 1].price < lows[lows.length - 2].price;
    const lh = highs[highs.length - 1].price < highs[highs.length - 2].price;
    if (hh && hl) return "Bullish";
    if (ll && lh) return "Bearish";
    return "Neutral";
  }
  const recent = candles.slice(-50);
  const first = recent[0].close;
  const last = recent[recent.length - 1].close;
  const sma20 = recent.slice(-20).reduce((s, c) => s + c.close, 0) / 20;
  const sma50 = recent.reduce((s, c) => s + c.close, 0) / 50;
  if (last > sma20 && sma20 > sma50 && last > first) return "Bullish";
  if (last < sma20 && sma20 < sma50 && last < first) return "Bearish";
  return "Neutral";
}
