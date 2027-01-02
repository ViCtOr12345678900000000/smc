import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateThesis } from './thesisRules.js';
import { decideAction } from './openTradeReview.js';

const bar = close => ({ open: close, high: close + 0.5, low: close - 0.5, close, complete: true });
const candles = closes => closes.map(bar);

test('a counter-trend BUY is not failed by the bearish 4H trend alone', () => {
  const trade = { side: 'BUY', entry: 100, sl: 95, counterTrend: true, chochLevel: 105 };
  const r = evaluateThesis({ trade, candles: candles([106, 107, 108]), htfBias: 'BEARISH' });
  assert.notEqual(r.rule, 'FAILED');
});

test('a counter-trend BUY closing back below its 4H CHoCH level fails the thesis', () => {
  const trade = { side: 'BUY', entry: 100, sl: 95, counterTrend: true, chochLevel: 105 };
  const r = evaluateThesis({ trade, candles: candles([106, 104, 103]), htfBias: 'BEARISH' });
  assert.equal(r.rule, 'FAILED');
  assert.ok(r.reasons.some(x => /CHoCH/.test(x)));
});

test('a with-trend BUY is still failed by a bearish 4H trend', () => {
  const trade = { side: 'BUY', entry: 100, sl: 95 };
  const r = evaluateThesis({ trade, candles: candles([101, 102, 103]), htfBias: 'BEARISH' });
  assert.equal(r.rule, 'FAILED');
  assert.ok(r.reasons.some(x => /4H trend/.test(x)));
});

test('decideAction does not close a counter-trend trade just because the 4H trend is against it', () => {
  const action = decideAction({ trade: { side: 'BUY', entry: 100, sl: 95, counterTrend: true }, livePrice: 101, htfBias: 'BEARISH', thesis: 'STILL_VALID', nearStop: false });
  assert.notEqual(action, 'CLOSE_OR_REANALYSE');
});

test('decideAction still closes a with-trend trade against the 4H trend', () => {
  const action = decideAction({ trade: { side: 'BUY', entry: 100, sl: 95 }, livePrice: 101, htfBias: 'BEARISH', thesis: 'STILL_VALID', nearStop: false });
  assert.equal(action, 'CLOSE_OR_REANALYSE');
});
