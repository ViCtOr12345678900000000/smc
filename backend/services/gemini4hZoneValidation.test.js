import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePrimary4HReactionZones } from './gemini.js';

function makeBars(direction='bull') {
  const lows=[100,98,96,97,94,90,93,96,100,104,108,110,111,112,113];
  const highs=[104,102,100,101,98,96,97,100,104,108,112,114,115,116,117];
  return lows.map((low,i)=>{
    let high=highs[i], open=low+2, close=low+3;
    if (i===5) { open=95; close=94; high=96; }
    if (i>5) { open=low+1; close=high-1; }
    return {open,high,low,close,complete:true,time:i};
  });
}

test('accepts a 4H demand zone only when origin and displacement are evidenced',()=>{
  const candles=makeBars();
  const result=validatePrimary4HReactionZones([{type:'BULLISH_REACTION',direction:'Bullish',timeframe:'4H',low:90,high:95}],candles);
  assert.equal(result.valid.length,1);
  assert.equal(result.valid[0].verified4HOrigin,true);
  assert.equal(result.rejected.length,0);
});

test('rejects a convenient nearby bullish band without a swing-origin displacement',()=>{
  const candles=Array.from({length:20},(_,i)=>({open:100,high:101,low:99,close:100,complete:true,time:i}));
  const result=validatePrimary4HReactionZones([{type:'BULLISH_REACTION',direction:'Bullish',timeframe:'4H',low:99,high:100}],candles);
  assert.equal(result.valid.length,0);
  assert.match(result.rejected[0].reason,/No verifiable 4H demand origin/);
});

test('rejects lower-timeframe zones from the primary 4H reaction map',()=>{
  const result=validatePrimary4HReactionZones([{type:'BEARISH_REACTION',direction:'Bearish',timeframe:'1H',low:99,high:101}],makeBars());
  assert.equal(result.valid.length,0);
  assert.match(result.rejected[0].reason,/explicit 4H timeframe/);
});

test('does not validate Gemini 4H reaction zones using candles not explicitly marked complete',()=>{
  const forming=makeBars().map(({complete,...c})=>c);
  const result=validatePrimary4HReactionZones([{type:'BULLISH_REACTION',direction:'Bullish',timeframe:'4H',low:90,high:95}],forming);
  assert.equal(result.valid.length,0);
  assert.match(result.rejected[0].reason,/Insufficient completed 4H candle history/);
});
