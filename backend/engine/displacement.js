import { body, avgBody, closePosition, isBullish, isBearish } from './utils.js';
export function checkDisplacement(candles) {
  const last = candles[candles.length - 1], prev = candles[candles.length - 2];
  const avgB = avgBody(candles.slice(0, -1), 20);
  const bodyRatio = body(last) / (avgB || 1);
  const pos = closePosition(last);
  const strongBody = bodyRatio >= 1.5;
  const strongClose = isBullish(last) ? pos >= 0.8 : pos <= 0.2;
  const consecutive = isBullish(last) === isBullish(prev) && body(last) > avgB && body(prev) > avgB;
  const isDisplacement = (strongBody && strongClose) || consecutive;
  return { isDisplacement, bodyRatio: +bodyRatio.toFixed(2), closePosition: +pos.toFixed(2) };
}
export function checkEngulfing(candles) {
  const last = candles[candles.length - 1], prev = candles[candles.length - 2];
  if (!prev) return { bullish: false, bearish: false, type: null };
  const bullish = isBearish(prev) && isBullish(last) && last.close > prev.open && last.open < prev.close;
  const bearish = isBullish(prev) && isBearish(last) && last.close < prev.open && last.open > prev.close;
  return { bullish, bearish, type: bullish ? 'Bullish Engulfing' : bearish ? 'Bearish Engulfing' : null };
}
export function checkRejection(candles) {
  const last = candles[candles.length - 1];
  const total = last.high - last.low;
  if (total === 0) return { bullish: false, bearish: false };
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  return { bullish: lowerWick / total >= 0.5 && isBullish(last), bearish: upperWick / total >= 0.5 && isBearish(last), lowerWickPct: +(lowerWick / total).toFixed(2), upperWickPct: +(upperWick / total).toFixed(2) };
}