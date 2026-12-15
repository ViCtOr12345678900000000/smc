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
