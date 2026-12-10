import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyLockState, isRelevantNewsEvent } from './lockdown.js';

test('daily lockdown follows Lagos 19:30–08:00 window', () => {
  assert.equal(dailyLockState(new Date('2026-12-08T18:19:00Z')).prelock, false); // 19:19 WAT
  const warning = dailyLockState(new Date('2026-12-08T18:20:00Z')); // 19:20 WAT
  assert.equal(warning.prelock, true);
  assert.equal(warning.locked, false);
  assert.equal(new Date(warning.lockAt).toISOString(), '2026-12-08T18:30:00.000Z');
  assert.equal(dailyLockState(new Date('2026-12-08T18:29:00Z')).prelock, true); // 19:29 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T18:30:00Z')).locked, true);  // 19:30 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T22:59:00Z')).locked, true);  // 23:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T06:59:00Z')).locked, true);  // 07:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T07:00:00Z')).locked, false); // 08:00 WAT
});

test('news blackout only considers active high-impact USD events', () => {
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'scheduled' }), true);
  assert.equal(isRelevantNewsEvent({ currency: 'EUR', impact: 'high', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'GBP', impact: 'high', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'medium', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'holiday', status: 'scheduled' }), false);
  assert.equal(isRelevantNewsEvent({ currency: 'USD', impact: 'high', status: 'cancelled' }), false);
});
