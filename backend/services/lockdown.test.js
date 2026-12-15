import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyLockState, isRelevantNewsEvent, isWeekendCryptoException, LOCKDOWN_DISABLED_FOR_DIAGNOSTICS } from './lockdown.js';

test('daily lockdown follows Lagos 21:00–07:00 window with a 10-minute warning', () => {
  assert.equal(dailyLockState(new Date('2026-12-08T19:49:00Z')).prelock, false); // 20:49 WAT
  const warning = dailyLockState(new Date('2026-12-08T19:50:00Z')); // 20:50 WAT
  assert.equal(warning.prelock, true);
  assert.equal(warning.locked, false);
  assert.equal(new Date(warning.lockAt).toISOString(), '2026-12-08T20:00:00.000Z');
  assert.equal(new Date(warning.prelockAt).toISOString(), '2026-12-08T19:50:00.000Z');
  assert.equal(dailyLockState(new Date('2026-12-08T19:59:00Z')).prelock, true); // 20:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T20:00:00Z')).locked, true);  // 21:00 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T22:59:00Z')).locked, true);  // 23:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T05:59:00Z')).locked, true);  // 06:59 WAT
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

test('daily lockdown schedule still identifies weekend and Friday evening windows', () => {
  const fridayBeforeClose = dailyLockState(new Date('2026-12-11T19:59:00Z')); // Friday 20:59 WAT
  const fridayAfterClose = dailyLockState(new Date('2026-12-11T20:00:00Z')); // Friday 21:00 WAT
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


test('BTCUSD and ETHUSD are exempt from all lockdown states; other assets are not', () => {
  const states = [
    { daily: { locked: true }, news: { locked: false } },
    { daily: { locked: false }, news: { locked: true, reason: 'HIGH_IMPACT_NEWS_WINDOW' } },
    { daily: { locked: true }, news: { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE' } },
  ];
  for (const state of states) {
    assert.equal(isWeekendCryptoException(state, 'BTCUSD'), true);
    assert.equal(isWeekendCryptoException(state, 'ETHUSD'), true);
    assert.equal(isWeekendCryptoException(state, 'XAUUSD'), false);
    assert.equal(isWeekendCryptoException(state, 'EURUSD'), false);
  }
});

test('diagnostic lockdown bypass is disabled in the restored build', () => {
  assert.equal(LOCKDOWN_DISABLED_FOR_DIAGNOSTICS, false);
});
