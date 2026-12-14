import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketLocations, buildFallbackReactionZones } from './marketLocations.js';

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
  assert.ok(map.reactionZones.every(z=>z.source==='WICK_REJECTION_ORIGIN'));
  assert.ok(map.reactionZones.every(z=>z.isTradeSignal===false));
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


test('fallback reaction origins are mapped and labelled unvalidated when strict displacement filter finds none', () => {
  const candles = [];
  let price = 100;
  for (let i = 0; i < 40; i++) {
    const open = price;
    const close = price + (i % 2 === 0 ? 0.12 : -0.10);
    candles.push({ time: i + 1, open, high: Math.max(open, close) + 0.2, low: Math.min(open, close) - 0.2, close });
    price = close;
  }
  // Insert clear local swing extremes without the required post-origin displacement.
  candles[20] = { ...candles[20], low: candles[20].open - 0.8, high: candles[20].open + 0.15 };
  candles[28] = { ...candles[28], high: candles[28].open + 0.8, low: candles[28].open - 0.15 };
  const fallback = buildFallbackReactionZones(candles, 1, '4H');
  assert.ok(fallback.length > 0);
  assert.ok(fallback.every(z => z.source === 'SWING_ORIGIN_FALLBACK' && z.validated === false && z.validationStatus === 'UNVALIDATED'));
});
