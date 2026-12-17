const cache = new Map();

// UPGRADED: was case-sensitive — '1H' never matched '1h' from getCandles, so 1H/4H/1D all fell back to 55s.
// Now normalised to lowercase, and TTL is per-candle-timeframe, not per-call.
// 5m/15m/30m candles change often -> 55s. 1H -> 2m. 4H -> 5m. 1D -> 10m.
const TTL = {
  '5m': 55000,
  '15m': 55000,
  '30m': 55000,
  '1h': 120000,
  '4h': 300000,
  '1d': 600000,
  '1w': 600000,
};

function normTf(tf) { return String(tf || '').toLowerCase().trim(); }

export function getCached(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.ts > (TTL[normTf(e.tf)] || 55000)) {
    cache.delete(key);
    return null;
  }
  return e.data;
}

export function setCached(key, tf, data) {
  cache.set(key, { tf: normTf(tf), data, ts: Date.now() });
}

export function clearCache() { cache.clear(); }

// UPGRADED: lets callers invalidate one symbol/tf without nuking the whole cache on every settings save.
export function clearCachedFor(symbol, tf) {
  const prefix = `${String(symbol || '').toUpperCase()}-${normTf(tf)}`;
  for (const k of [...cache.keys()]) {
    if (k.startsWith(prefix)) cache.delete(k);
  }
}
