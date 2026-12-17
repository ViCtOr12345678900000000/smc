const DEFAULT_PROBES = [
  { symbol: 'BTCUSD', timeframe: '1m' },
  { symbol: 'XAUUSD', timeframe: '1m' },
];

function validateCandle(candle) {
  return candle && Number.isFinite(Number(candle.time)) &&
    ['open', 'high', 'low', 'close'].every(key => Number.isFinite(Number(candle[key]))) &&
    Number(candle.high) >= Math.max(Number(candle.open), Number(candle.close), Number(candle.low)) &&
    Number(candle.low) <= Math.min(Number(candle.open), Number(candle.close), Number(candle.high));
}

export async function runMarketConnectivityCheck({ registry, probes = DEFAULT_PROBES, now = () => Date.now() }) {
  const checkedAt = new Date(now()).toISOString();
  let providerHealth;
  try {
    providerHealth = await registry.health();
  } catch (error) {
    providerHealth = { registry: { status: 'UNHEALTHY', error: error.message } };
  }

  const probeResults = await Promise.all(probes.map(async ({ symbol, timeframe }) => {
    try {
      const provider = registry.forSymbol(symbol);
      const candles = await provider.getCandles(symbol, timeframe, 5);
      const valid = Array.isArray(candles) && candles.length > 0 && candles.every(validateCandle);
      const latest = valid ? candles.reduce((a, b) => Number(a.time) > Number(b.time) ? a : b) : null;
      const ageMs = latest ? Math.max(0, now() - Number(latest.time)) : null;
      return {
        symbol, timeframe, provider: provider.name,
        status: valid ? 'DATA_RECEIVED' : 'INVALID_OR_EMPTY_DATA',
        candleCount: Array.isArray(candles) ? candles.length : 0,
        latestCandleTime: latest ? new Date(Number(latest.time)).toISOString() : null,
        latestCandleAgeMs: ageMs,
        // This is a connectivity/data-shape probe, not proof of a healthy tradable feed.
        quoteAvailable: false,
        publicationAllowed: false,
      };
    } catch (error) {
      return { symbol, timeframe, status: 'PROBE_FAILED', error: error.message, publicationAllowed: false };
    }
  }));

  const providerStates = Object.values(providerHealth || {});
  const providersHealthy = providerStates.length > 0 && providerStates.every(p => p?.status === 'HEALTHY');
  const probesReceived = probeResults.length > 0 && probeResults.every(p => p.status === 'DATA_RECEIVED');
  return {
    checkedAt,
    status: providersHealthy && probesReceived ? 'CONNECTIVITY_CHECK_PASSED' : 'CONNECTIVITY_DEGRADED',
    providerHealth,
    probes: probeResults,
    interpretation: {
      connectivityVerified: providersHealthy && probesReceived,
      tradabilityVerified: false,
      publicationAllowed: false,
      note: 'Connectivity checks do not establish bid/ask availability, candle freshness thresholds, strategy validity, probability eligibility, or trade authorization.',
    },
  };
}
