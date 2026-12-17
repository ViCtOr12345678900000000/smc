import test from 'node:test';
import assert from 'node:assert/strict';
import { runMarketConnectivityCheck } from '../src/services/marketConnectivity.js';

const candle = { time: 1_800_000_000_000, open: 100, high: 102, low: 99, close: 101 };

test('connectivity check reports provider and valid candle receipt without authorizing publication', async () => {
  const registry = {
    health: async () => ({ crypto: { status: 'HEALTHY' }, fxMetals: { status: 'HEALTHY' } }),
    forSymbol: () => ({ name: 'mock-provider', getCandles: async () => [candle] }),
  };
  const result = await runMarketConnectivityCheck({ registry, probes: [{ symbol: 'BTCUSD', timeframe: '1m' }], now: () => 1_800_000_000_100 });
  assert.equal(result.status, 'CONNECTIVITY_CHECK_PASSED');
  assert.equal(result.probes[0].status, 'DATA_RECEIVED');
  assert.equal(result.interpretation.tradabilityVerified, false);
  assert.equal(result.interpretation.publicationAllowed, false);
});

test('connectivity check fails closed on invalid candle payload', async () => {
  const registry = {
    health: async () => ({ crypto: { status: 'HEALTHY' } }),
    forSymbol: () => ({ name: 'mock-provider', getCandles: async () => [{ ...candle, high: 90 }] }),
  };
  const result = await runMarketConnectivityCheck({ registry, probes: [{ symbol: 'BTCUSD', timeframe: '1m' }] });
  assert.equal(result.status, 'CONNECTIVITY_DEGRADED');
  assert.equal(result.probes[0].status, 'INVALID_OR_EMPTY_DATA');
  assert.equal(result.interpretation.publicationAllowed, false);
});

test('connectivity check captures provider request failures', async () => {
  const registry = {
    health: async () => ({ crypto: { status: 'UNHEALTHY' } }),
    forSymbol: () => ({ name: 'mock-provider', getCandles: async () => { throw new Error('timeout'); } }),
  };
  const result = await runMarketConnectivityCheck({ registry, probes: [{ symbol: 'BTCUSD', timeframe: '1m' }] });
  assert.equal(result.probes[0].status, 'PROBE_FAILED');
  assert.equal(result.status, 'CONNECTIVITY_DEGRADED');
});
