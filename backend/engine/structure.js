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
  // Spec 1: BOS must be meaningful break, not wick. Use close beyond level.
  if (close > lastHigh && lastHigh > prevHigh) return { type: "BOS_BULLISH", price: lastHigh, valid: true, direction: "Bullish" };
  if (close < lastLow && lastLow < prevLow) return { type: "BOS_BEARISH", price: lastLow, valid: true, direction: "Bearish" };
  if (close > lastHigh && lastHigh < prevHigh) return { type: "CHOCH_BULLISH", price: lastHigh, valid: true, direction: "Bullish" };
  if (close < lastLow && lastLow > prevLow) return { type: "CHOCH_BEARISH", price: lastLow, valid: true, direction: "Bearish" };
  return none;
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