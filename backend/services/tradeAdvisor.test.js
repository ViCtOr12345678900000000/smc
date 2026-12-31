import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLevels, tradeSummary, stripDataUrl } from './tradeAdvisor.js';
const trade = { symbol: 'USDJPY', side: 'BUY', entry: 162.623, sl: 162.449, tp1: 162.9 };
test('levels: R now, 1R and buffer are computed from the stop distance', () => {
  const l = computeLevels(trade, 162.769);
  assert.equal(l.risk.toFixed(3), '0.174');
  assert.equal(l.rNow.toFixed(2), '0.84');
  assert.equal(l.oneR.toFixed(3), '162.797');
  assert.equal(l.breakevenBuffer.toFixed(4), '162.6404');
});
test('levels: a SELL is measured the other way round', () => {
  const l = computeLevels({ side: 'SELL', entry: 100, sl: 102 }, 99);
  assert.equal(l.rNow, 0.5);
  assert.equal(l.oneR, 98);
});
test('summary: the system block carries the trend and the alignment', () => {
  const s = tradeSummary(trade, computeLevels(trade, 162.769), { live: 162.769, priceSource: 'live feed', trend4h: 'UP (bullish)', trendD: 'UP (bullish)', alignment4h: 'WITH the trade' });
  assert.match(s, /SYSTEM CALCULATED/);
  assert.match(s, /4H trend: UP/);
  assert.match(s, /R now: 0\.84R/);
});
test('summary: R now says unknown without a live price', () => {
  assert.match(tradeSummary(trade, computeLevels(trade, null), { live: null, priceSource: 'none' }), /R now: unknown/);
});
test('stripDataUrl keeps raw base64 and strips data URLs', () => {
  assert.equal(stripDataUrl('data:image/jpeg;base64,AAAA'), 'AAAA');
  assert.equal(stripDataUrl('BBBB'), 'BBBB');
});
