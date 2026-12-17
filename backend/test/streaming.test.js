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
