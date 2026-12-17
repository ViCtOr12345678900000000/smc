import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketLocations } from '../src/engines/v92/marketLocations.js';
import { runReactionZoneEngine } from '../src/engines/v92/reactionZone.js';
import { detectInstitutional4HReactionZones } from '../src/engines/v92/institutionalReactionZones.js';

function candles(count=80) {
  return Array.from({length:count},(_,i)=>{
    const base=100+Math.sin(i/4)*3+i*.08;
    return {time:i+1,open:base,high:base+1.2,low:base-1.1,close:base+(i%3===0?.6:-.2),complete:true};
  });
}

test('V9.2 market-location engine returns independent S/R and reaction-zone maps',()=>{
  const rows=candles(); const result=buildMarketLocations(rows,{price:rows.at(-1).close,tf:'30m'});
  assert.ok(Array.isArray(result.supportResistance));
  assert.ok(Array.isArray(result.reactionZones));
  assert.ok(result.interaction && typeof result.interaction.confirmed==='boolean');
  assert.equal(result.isTradeSignal,undefined);
});

test('reaction-zone proximity engine does not convert a zone interaction into a trade signal',()=>{
 const result=runReactionZoneEngine({price:101,zones:[{id:'z1',type:'BULLISH_REACTION',low:100,high:102}],atr:1});
 assert.ok(result.zones.length===1);
 assert.equal(result.activeZone?.id,'z1');
 assert.equal(result.isTradeSignal,undefined);
});

test('institutional reaction zones require sufficient completed 4H history',()=>{
 const result=detectInstitutional4HReactionZones(candles(20),101);
 assert.deepEqual(result.zones,[]);
 assert.equal(result.diagnostics.reason,'INSUFFICIENT_4H_HISTORY');
});
