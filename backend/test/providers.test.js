import test from 'node:test';
import assert from 'node:assert/strict';
import { BinanceProvider } from '../src/market-data/providers/binanceProvider.js';
import { TwelveDataProvider } from '../src/market-data/providers/twelveDataProvider.js';
import { MarketDataProviderRegistry } from '../src/market-data/providerRegistry.js';

test('Binance maps USD crypto tickers to USDT and normalizes klines', async () => {
  let requested = '';
  const fetchImpl = async (url) => {
    requested = String(url);
    return { ok: true, json: async () => [[1700000000000,'10','12','9','11','100']] };
  };
  const p = new BinanceProvider({ fetchImpl });
  const candles = await p.getCandles('BTCUSD', '5m', 1);
  assert.match(requested, /symbol=BTCUSDT/);
  assert.equal(candles[0].time, 1700000000000);
  assert.equal(candles[0].close, 11);
});

test('Binance quote uses actual book bid and ask', async () => {
  const p = new BinanceProvider({ fetchImpl: async () => ({ ok:true, json:async()=>({ bidPrice:'100.1', askPrice:'100.2' }) }) });
  const q = await p.getQuote('ETHUSD');
  assert.equal(q.bid, 100.1); assert.equal(q.ask, 100.2); assert.equal(q.source, 'binance'); assert.ok(Number.isFinite(q.timestamp));
});

test('Twelve Data candles normalize UTC timestamps and never fabricate bid/ask', async () => {
  const p = new TwelveDataProvider({ apiKey:'test', fetchImpl:async()=>({ ok:true, json:async()=>({ values:[{ datetime:'2026-12-17 10:00:00', open:'1', high:'2', low:'0.5', close:'1.5' }] }) }) });
  const candles = await p.getCandles('EURUSD','15m',1);
  assert.equal(candles[0].time, Date.parse('2026-12-17T10:00:00Z'));
  assert.equal(await p.getQuote('EURUSD'), null);
});

test('registry routes crypto to Binance and FX/metals to Twelve Data', () => {
  const registry = new MarketDataProviderRegistry();
  assert.equal(registry.forSymbol('BTCUSD').name, 'binance-spot');
  assert.equal(registry.forSymbol('XAUUSD').name, 'twelvedata');
  assert.equal(registry.forSymbol('GBPUSD').name, 'twelvedata');
  assert.throws(() => registry.forSymbol('UNKNOWN'), /NO_PROVIDER_ROUTE/);
});
