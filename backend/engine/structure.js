export function findSwings(candles, lookback = 5) {
  const highs = [];
  const lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i];
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i - j].high > c.high || candles[i + j].high > c.high) isHigh = false;
      if (candles[i - j].low < c.low || candles[i + j].low < c.low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: c.high, time: c.time });
    if (isLow) lows.push({ index: i, price: c.low, time: c.time });
  }
  return { highs, lows };
}

export function detectBOS_CHOCH(candles) {
  const { highs, lows } = findSwings(candles, 5);
  const close = candles[candles.length - 1].close;
  const none = { type: "NONE", price: close, valid: false, direction: null };
  if (highs.length < 2 || lows.length < 2) return none;
  const lastHigh = highs[highs.length - 1].price;
  const prevHigh = highs[highs.length - 2].price;
  const lastLow = lows[lows.length - 1].price;
  const prevLow = lows[lows.length - 2].price;
  if (close > lastHigh && lastHigh > prevHigh) return { type: "BOS_BULLISH", price: lastHigh, valid: true, direction: "Bullish" };
  if (close < lastLow && lastLow < prevLow) return { type: "BOS_BEARISH", price: lastLow, valid: true, direction: "Bearish" };
  if (close > lastHigh && lastHigh < prevHigh) return { type: "CHOCH_BULLISH", price: lastHigh, valid: true, direction: "Bullish" };
  if (close < lastLow && lastLow > prevLow) return { type: "CHOCH_BEARISH", price: lastLow, valid: true, direction: "Bearish" };
  return none;
}

// NEW: Breakout + Retest — break level, then come back and hold it
export function detectBreakoutRetest(candles, lookback = 20) {
  if (!candles || candles.length < lookback + 5) return { isRetest: false, type: null, level: null };
  const recent = candles.slice(-lookback);
  const levelHigh = Math.max(...recent.slice(0, -5).map(c => c.high));
  const levelLow = Math.min(...recent.slice(0, -5).map(c => c.low));
  const last5 = candles.slice(-5);
  const last = candles[candles.length - 1];
  // Bullish: broke above levelHigh, then retested it and held (low touched, close above)
  const brokeUp = last5.some(c => c.close > levelHigh);
  const retestedUp = last.low <= levelHigh * 1.001 && last.close > levelHigh;
  if (brokeUp && retestedUp) return { isRetest: true, type: 'Bullish Breakout Retest', level: levelHigh, direction: 'Bullish' };
  // Bearish: broke below, retested and rejected
  const brokeDown = last5.some(c => c.close < levelLow);
  const retestedDown = last.high >= levelLow * 0.999 && last.close < levelLow;
  if (brokeDown && retestedDown) return { isRetest: true, type: 'Bearish Breakout Retest', level: levelLow, direction: 'Bearish' };
  return { isRetest: false, type: null, level: null };
}

// NEW: EMA alignment — confluence only
export function getEMAAlignment(candles) {
  if (!candles || candles.length < 50) return { emaAligned: false, ema20: null, ema50: null, direction: null };
  const ema = (period) => {
    const k = 2 / (period + 1);
    let e = candles[0].close;
    for (let i = 1; i < candles.length; i++) e = candles[i].close * k + e * (1 - k);
    return e;
  };
  const ema20 = ema(20), ema50 = ema(50);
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
  if (candles.length < 50) return "Neutral";
  const recent = candles.slice(-50);
  const first = recent[0].close;
  const last = recent[recent.length - 1].close;
  const sma20 = recent.slice(-20).reduce((s, c) => s + c.close, 0) / 20;
  const sma50 = recent.reduce((s, c) => s + c.close, 0) / 50;
  if (last > sma20 && sma20 > sma50 && last > first) return "Bullish";
  if (last < sma20 && sma20 < sma50 && last < first) return "Bearish";
  return "Neutral";
}