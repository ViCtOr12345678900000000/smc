import test from 'node:test';
import assert from 'node:assert/strict';
import { newsBlackoutReason } from './newsBlackout.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const snap = { calendar: { events: [
  { currency: 'USD', impact: 'high', title: 'CPI m/m', time: new Date(NOW + 10 * 60000).toISOString() },
  { currency: 'JPY', impact: 'high', title: 'BoJ Rate', time: new Date(NOW + 5 * 60000).toISOString() },
  { currency: 'USD', impact: 'low', title: 'Minor', time: new Date(NOW + 5 * 60000).toISOString() },
] } };

test('news: a high-impact USD event inside the window blocks XAUUSD', async () => {
  assert.match(await newsBlackoutReason('XAUUSD', 30, { now: NOW, snapshot: snap }), /CPI m\/m/);
});
test('news: an event outside the window does not block', async () => {
  assert.equal(await newsBlackoutReason('XAUUSD', 5, { now: NOW, snapshot: snap }), null);
});
test('news: a JPY event blocks USDJPY but not EURUSD', async () => {
  assert.notEqual(await newsBlackoutReason('USDJPY', 30, { now: NOW, snapshot: snap }), null);
  assert.match(await newsBlackoutReason('USDJPY', 30, { now: NOW, snapshot: { calendar: { events: [snap.calendar.events[1]] } } }), /BoJ/);
  assert.match(await newsBlackoutReason('EURUSD', 30, { now: NOW, snapshot: snap }), /CPI/);
  const onlyJpy = { calendar: { events: [snap.calendar.events[1]] } };
  assert.equal(await newsBlackoutReason('EURUSD', 30, { now: NOW, snapshot: onlyJpy }), null);
});
test('news: low-impact events never block', async () => {
  const lowOnly = { calendar: { events: [snap.calendar.events[2]] } };
  assert.equal(await newsBlackoutReason('EURUSD', 30, { now: NOW, snapshot: lowOnly }), null);
});
test('news: a zero window turns the blackout off', async () => {
  assert.equal(await newsBlackoutReason('XAUUSD', 0, { now: NOW, snapshot: snap }), null);
});
test('news: no cached calendar means nothing is blocked', async () => {
  assert.equal(await newsBlackoutReason('XAUUSD', 30, { now: NOW, snapshot: null }), null);
});
