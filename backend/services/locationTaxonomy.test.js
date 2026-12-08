import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLocationTaxonomy } from './gemini.js';

test('OB, breaker, FVG and S/R cannot remain reaction zones',()=>{
 const p=normalizeLocationTaxonomy({reactionZones:[
  {id:'rz',type:'BULLISH_REACTION',low:10,high:12},
  {id:'ob',type:'BULLISH OB',low:10,high:12},
  {id:'bb',type:'BEARISH BREAKER',low:13,high:14},
  {id:'fvg',type:'BULLISH FVG',low:15,high:16},
  {id:'sr',type:'MAJOR RESISTANCE',low:17,high:18}
 ],activeZone:{id:'ob',type:'BULLISH OB',low:10,high:12}});
 assert.deepEqual(p.reactionZones.map(z=>z.id),['rz']);
 assert.equal(p.orderBlocks[0].id,'ob'); assert.equal(p.breakerBlocks[0].id,'bb');
 assert.equal(p.fairValueGaps[0].id,'fvg'); assert.equal(p.geminiSR[0].type,'RESISTANCE');
 assert.equal(p.activeZone,null);
});

test('overlapping categories retain separate classification',()=>{
 const p=normalizeLocationTaxonomy({reactionZones:[{id:'rz',type:'BULLISH_REACTION',low:10,high:12},{id:'ob',type:'BULLISH_OB',low:10,high:12}]});
 assert.equal(p.reactionZones.length,1); assert.equal(p.orderBlocks.length,1);
 assert.deepEqual([p.reactionZones[0].low,p.reactionZones[0].high],[p.orderBlocks[0].low,p.orderBlocks[0].high]);
});

import { slimHints } from './gemini.js';
test('V5 passes engine score breakdown to Gemini without engine direction or trade levels',()=>{
 const hints=slimHints({symbol:'XAUUSD',entryTf:'1H',engineContext:{score:{total:16,grade:'A',breakdown:{reactionLocation:4,structure:3}},score20:16,scoreBreakdown:{reactionLocation:4,structure:3},direction:'Bullish',entry:2500,sl:2490,tp1:2520,rr:2,structure:{type:'BOS_UP'},orderBlocks:[]}});
 assert.equal(hints.engineScore20,16); assert.equal(hints.engineGrade,'A'); assert.equal(hints.engineScoreBreakdown.reactionLocation,4);
 assert.equal('engineDirection' in hints,false); assert.equal('engineEntry' in hints,false); assert.equal('engineSL' in hints,false); assert.equal('engineTP1' in hints,false);
});
