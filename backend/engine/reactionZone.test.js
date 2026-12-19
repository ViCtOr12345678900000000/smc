import test from 'node:test';
import assert from 'node:assert/strict';
import { runReactionZoneEngine } from './reactionZone.js';

test('reaction-zone fallback IDs are structural rather than array-index based', () => {
  const zoneA={type:'SUPPORT',direction:'Bullish',low:99,high:100,tf:'1H',source:'CONFIRMED_SWING_CLUSTER',originTime:1700000000};
  const zoneB={type:'RESISTANCE',direction:'Bearish',low:105,high:106,tf:'1H',source:'CONFIRMED_SWING_CLUSTER',originTime:1700003600};
  const first=runReactionZoneEngine({symbol:'XAUUSD',tf:'1H',price:100,atr:1,zones:[zoneA,zoneB]});
  const shifted=runReactionZoneEngine({symbol:'XAUUSD',tf:'1H',price:100,atr:1,zones:[{type:'FVG',low:102,high:103,tf:'1H'},zoneA,zoneB]});
  const ids=new Set(shifted.zones.map(zone=>zone.id));
  assert.ok(ids.has(first.zones.find(zone=>zone.type==='SUPPORT').id));
  assert.ok(ids.has(first.zones.find(zone=>zone.type==='RESISTANCE').id));
  assert.notEqual(first.zones.find(zone=>zone.type==='SUPPORT').id,first.zones.find(zone=>zone.type==='RESISTANCE').id);
});

test('reaction-zone fallback safely drops zones without stable structural information', () => {
  const result=runReactionZoneEngine({symbol:'XAUUSD',tf:'1H',price:100,atr:1,zones:[{type:'UNKNOWN'}]});
  assert.equal(result.zones.length,0);
});
