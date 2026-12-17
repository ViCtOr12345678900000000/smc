import test from 'node:test';
import assert from 'node:assert/strict';
import { BinanceProvider } from '../src/market-data/providers/binanceProvider.js';
import { TwelveDataProvider } from '../src/market-data/providers/twelveDataProvider.js';
import { OandaProvider } from '../src/market-data/providers/oandaProvider.js';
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

test('OANDA practice adapter normalizes candles and uses bearer authentication', async () => {
  let requestUrl = ''; let auth = '';
  const p = new OandaProvider({ apiKey:'demo-token', accountId:'demo-account', environment:'practice', fetchImpl:async (url, options) => {
    requestUrl = String(url); auth = options.headers.Authorization;
    return { ok:true, json:async()=>({ candles:[{ time:'2026-12-17T10:00:00.000000000Z', complete:true, volume:12, mid:{o:'2600.1',h:'2602',l:'2599',c:'2601.5'} }] }) };
  }});
  const candles = await p.getCandles('XAUUSD','15m',10);
  assert.match(requestUrl,/api-fxpractice\.oanda\.com\/v3\/instruments\/XAU_USD\/candles/);
  assert.equal(auth,'Bearer demo-token'); assert.equal(candles[0].close,2601.5); assert.equal(candles[0].complete,true);
});

test('OANDA quote uses account pricing bid and ask, never a synthetic spread', async () => {
  const p = new OandaProvider({ apiKey:'demo-token', accountId:'demo-account', environment:'practice', fetchImpl:async()=>({ ok:true, json:async()=>({ prices:[{ instrument:'XAG_USD', time:'2026-12-17T10:00:00Z', bids:[{price:'30.10'}], asks:[{price:'30.12'}], status:' tradeable' }] }) }) });
  const quote = await p.getQuote('XAGUSD');
  assert.equal(quote.bid,30.1); assert.equal(quote.ask,30.12); assert.equal(quote.source,'oanda');
});

test('registry routes crypto to Binance and FX/metals to OANDA', () => {
  const registry = new MarketDataProviderRegistry();
  assert.equal(registry.forSymbol('BTCUSD').name, 'binance-spot');
  assert.equal(registry.forSymbol('XAUUSD').name, 'oanda-v20');
  assert.equal(registry.forSymbol('GBPUSD').name, 'oanda-v20');
  assert.throws(() => registry.forSymbol('UNKNOWN'), /NO_PROVIDER_ROUTE/);
});
