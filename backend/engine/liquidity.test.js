import test from 'node:test';
import assert from 'node:assert/strict';
import { findLiquidity } from './liquidity.js';
const bars=Array.from({length:40},(_,i)=>({open:99,high:100+(i%3)*.1,low:98-(i%2)*.1,close:99,complete:true,time:i}));
test('liquidity map exposes nearest external pools above and below live price',()=>{
 const result=findLiquidity(bars,{highs:[{index:12,price:101},{index:22,price:105},{index:30,price:103}],lows:[{index:11,price:97},{index:21,price:95},{index:31,price:96}]},.05,.5,100);
 assert.equal(result.nearestBuySideLiquidity.price,101);
 assert.equal(result.nearestSellSideLiquidity.price,97);
 assert.equal(result.liquidityTargets.above.length,3);
 assert.equal(result.liquidityTargets.below.length,3);
});
test('liquidity map excludes incomplete and stale candles from its working series',()=>{
 const result=findLiquidity([...bars,{...bars.at(-1),high:200,complete:false}],{highs:[{index:30,price:103}],lows:[{index:31,price:96}]},.05,.5,100);
 assert.equal(result.referencePrice,100);
});
