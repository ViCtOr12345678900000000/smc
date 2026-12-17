import test from 'node:test';
import assert from 'node:assert/strict';
import { CandleBuilder } from '../src/market-data/streaming/candleBuilder.js';
import { MarketStreamManager } from '../src/market-data/streaming/marketStreamManager.js';

test('candle builder emits only after a real tick enters the next interval',()=>{
  const closed=[]; const b=new CandleBuilder({timeframes:['1m'],onClosed:c=>closed.push(c)});
  b.push({symbol:'XAUUSD',price:100,timestamp:0});
  assert.equal(closed.length,0);
  b.push({symbol:'XAUUSD',price:102,timestamp:60_000});
  assert.equal(closed.length,1); assert.equal(closed[0].open,100); assert.equal(closed[0].close,100); assert.equal(closed[0].complete,true);
  assert.equal(b.snapshot()[0].open,102);
});

test('candle builder ignores out-of-order ticks',()=>{
  const b=new CandleBuilder({timeframes:['1m']});
  b.push({symbol:'BTCUSD',price:10,timestamp:60_000});
  b.push({symbol:'BTCUSD',price:5,timestamp:30_000});
  assert.equal(b.snapshot()[0].close,10);
});

test('invalid tick rejected; no synthetic candle is created',()=>{
  const b=new CandleBuilder({timeframes:['1m']});
  assert.throws(()=>b.push({symbol:'BTCUSD',price:NaN,timestamp:0}),/INVALID_STREAM_TICK/);
  assert.deepEqual(b.snapshot(),[]);
});

test('stream manager exposes unavailable websocket honestly',()=>{
  const m=new MarketStreamManager({instruments:['BTCUSD'],WebSocketImpl:null});
  m.start(); assert.equal(m.status().started,true); assert.equal(m.status().webSocketAvailable,false); assert.equal(m.status().recentErrors[0].message,'NATIVE_WEBSOCKET_UNAVAILABLE'); m.stop();
});


test('candle builder emits forming candle updates from observed ticks', () => {
  const updates=[]; const builder=new CandleBuilder({timeframes:['1m'],onUpdate:c=>updates.push(c)});
  builder.push({symbol:'XAUUSD',price:2000,timestamp:60000});
  builder.push({symbol:'XAUUSD',price:2001,timestamp:61000});
  assert.equal(updates.length,2); assert.equal(updates.at(-1).complete,false); assert.equal(updates.at(-1).high,2001);
});

test('OANDA pricing stream forwards real bid/ask quotes and forming candles', async () => {
  let streamController;
  const body = new ReadableStream({ start(controller) { streamController = controller; } });
  const provider = {
    apiKey: 'test-key', accountId: 'test-account', streamUrl: 'https://stream-fxpractice.oanda.com',
    instrumentFor: () => 'XAU_USD',
    fetchImpl: async () => new Response(body, { status: 200 }),
  };
  const manager = new MarketStreamManager({ instruments: ['XAUUSD'], timeframes: ['1m'], WebSocketImpl: null, oandaProvider: provider });
  const quotes=[]; const candles=[]; manager.on('quote',q=>quotes.push(q)); manager.on('candle',c=>candles.push(c));
  manager.start();
  await new Promise(resolve=>setTimeout(resolve,10));
  streamController.enqueue(new TextEncoder().encode(JSON.stringify({type:'PRICE',instrument:'XAU_USD',time:'2026-12-17T15:00:10.000Z',bids:[{price:'2000.10'}],asks:[{price:'2000.30'}]})+'\n'));
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(quotes.length,1); assert.ok(Math.abs(quotes[0].mid-2000.2)<1e-8); assert.equal(quotes[0].source,'oanda_stream');
  assert.ok(candles.some(c=>c.complete===false&&c.symbol==='XAUUSD'));
  manager.stop(); streamController.close();
});
