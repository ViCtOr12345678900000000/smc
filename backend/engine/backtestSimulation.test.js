import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateTradeOutcome, inferEntryOrderType } from './backtestSimulation.js';

test('market entry fills at next candle open rather than waiting for a limit touch', () => {
  const candles = [{close:100},{open:102,low:101,high:104}];
  const result = simulateTradeOutcome(candles,0,{entry:100,sl:95,tp1:110,isBuy:true,orderType:'MARKET'});
  assert.equal(result.filled,true);
  assert.equal(result.fillPrice,102);
  assert.equal(result.fillIndex,1);
});

test('buy limit only fills on a retracement to its price', () => {
  const candles = [{close:100},{open:101,low:99,high:103}];
  const result = simulateTradeOutcome(candles,0,{entry:100,sl:95,tp1:110,isBuy:true,orderType:'BUY LIMIT'});
  assert.equal(result.filled,true);
  assert.equal(result.fillPrice,100);
});

test('buy stop fills only when price trades through the stop entry', () => {
  const candles = [{close:100},{open:100,low:99,high:102}];
  const result = simulateTradeOutcome(candles,0,{entry:101,sl:96,tp1:111,isBuy:true,orderType:'BUY STOP'});
  assert.equal(result.filled,true);
  assert.equal(result.fillPrice,101);
});

test('unfilled limit entry remains untraded', () => {
  const candles = [{close:100},{open:101,low:100.5,high:103}];
  const result = simulateTradeOutcome(candles,0,{entry:99,sl:95,tp1:105,isBuy:true,orderType:'BUY LIMIT'});
  assert.equal(result.filled,false);
  assert.equal(result.outcome,null);
});

test('stop is counted first when stop and target are both touched in one candle', () => {
  const candles = [{close:100},{open:100,low:94,high:106}];
  const result = simulateTradeOutcome(candles,0,{entry:100,sl:95,tp1:105,isBuy:true,orderType:'MARKET'});
  assert.equal(result.outcome,'LOSS');
});

test('entry type is inferred from signal close and order direction', () => {
  assert.equal(inferEntryOrderType({side:'BUY',entry:99,signalClose:100}),'BUY LIMIT');
  assert.equal(inferEntryOrderType({side:'BUY',entry:101,signalClose:100}),'BUY STOP');
  assert.equal(inferEntryOrderType({side:'SELL',entry:101,signalClose:100}),'SELL LIMIT');
  assert.equal(inferEntryOrderType({side:'SELL',entry:99,signalClose:100}),'SELL STOP');
  assert.equal(inferEntryOrderType({side:'BUY',entry:100,signalClose:100}),'MARKET');
});
