import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyLockState, getNewsPrelockState, isRelevantNewsEvent, isWeekendCryptoException, LOCKDOWN_DISABLED_FOR_DIAGNOSTICS } from './lockdown.js';

test('daily, overnight and weekend lockdowns are disabled', () => {
  for (const date of [
    '2026-12-08T20:00:00Z', // weekday 21:00 WAT
    '2026-12-09T02:00:00Z', // overnight
    '2026-12-12T10:00:00Z', // Saturday
    '2026-12-13T16:00:00Z', // Sunday
  ]) {
    const state = dailyLockState(new Date(date));
    assert.equal(state.locked, false);
    assert.equal(state.prelock, false);
    assert.equal(state.weekendCryptoOpen, false);
  }
});

test('news lockdown begins exactly 30 minutes before a high-impact USD event and ends at release', () => {
  const event = { id: 'nfp', title: 'US Employment', currency: 'USD', impact: 'high', status: 'scheduled', ts: 1796745600 };
  const eventMs = event.ts * 1000;
  assert.equal(getNewsPrelockState([event], new Date(eventMs - 30 * 60 * 1000)).locked, true);
  assert.equal(getNewsPrelockState([event], new Date(eventMs - 29 * 60 * 1000)).locked, true);
  assert.equal(getNewsPrelockState([event], new Date(eventMs - 1)).locked, true);
  const atRelease = getNewsPrelockState([event], new Date(eventMs));
  assert.equal(atRelease.locked, false);
  assert.equal(atRelease.reason, null);
  assert.equal(getNewsPrelockState([event], new Date(eventMs + 30 * 60 * 1000)).locked, false);
});

test('news prelock ignores non-USD, non-high-impact and cancelled events', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const soon = Math.floor((now.getTime() + 10 * 60 * 1000) / 1000);
  const events = [
    { currency: 'EUR', impact: 'high', status: 'scheduled', ts: soon },
    { currency: 'USD', impact: 'medium', status: 'scheduled', ts: soon },
    { currency: 'USD', impact: 'high', status: 'cancelled', ts: soon },
  ];
  assert.equal(getNewsPrelockState(events, now).locked, false);
});

test('news prelock exposes the event release as its unlock time', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const event = { id: 'cpi', title: 'US CPI', currency: 'USD', impact: 'high', status: 'scheduled', ts: Math.floor((now.getTime() + 15 * 60 * 1000) / 1000) };
  const state = getNewsPrelockState([event], now);
  assert.equal(state.locked, true);
  assert.equal(state.events.length, 1);
  assert.equal(state.unlockAt, new Date(event.ts * 1000).toISOString());
});

test('news calendar event relevance remains limited to scheduled high-impact USD events', () => {
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'scheduled' }), true);
  assert.equal(isRelevantNewsEvent({ currency: 'EUR', impact: 'high', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'medium', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'cancelled' }), false);
});

test('legacy crypto exception helper remains available for existing imports', () => {
  assert.equal(isWeekendCryptoException({}, 'BTCUSD'), true);
  assert.equal(isWeekendCryptoException({}, 'ETHUSD'), true);
  assert.equal(isWeekendCryptoException({}, 'XAUUSD'), false);
});

test('diagnostic lockdown bypass remains disabled; normal lockdown is now news-only', () => {
  assert.equal(LOCKDOWN_DISABLED_FOR_DIAGNOSTICS, false);
});
