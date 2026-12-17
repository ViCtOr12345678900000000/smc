// engine/utils.js
export const avg = arr => Array.isArray(arr) && arr.length ? arr.reduce((a, b) => a + (Number(b) || 0), 0) / arr.length : 0;
export const body = c => c ? Math.abs(Number(c.close) - Number(c.open)) : 0;
export const range = c => c ? Number(c.high) - Number(c.low) : 0;
export const isBullish = c => !!c && Number(c.close) > Number(c.open);
export const isBearish = c => !!c && Number(c.close) < Number(c.open);
export const closePosition = c => {
  const r = range(c);
  return r === 0 ? 0.5 : (Number(c.close) - Number(c.low)) / r;
};
export const upperWick = c => c ? Number(c.high) - Math.max(Number(c.open), Number(c.close)) : 0;
export const lowerWick = c => c ? Math.min(Number(c.open), Number(c.close)) - Number(c.low) : 0;
export const wickRatio = c => {
  const r = range(c);
  return r === 0 ? 0 : Math.max(upperWick(c), lowerWick(c)) / r;
};
export function avgBody(candles, n = 20) {
  if (!Array.isArray(candles) || !candles.length) return 0;
  return avg(candles.slice(-n).map(body));
}
export function avgRange(candles, n = 20) {
  if (!Array.isArray(candles) || !candles.length) return 0;
  return avg(candles.slice(-n).map(range));
}
