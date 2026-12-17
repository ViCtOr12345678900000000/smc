import { timeframeMs } from './timeframes.js';

export function assessFeed({ candles, timeframe, now = Date.now(), maxAgeIntervals = 2, minCandles = 30 }) {
  const interval = timeframeMs(timeframe);
  const issues = [];
  if (!Array.isArray(candles) || candles.length === 0) issues.push('NO_CANDLES');
  if (candles.length < minCandles) issues.push('INSUFFICIENT_HISTORY');
  let gaps = 0;
  let duplicates = 0;
  for (let i = 1; i < (candles?.length ?? 0); i += 1) {
    const delta = candles[i].time - candles[i - 1].time;
    if (delta <= 0) duplicates += 1;
    else if (delta > interval * 1.5) gaps += 1;
  }
  if (gaps) issues.push('CANDLE_GAPS');
  if (duplicates) issues.push('DUPLICATE_OR_UNSORTED_CANDLES');
  const latest = candles?.at(-1);
  const ageMs = latest ? now - (latest.time + interval) : null;
  if (ageMs !== null && ageMs > interval * maxAgeIntervals) issues.push('STALE_FEED');
  if (ageMs !== null && ageMs < -interval) issues.push('FUTURE_CANDLE');
  return { healthy: issues.length === 0, issues, candleCount: candles?.length ?? 0, gaps, duplicates, latestOpenTime: latest?.time ?? null, ageMs };
}

export function assessSpread({ bid, ask, maxSpread = null }) {
  const b = Number(bid); const a = Number(ask);
  if (!Number.isFinite(b) || !Number.isFinite(a) || b <= 0 || a <= 0 || a < b) {
    return { healthy: false, spread: null, reason: 'INVALID_BID_ASK' };
  }
  const spread = a - b;
  return { healthy: maxSpread == null || spread <= maxSpread, bid: b, ask: a, spread, reason: maxSpread != null && spread > maxSpread ? 'SPREAD_TOO_WIDE' : null };
}
