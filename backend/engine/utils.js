export const avg = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : 0;
export const body = c => Math.abs(c.close - c.open);
export const range = c => c.high - c.low;
export const isBullish = c => c.close > c.open;
export const isBearish = c => c.close < c.open;
export const closePosition = c => range(c) === 0 ? 0.5 : (c.close - c.low) / range(c);
export function avgBody(candles, n = 20) {
  const slice = candles.slice(-n);
  return avg(slice.map(body));
}