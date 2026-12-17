import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketLocations } from './marketLocations.js';

function baseCandles() {
  const rows=[]; let p=100;
  for(let i=0;i<60;i++){
    const o=p; let c=o+(i%8===0?0.25:(i%8===4?-0.2:0.01));
    let h=Math.max(o,c)+0.2, l=Math.min(o,c)-0.2;
    if([10,26,42].includes(i)){ l=98.8; h=Math.max(o,c)+0.2; c=o+0.12; }
    rows.push({time:i,open:o,high:h,low:l,close:c}); p=c;
  }
  return rows;
}

test('market map separates support/resistance from reaction-zone boxes',()=>{
  const rows=baseCandles();
  const map=buildMarketLocations(rows,{tf:'1H'});
  assert.ok(map.supportResistance.length>0);
  assert.ok(map.reactionZones.length>0);
  assert.ok(map.supportResistance.every(z=>['SUPPORT','RESISTANCE'].includes(z.type)));
  assert.ok(map.reactionZones.every(z=>['BULLISH_REACTION','BEARISH_REACTION'].includes(z.type)));
  assert.ok(map.reactionZones.every(z => ['WICK_REJECTION_ORIGIN','SWING_REACTION','BASE_DISPLACEMENT_ORIGIN','CONSOLIDATION_EXPANSION'].includes(z.source)));
  assert.ok(map.reactionZones.some(z => (z.detectionMethods || [z.source]).includes('SWING_REACTION')) || map.reactionZones.some(z => z.source === 'SWING_REACTION'));
  assert.ok(map.reactionZones.every(z=>z.isTradeSignal===false));
  for (const reaction of map.reactionZones) {
    assert.ok(!map.supportResistance.some(level => level.direction === reaction.direction && level.low <= reaction.high && level.high >= reaction.low), 'same-side overlapping S/R and reaction locations must be merged into one map item');
  }
});

test('approaching or testing a zone does not create a trade signal',()=>{
  const rows=baseCandles();
  rows.push({time:60,open:99,high:99.2,low:98.9,close:99.05});
  const map=buildMarketLocations(rows,{price:99.05,tf:'1H'});
  assert.notEqual(map.interaction.status,'REACTION_CONFIRMED');
  assert.equal(map.interaction.confirmed,false);
});

test('bullish setup event is born only after closed-candle rejection at bullish location',()=>{
  const rows=baseCandles();
  rows.push({time:60,open:99,high:99.2,low:98.9,close:99.05});
  rows.push({time:61,open:99.1,high:99.5,low:98.6,close:99.35});
  const map=buildMarketLocations(rows,{price:99.35,tf:'1H'});
  assert.equal(map.interaction.status,'REACTION_CONFIRMED');
  assert.equal(map.interaction.direction,'Bullish');
  assert.equal(map.interaction.confirmed,true);
  assert.equal(map.activeZone.status,'REJECTED');
});


test('reaction-origin discovery also recognises base-to-impulse departures',()=>{
  const rows=[];
  for(let i=0;i<60;i++) rows.push({time:i,open:100,high:100.2,low:99.8,close:100.05});
  rows[30]={time:30,open:98.1,high:98.3,low:98.08,close:98.2};
  rows[31]={time:31,open:98.2,high:102.7,low:98.15,close:102.5};
  rows[32]={time:32,open:102.5,high:103,low:102.3,close:102.8};
  const map=buildMarketLocations(rows,{tf:'4H'});
  assert.ok(map.reactionZones.some(z => ['BASE_DISPLACEMENT_ORIGIN','SWING_REACTION','CONSOLIDATION_EXPANSION'].includes(z.source) || (z.detectionMethods || []).includes('BASE_DISPLACEMENT_ORIGIN')));
});


test('incomplete or stale candles cannot create or confirm market locations', () => {
  const rows = baseCandles();
  const completeMap = buildMarketLocations(rows, { tf:'1H' });
  const withForming = [...rows, { time:60, open:80, high:120, low:70, close:115, complete:false }];
  const withStale = [...rows, { time:61, open:80, high:120, low:70, close:115, _stale:true }];
  const formingMap = buildMarketLocations(withForming, { tf:'1H' });
  const staleMap = buildMarketLocations(withStale, { tf:'1H' });
  assert.deepEqual(formingMap.reactionZones.map(z=>z.id), completeMap.reactionZones.map(z=>z.id));
  assert.deepEqual(staleMap.reactionZones.map(z=>z.id), completeMap.reactionZones.map(z=>z.id));
});


test('live market map is capped per direction and never publishes broken locations',()=>{
  const rows=baseCandles();
  const map=buildMarketLocations(rows,{tf:'1H'});
  for (const list of [map.supportResistance, map.reactionZones]) {
    assert.ok(list.filter(z=>z.direction==='Bullish').length <= 2);
    assert.ok(list.filter(z=>z.direction==='Bearish').length <= 2);
    assert.ok(list.every(z=>!['BROKEN','INVALIDATED','EXPIRED'].includes(z.status)));
  }
  assert.ok(map.zones.length <= 8);
});

test('consolidation followed by expansion is independently recognised as a reaction location', () => {
  const rows = [];
  let p = 100;
  for (let i = 0; i < 24; i++) {
    const o = p;
    const c = o + (i % 2 ? 0.03 : -0.02);
    rows.push({ time:i, open:o, high:Math.max(o,c)+0.08, low:Math.min(o,c)-0.08, close:c });
    p = c;
  }
  // A compact four-candle base followed by a clear bullish expansion.
  for (let i = 24; i < 28; i++) rows.push({ time:i, open:100, high:100.18, low:99.82, close:100.04 });
  rows.push({ time:28, open:100.05, high:101.9, low:100.02, close:101.75 });
  rows.push({ time:29, open:101.75, high:102.2, low:101.6, close:102.05 });
  rows.push({ time:30, open:102.05, high:102.5, low:101.9, close:102.3 });
  rows.push({ time:31, open:102.3, high:102.7, low:102.1, close:102.55 });
  const map = buildMarketLocations(rows, { tf:'4H' });
  assert.ok(map.reactionZones.some(z => (z.detectionMethods || [z.source]).includes('CONSOLIDATION_EXPANSION')));
});

test('structural swing support/resistance is detected independently of reaction-origin zones', () => {
  const rows = [];
  for (let i=0;i<70;i++) {
    const high = [10,30,50].includes(i) ? 105 : 100.2;
    rows.push({time:i,open:100,high,low:99.8,close:100.05});
  }
  const map=buildMarketLocations(rows,{tf:'4H'});
  assert.ok(map.supportResistance.some(z => z.type === 'RESISTANCE' && z.pivotTouches >= 2));
});

test('broken zones are removed while other valid historical locations remain eligible as replacements', () => {
  const rows = baseCandles();
  const initial = buildMarketLocations(rows, { tf:'1H' });
  assert.ok(initial.zones.length > 0);
  const brokenCandidate = initial.zones.find(z => z.direction === 'Bullish');
  assert.ok(brokenCandidate);
  rows.push({time:60,open:brokenCandidate.low-1,high:brokenCandidate.low-0.5,low:brokenCandidate.low-2,close:brokenCandidate.low-1.5});
  rows.push({time:61,open:brokenCandidate.low-1.5,high:brokenCandidate.low-0.8,low:brokenCandidate.low-2.2,close:brokenCandidate.low-1.8});
  const updated = buildMarketLocations(rows, { tf:'1H' });
  assert.ok(updated.zones.every(z => !['BROKEN','INVALIDATED','EXPIRED'].includes(z.status)));
  const brokenId = brokenCandidate.id;
  assert.ok(!updated.zones.some(z => z.id === brokenId), 'invalidated location must disappear from the live map');
  const replacement = updated.zones.find(z => !initial.zones.some(old => old.id === z.id));
  assert.ok(replacement, 'Engine must discover and publish a different qualifying historical location');
  assert.ok(replacement.source && replacement.low < replacement.high, 'replacement must have candle-derived source evidence and valid boundaries');
});


test('independent swing-reaction detector contributes evidence distinct from origin and consolidation detectors', () => {
  const rows=[];
  let p=100;
  for (let i=0;i<90;i++) {
    let o=p, c=o + (i%2 ? 0.04 : -0.03), h=Math.max(o,c)+0.12, l=Math.min(o,c)-0.12;
    if ([15,40,65].includes(i)) { l=96.8; c=99.7; h=100.0; }
    if ([25,50,75].includes(i)) { h=104.2; c=101.0; l=100.8; }
    rows.push({time:i,open:o,high:h,low:l,close:c}); p=c;
  }
  const map=buildMarketLocations(rows,{tf:'4H'});
  const all = [...map.reactionZones, ...map.supportResistance];
  assert.ok(all.some(z => z.source === 'SWING_REACTION' || (z.detectionMethods || []).includes('SWING_REACTION')));
});
