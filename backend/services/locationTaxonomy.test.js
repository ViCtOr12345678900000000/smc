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


test('Gemini receives one unified feed and cannot define separate locations', async()=>{
 const fs=await import('node:fs/promises');
 const route=await fs.readFile(new URL('../routes/analysis.js',import.meta.url),'utf8');
 assert.match(route,/const geminiIndependentFeed = \{ symbol, tf:entryTf, entryTf, setupTf, setupLabel:dataFeed\.setupLabel, price:livePrice, livePrice, system:'HYBRID', signalOrigin:'HYBRID' \}/);
 assert.match(route,/evaluateHybridTrade\(/);
 assert.doesNotMatch(route,/interpretWithGemini\(\{[^}]*engineContext/s);
});

test('Gemini S/R validates band geometry and applies evidence-based major classification',()=>{
 const p=normalizeLocationTaxonomy({geminiSR:[
  {id:'major-valid',type:'RESISTANCE',price:100,low:99,high:101,pivotTouches:2,reactionTouches:0,touches:2,departureATR:1.2,classification:'MINOR'},
  {id:'major-weak',type:'SUPPORT',price:90,low:89,high:91,pivotTouches:1,reactionTouches:0,touches:1,departureATR:1.4,classification:'MAJOR'},
  {id:'bad-geometry',type:'RESISTANCE',price:110,low:111,high:112}
 ]});
 assert.equal(p.geminiSR.length,2);
 assert.equal(p.geminiSR.find(z=>z.id==='major-valid').classification,'MAJOR');
 assert.equal(p.geminiSR.find(z=>z.id==='major-weak').classification,'MINOR');
});
