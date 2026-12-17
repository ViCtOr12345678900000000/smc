const finite = (value) => Number.isFinite(Number(value));

/** Normalize provider candles, discard unfinished bars, sort and deduplicate by open time. */
export function normalizeCandles(input = []) {
  if (!Array.isArray(input)) throw new TypeError('Candles must be an array');
  const byTime = new Map();
  for (const raw of input) {
    if (!raw || raw.complete === false || raw.closed === false || raw.isClosed === false) continue;
    const time = Number(raw.time ?? raw.timestamp);
    const candle = {
      time,
      open: Number(raw.open),
      high: Number(raw.high),
      low: Number(raw.low),
      close: Number(raw.close),
      volume: raw.volume == null ? null : Number(raw.volume),
      complete: true,
    };
    if (!finite(time) || !['open', 'high', 'low', 'close'].every((k) => finite(candle[k]))) continue;
    if (candle.low > candle.high || candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close)) continue;
    if (candle.volume !== null && (!finite(candle.volume) || candle.volume < 0)) candle.volume = null;
    byTime.set(time, candle);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function assessCandleSeries(candles, { expectedIntervalMs = null, now = Date.now(), maxAgeMs = null } = {}) {
  const issues = [];
  if (!candles.length) issues.push('NO_COMPLETED_CANDLES');
  let duplicates = 0;
  let gaps = 0;
  for (let i = 1; i < candles.length; i += 1) {
    const delta = candles[i].time - candles[i - 1].time;
    if (delta <= 0) duplicates += 1;
    if (expectedIntervalMs && delta > expectedIntervalMs * 1.5) gaps += 1;
  }
  if (duplicates) issues.push('NON_MONOTONIC_OR_DUPLICATE_TIMESTAMPS');
  if (gaps) issues.push('CANDLE_GAPS_DETECTED');
  const latestTime = candles.at(-1)?.time ?? null;
  const ageMs = latestTime === null ? null : now - latestTime;
  if (maxAgeMs !== null && ageMs !== null && ageMs > maxAgeMs) issues.push('STALE_CANDLES');
  return { healthy: issues.length === 0, issues, candleCount: candles.length, gaps, duplicates, latestTime, ageMs };
}

export function calculateATR(candles, period = 14) {
  if (!Number.isInteger(period) || period < 1 || candles.length < period + 1) return null;
  const ranges = [];
  for (let i = candles.length - period; i < candles.length; i += 1) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    ranges.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  return ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
}
