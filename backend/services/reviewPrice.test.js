import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickReviewPrice, setBrokerPrice, getBrokerPrice } from './reviewPrice.js';

const NOW = 1_000_000_000_000;
const minute = (close, ageMs) => ({ close, time: NOW - ageMs });
const hour = (close, ageMs) => ({ close, time: NOW - ageMs });

test('a fresh broker price wins over a fresh live feed', () => {
  const r = pickReviewPrice({ broker: { price: 49255.41, time: NOW - 5000 }, feed: { price: 49535, time: NOW - 1000, source: 'BINANCE' }, now: NOW });
  assert.equal(r.price, 49255.41);
  assert.equal(r.source, 'broker');
  assert.equal(r.stale, false);
});

test('a stale broker quote is ignored in favour of a fresh feed', () => {
  const r = pickReviewPrice({ broker: { price: 49255.41, time: NOW - 300000 }, feed: { price: 49535, time: NOW - 1000, source: 'BINANCE' }, now: NOW });
  assert.equal(r.price, 49535);
  assert.equal(r.source, 'binance feed');
  assert.equal(r.stale, false);
});

test('a feed tick older than 30s is used but flagged as stale', () => {
  const r = pickReviewPrice({ feed: { price: 49500, time: NOW - 90000, source: 'BINANCE' }, now: NOW });
  assert.equal(r.price, 49500);
  assert.equal(r.stale, true);
  assert.match(r.source, /90s old/);
});

test('with no live tick, a recent closed 1m candle beats the 1H candle', () => {
  const r = pickReviewPrice({ minuteCandle: minute(49210, 60000), hourCandle: hour(48955, 1200000), now: NOW });
  assert.equal(r.price, 49210);
  assert.match(r.source, /last closed 1m candle/);
  assert.equal(r.stale, false);
});

test('a 1m candle older than 3 minutes is used but flagged as stale', () => {
  const r = pickReviewPrice({ minuteCandle: minute(49210, 400000), now: NOW });
  assert.equal(r.price, 49210);
  assert.equal(r.stale, true);
});

test('with no 1m candle, the 1H candle is the last resort and flagged', () => {
  const r = pickReviewPrice({ hourCandle: hour(48955, 1200000), now: NOW });
  assert.equal(r.price, 48955);
  assert.equal(r.source, 'last closed 1H candle');
  assert.equal(r.stale, true);
});

test('no data at all returns a null price', () => {
  const r = pickReviewPrice({ now: NOW });
  assert.equal(r.price, null);
  assert.equal(r.stale, true);
});

test('broker price store keeps the value and its timestamp, and rejects bad input', () => {
  assert.equal(setBrokerPrice('btcusd', 49255.41, NOW), true);
  assert.deepEqual(getBrokerPrice('BTCUSD'), { price: 49255.41, time: NOW });
  assert.equal(setBrokerPrice('BTCUSD', 'abc', NOW), false);
  assert.equal(setBrokerPrice('', 1, NOW), false);
});
