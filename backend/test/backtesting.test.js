import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTransactionCosts, evaluateBacktest, walkForwardEvaluation } from '../src/services/backtesting.js';

test('transaction costs convert to R and reduce gross return',()=>{
 const r=applyTransactionCosts({riskDistance:10,grossR:2,spreadCost:1,slippageCost:0.5,commissionCost:0.5});
 assert.equal(r.costR,0.2); assert.equal(r.netR,1.8);
});
test('invalid or negative costs are rejected',()=>{
 assert.equal(applyTransactionCosts({riskDistance:10,grossR:1,spreadCost:-1}).status,'INVALID_COST_INPUT');
});
test('backtest uses chronological holdout and includes costs',()=>{
 const records=Array.from({length:100},(_,i)=>({timestamp:i+1,outcome:i%2?'WIN':'LOSS',grossR:i%2?1:-1,riskDistance:10,spreadCost:1,predictedProbability:0.5,strategy:'FVG',symbol:'XAUUSD',timeframe:'15m'}));
 const r=evaluateBacktest(records,{minSamples:10,minTrainSize:10,folds:3});
 assert.equal(r.split.method,'CHRONOLOGICAL_NO_SHUFFLE'); assert.equal(r.holdout.sampleSize,30); assert.equal(r.publication.probabilityAuthorized,false); assert.ok(Math.abs(r.holdout.totalCostsR-3)<1e-9);
});
test('walk-forward rejects insufficient history',()=>{
 assert.equal(walkForwardEvaluation([{timestamp:1,netR:1}],{}).status,'INSUFFICIENT_DATA');
});
test('walk-forward folds advance chronologically',()=>{
 const rows=Array.from({length:60},(_,i)=>({timestamp:i,netR:1}));
 const r=walkForwardEvaluation(rows,{folds:3,minTrainSize:20});
 assert.equal(r.status,'COMPLETED'); assert.equal(r.folds.length,3); assert.ok(r.folds[1].testStartsAt>r.folds[0].testStartsAt);
});
