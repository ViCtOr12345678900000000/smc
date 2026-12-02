const cache = new Map();

// FIXED: 15s TTL was causing 429. 15m candle only changes every 15min.
const TTL = {
  '5m': 55000,
  '15m': 55000,
  '30m': 55000,
  '1H': 120000,
  '4H': 300000,
  '1D': 600000,
};

export function getCached(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.ts > (TTL[e.tf] || 55000)) {
    cache.delete(key);
    return null;
  }
  return e.data;
}

export function setCached(key, tf, data) {
  cache.set(key, { tf, data, ts: Date.now() });
}

export function clearCache() { cache.clear(); }