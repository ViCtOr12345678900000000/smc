import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySetupWithCandles } from './candleVerification.js';

const base = Array.from({length:14},(_,i)=>({open:100+i*.1,high:101+i*.1,low:99+i*.1,close:100.2+i*.1}));
test('candle verifier requires OHLC evidence and valid risk geometry',()=>{
  const rows=[...base.slice(0,-1),{open:102,high:102.2,low:99.5,close:101.9}];
  const result=verifySetupWithCandles({analysis:{side:'BUY',entry:100,sl:95,tp1:110},candles:rows,livePrice:101,symbol:'XAUUSD'});
  assert.equal(result.passed,true);
  assert.ok(result.evidence.length>0);
});
test('candle verifier rejects missing evidence and invalid RR',()=>{
  const rows=Array.from({length:14},()=>({open:100,high:101,low:99,close:100.1}));
  const result=verifySetupWithCandles({analysis:{side:'BUY',entry:100,sl:99,tp1:101},candles:rows,livePrice:100,symbol:'XAUUSD'});
  assert.equal(result.passed,false);
  assert.ok(result.reasons.length>0);
});


test('candle verifier independently validates bearish SELL-side candle evidence',()=>{
  const rows = Array.from({length:13},(_,i)=>({open:100+i*.1,high:101+i*.1,low:99+i*.1,close:100.2+i*.1}));
  rows.push({open:102.5,high:103,low:99.5,close:100});
  const result=verifySetupWithCandles({analysis:{side:'SELL',entry:101,sl:104,tp1:95},candles:rows,livePrice:101,symbol:'XAUUSD'});
  assert.equal(result.passed,true);
  assert.ok(result.evidence.includes('bearish_engulfing'));
});

test('candle verifier treats missing entry geometry as unavailable, not a zero-price entry',()=>{
  const rows = Array.from({length:14},(_,i)=>({open:100+i*.1,high:101+i*.1,low:99+i*.1,close:100.2+i*.1}));
  const result = verifySetupWithCandles({analysis:{side:'SELL',entry:null,sl:null,tp1:null},candles:rows,livePrice:100,symbol:'XAUUSD'});
  assert.equal(result.geometryAvailable,false);
  assert.equal(result.passed,false);
  assert.ok(result.reasons.some(reason=>reason.includes('geometry unavailable')));
  assert.ok(!result.reasons.some(reason=>reason.includes('more than 2%')));
});
