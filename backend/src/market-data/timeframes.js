export const TIMEFRAMES = Object.freeze({
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000,
});

export function timeframeMs(timeframe) {
  const value = TIMEFRAMES[timeframe];
  if (!value) throw new RangeError(`Unsupported timeframe: ${timeframe}`);
  return value;
}

/** Aggregate lower-timeframe candles into UTC-aligned bars. Input must be ordered and complete. */
export function aggregateCandles(candles, targetTimeframe) {
  const interval = timeframeMs(targetTimeframe);
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const buckets = new Map();
  for (const candle of candles) {
    const bucket = Math.floor(candle.time / interval) * interval;
    const current = buckets.get(bucket);
    if (!current) buckets.set(bucket, { time: bucket, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume ?? null, complete: true, _count: 1 });
    else {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
      if (current.volume !== null && candle.volume !== null) current.volume += candle.volume;
      else current.volume = null;
      current._count += 1;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time).map(({ _count, ...bar }) => ({ ...bar, sourceBars: _count }));
}

export function filterCompletedCandles(candles, timeframe, now = Date.now()) {
  const interval = timeframeMs(timeframe);
  return candles.filter((c) => c.time + interval <= now);
}
