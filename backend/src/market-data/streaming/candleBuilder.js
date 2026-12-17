const DURATIONS = { '1m':60_000, '5m':300_000, '15m':900_000, '30m':1_800_000, '1h':3_600_000, '4h':14_400_000 };

/** Builds candles from observed trades/last-price ticks only. A candle is emitted only after its interval closes. */
export class CandleBuilder {
  constructor({ timeframes = ['1m','5m','15m'], onClosed = () => {}, onUpdate = () => {} } = {}) {
    this.timeframes = timeframes; this.onClosed = onClosed; this.onUpdate = onUpdate; this.current = new Map();
    for (const tf of timeframes) if (!DURATIONS[tf]) throw new Error(`UNSUPPORTED_STREAM_TIMEFRAME:${tf}`);
  }
  push({ symbol, price, timestamp = Date.now(), volume = null, source = 'stream' }) {
    const p = Number(price), ts = Number(timestamp);
    if (!symbol || !Number.isFinite(p) || p <= 0 || !Number.isFinite(ts)) throw new Error('INVALID_STREAM_TICK');
    const closed = [];
    for (const timeframe of this.timeframes) {
      const duration = DURATIONS[timeframe], start = Math.floor(ts / duration) * duration;
      const key = `${symbol}:${timeframe}`, prior = this.current.get(key);
      if (prior && start < prior.time) continue; // ignore out-of-order ticks
      if (prior && start > prior.time) {
        const candle = { ...prior, complete: true, closedAt: start, source };
        closed.push(candle); this.onClosed(candle, timeframe);
        this.current.delete(key);
      }
      const active = this.current.get(key);
      if (!active) this.current.set(key, { symbol, timeframe, time: start, open: p, high: p, low: p, close: p, volume: volume == null ? null : Number(volume), tickCount: 1, source });
      else { active.high = Math.max(active.high, p); active.low = Math.min(active.low, p); active.close = p; active.tickCount += 1; if (volume != null) active.volume = (active.volume ?? 0) + Number(volume); }
      this.onUpdate({ ...this.current.get(key), complete: false }, timeframe);
    }
    return closed;
  }
  snapshot() { return [...this.current.values()].map(c => ({ ...c, complete: false })); }
}
