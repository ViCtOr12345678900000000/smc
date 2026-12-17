import { createHash } from 'node:crypto';

/** In-memory Gemini call gate: deduplicates identical context and rate-limits changed context per market. */
export class AnalysisGate {
  constructor({ cooldownMs = 60_000, cacheTtlMs = 300_000, now = () => Date.now() } = {}) {
    this.cooldownMs = Math.max(0, cooldownMs); this.cacheTtlMs = Math.max(0, cacheTtlMs); this.now = now;
    this.markets = new Map(); this.metrics = { callsAllowed: 0, duplicateHits: 0, cooldownBlocked: 0 };
  }
  key(input) { return `${input?.instrument ?? 'UNKNOWN'}:${input?.timeframe ?? 'UNKNOWN'}`; }
  fingerprint(input) { return createHash('sha256').update(JSON.stringify(input)).digest('hex'); }
  check(input, { force = false } = {}) {
    const key = this.key(input), fingerprint = this.fingerprint(input), previous = this.markets.get(key), now = this.now();
    if (!force && previous?.fingerprint === fingerprint && previous.cachedAt && now - previous.cachedAt <= this.cacheTtlMs) {
      this.metrics.duplicateHits += 1; return { allowed: false, reason: 'IDENTICAL_CONTEXT_CACHED', cachedResult: previous.result, retryAfterMs: 0 };
    }
    if (!force && previous?.lastCallAt && now - previous.lastCallAt < this.cooldownMs) {
      this.metrics.cooldownBlocked += 1; return { allowed: false, reason: 'MARKET_ANALYSIS_COOLDOWN', cachedResult: null, retryAfterMs: this.cooldownMs - (now - previous.lastCallAt) };
    }
    this.metrics.callsAllowed += 1;
    this.markets.set(key, { ...previous, fingerprint, lastCallAt: now, cachedAt: null, result: null });
    return { allowed: true, key, fingerprint };
  }
  store(key, fingerprint, result) {
    const current = this.markets.get(key);
    if (current?.fingerprint === fingerprint) this.markets.set(key, { ...current, cachedAt: this.now(), result });
  }
  status() { return { cooldownMs: this.cooldownMs, cacheTtlMs: this.cacheTtlMs, trackedMarkets: this.markets.size, ...this.metrics }; }
}
