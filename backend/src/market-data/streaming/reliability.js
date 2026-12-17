import { timeframeMs } from '../timeframes.js';

export function reconnectDelay(attempt, { baseMs = 1000, maxMs = 60000, jitter = 0.2, random = Math.random } = {}) {
  const n = Math.max(0, Number(attempt) || 0);
  const ceiling = Math.min(maxMs, baseMs * (2 ** Math.min(n, 16)));
  return Math.max(0, Math.round(ceiling * (1 - jitter + 2 * jitter * random())));
}

/** Deduplicate and sort candles by open time; newer recovery data wins. */
export function mergeCandles(...groups) {
  const byTime = new Map();
  for (const candle of groups.flat()) {
    if (!candle || !Number.isFinite(Number(candle.time))) continue;
    byTime.set(Number(candle.time), { ...candle, time: Number(candle.time) });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function findCandleGaps(candles, timeframe, tolerance = 1.5) {
  const interval = timeframeMs(timeframe);
  const sorted = mergeCandles(candles);
  const gaps = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const delta = sorted[i].time - sorted[i - 1].time;
    if (delta > interval * tolerance) gaps.push({ from: sorted[i - 1].time + interval, to: sorted[i].time - interval, missingIntervals: Math.max(1, Math.round(delta / interval) - 1) });
  }
  return gaps;
}

export class FeedReliabilityMonitor {
  constructor({ heartbeatTimeoutMs = 45000, now = () => Date.now() } = {}) {
    this.heartbeatTimeoutMs = heartbeatTimeoutMs; this.now = now; this.providers = new Map();
  }
  connected(provider) { this.providers.set(provider, { ...(this.providers.get(provider) || {}), connected: true, connectedAt: this.now(), lastMessageAt: null, lastError: null }); }
  message(provider) { const state = this.providers.get(provider) || {}; this.providers.set(provider, { ...state, connected: true, lastMessageAt: this.now() }); }
  disconnected(provider, error = null) { const state = this.providers.get(provider) || {}; this.providers.set(provider, { ...state, connected: false, disconnectedAt: this.now(), lastError: error }); }
  status() {
    const now = this.now();
    return Object.fromEntries([...this.providers].map(([name, s]) => {
      const age = s.lastMessageAt == null ? null : now - s.lastMessageAt;
      const heartbeatHealthy = s.connected && (age == null || age <= this.heartbeatTimeoutMs);
      return [name, { ...s, heartbeatAgeMs: age, heartbeatHealthy, healthy: Boolean(s.connected && heartbeatHealthy) }];
    }));
  }
}

/** REST recovery helper. It never fabricates candles; unresolved gaps are returned explicitly. */
export async function recoverCandleHistory({ provider, symbol, timeframe, existing = [], limit = 500 }) {
  if (!provider || typeof provider.getCandles !== 'function') throw new Error('RECOVERY_PROVIDER_UNAVAILABLE');
  const recovered = await provider.getCandles(symbol, timeframe, limit);
  const merged = mergeCandles(existing, recovered);
  return { candles: merged, gaps: findCandleGaps(merged, timeframe), recoveredCount: Math.max(0, merged.length - mergeCandles(existing).length) };
}
