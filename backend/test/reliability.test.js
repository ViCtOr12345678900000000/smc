import test from 'node:test';
import assert from 'node:assert/strict';
import { reconnectDelay, mergeCandles, findCandleGaps, FeedReliabilityMonitor, recoverCandleHistory } from '../src/market-data/streaming/reliability.js';

test('reconnect delay grows exponentially, caps, and applies bounded jitter', () => {
  assert.equal(reconnectDelay(0,{baseMs:1000,maxMs:8000,jitter:0,random:()=>0.5}),1000);
  assert.equal(reconnectDelay(3,{baseMs:1000,maxMs:8000,jitter:0,random:()=>0.5}),8000);
  assert.equal(reconnectDelay(9,{baseMs:1000,maxMs:8000,jitter:0,random:()=>0.5}),8000);
  assert.equal(reconnectDelay(0,{baseMs:1000,maxMs:8000,jitter:0.2,random:()=>0}),800);
});

test('merge deduplicates timestamps, favors later source and sorts', () => {
  const out=mergeCandles([{time:60000,close:2},{time:0,close:1}],[{time:60000,close:3}]);
  assert.deepEqual(out.map(x=>x.time),[0,60000]); assert.equal(out[1].close,3);
});

test('gap detection reports missing intervals', () => {
  const gaps=findCandleGaps([{time:0},{time:180000}], '1m');
  assert.equal(gaps.length,1); assert.equal(gaps[0].missingIntervals,2);
});

test('heartbeat monitor marks disconnected and stale providers unhealthy', () => {
  let now=1000; const m=new FeedReliabilityMonitor({heartbeatTimeoutMs:500,now:()=>now});
  m.connected('feed'); m.message('feed'); assert.equal(m.status().feed.healthy,true);
  now=1600; assert.equal(m.status().feed.heartbeatHealthy,false);
  m.disconnected('feed','socket closed'); assert.equal(m.status().feed.connected,false);
});

test('recovery merges REST candles without inventing data and reports remaining gaps', async () => {
  const provider={getCandles:async()=>[{time:0,close:10},{time:60000,close:11},{time:120000,close:12}]};
  const r=await recoverCandleHistory({provider,symbol:'BTCUSDT',timeframe:'1m',existing:[{time:0,close:9}]});
  assert.equal(r.candles.length,3); assert.equal(r.candles[0].close,10); assert.equal(r.recoveredCount,2); assert.deepEqual(r.gaps,[]);
});
