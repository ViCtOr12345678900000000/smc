import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyLockState, isRelevantNewsEvent, isWeekendCryptoException } from './lockdown.js';

test('daily lockdown follows Lagos 19:30–07:00 window', () => {
  assert.equal(dailyLockState(new Date('2026-12-08T18:19:00Z')).prelock, false); // 19:19 WAT
  const warning = dailyLockState(new Date('2026-12-08T18:20:00Z')); // 19:20 WAT
  assert.equal(warning.prelock, true);
  assert.equal(warning.locked, false);
  assert.equal(new Date(warning.lockAt).toISOString(), '2026-12-08T18:30:00.000Z');
  assert.equal(dailyLockState(new Date('2026-12-08T18:29:00Z')).prelock, true); // 19:29 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T18:30:00Z')).locked, true);  // 19:30 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T22:59:00Z')).locked, true);  // 23:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T05:59:00Z')).locked, true);  // 07:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T06:00:00Z')).locked, false); // 07:00 WAT
});

test('news blackout only considers active high-impact USD events', () => {
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'scheduled' }), true);
  assert.equal(isRelevantNewsEvent({ currency: 'EUR', impact: 'high', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'GBP', impact: 'high', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'medium', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'holiday', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'cancelled' }), false);
});

test('weekend crypto exception is identified in Lagos time', () => {
  const fridayBeforeClose = dailyLockState(new Date('2026-12-11T18:29:00Z')); // Friday 19:29 WAT
  const fridayAfterClose = dailyLockState(new Date('2026-12-11T18:30:00Z')); // Friday 19:30 WAT
  const saturday = dailyLockState(new Date('2026-12-12T01:00:00Z')); // Saturday 02:00 WAT
  const monday = dailyLockState(new Date('2026-12-14T01:00:00Z'));
  assert.equal(fridayBeforeClose.weekendCryptoOpen, false);
  assert.equal(fridayAfterClose.locked, true);
  assert.equal(fridayAfterClose.weekendCryptoOpen, true);
  assert.equal(new Date(fridayAfterClose.unlockAt).toISOString(), '2026-12-14T06:00:00.000Z'); // Monday 07:00 WAT
  assert.equal(saturday.weekendCryptoOpen, true);
  assert.equal(saturday.locked, true);
  assert.equal(dailyLockState(new Date('2026-12-12T10:00:00Z')).locked, true); // Saturday daytime still crypto-only
  assert.equal(dailyLockState(new Date('2026-12-13T16:00:00Z')).locked, true); // Sunday evening still crypto-only
  assert.equal(dailyLockState(new Date('2026-12-14T06:00:00Z')).locked, false); // Monday 07:00 WAT
  assert.equal(monday.weekendCryptoOpen, false);
});


test('weekend exception permits only BTCUSD and ETHUSD and still respects news lockdown', () => {
  const state = { daily: { weekend: false, weekendCryptoOpen: true }, news: { locked: false } }; // Friday after 19:30 WAT
  assert.equal(isWeekendCryptoException(state, 'BTCUSD'), true);
  assert.equal(isWeekendCryptoException(state, 'ETHUSD'), true);
  assert.equal(isWeekendCryptoException(state, 'XAUUSD'), false);
  assert.equal(isWeekendCryptoException({ ...state, news: { locked: true } }, 'BTCUSD'), false);
});


test('weekend crypto exception remains open when news calendar is unavailable, but not during an actual USD news blackout', () => {
  const base = { daily: { weekend: false, weekendCryptoOpen: true } }; // Friday after 19:30 WAT
  assert.equal(isWeekendCryptoException({ ...base, news: { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE' } }, 'BTCUSD'), true);
  assert.equal(isWeekendCryptoException({ ...base, news: { locked: true, reason: 'HIGH_IMPACT_NEWS_WINDOW' } }, 'BTCUSD'), false);
  assert.equal(isWeekendCryptoException({ ...base, news: { locked: false } }, 'ETHUSD'), true);
});
