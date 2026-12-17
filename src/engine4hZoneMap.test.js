import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEngine4HZoneMap } from './index.js';

test('Engine 4H map exposes both bullish and bearish structural zones independently',()=>{
  const candles=[];
  for(let i=0;i<100;i++){
    const mid=100+Math.sin(i*Math.PI/6)*3+i*.015;
    const open=mid+Math.sin(i)*.2, close=mid+Math.cos(i)*.2;
    candles.push({time:i,open,high:Math.max(open,close)+.25,low:Math.min(open,close)-.25,close,complete:true});
  }
  const map=buildEngine4HZoneMap(candles,candles,100,1);
  assert.ok(map?.bullishZone, 'bullish structural side is present');
  assert.ok(map?.bearishZone, 'bearish structural side is present');
  assert.equal(map.owner,'SMC_ENGINE');
  assert.equal(map.independentOfGemini,true);
  assert.ok(map.reactionZones.every(z=>z.isTradeSignal===false));
});


test('live price inside Engine 4H zone is marked TESTING without inventing a closed-candle rejection',()=>{
  const candles=[];
  for(let i=0;i<100;i++){
    const mid=100+Math.sin(i*Math.PI/6)*3+i*.015;
    const open=mid+Math.sin(i)*.2, close=mid+Math.cos(i)*.2;
    candles.push({time:i,open,high:Math.max(open,close)+.25,low:Math.min(open,close)-.25,close,complete:true});
  }
  const initial=buildEngine4HZoneMap(candles,candles,100,1);
  const bullish=initial.bullishZone;
  assert.ok(bullish);
  const flatEntry=Array.from({length:20},(_,i)=>({time:200+i,open:100,high:100.1,low:99.9,close:100,complete:true}));
  const map=buildEngine4HZoneMap(candles,flatEntry,(Number(bullish.low)+Number(bullish.high))/2,1);
  const touched=map.zones.find(z=>z.direction==='Bullish');
  assert.equal(touched.livePriceInside,true);
  assert.equal(touched.status,'TESTING');
  assert.equal(touched.rejectionPatterns.length,0);
  assert.equal(map.interaction.confirmed,false);
});
