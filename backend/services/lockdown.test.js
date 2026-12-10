import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyLockState } from './lockdown.js';

test('daily lockdown follows Lagos 19:30–08:00 window', () => {
  assert.equal(dailyLockState(new Date('2026-12-08T18:29:00Z')).locked, false); // 19:29 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T18:30:00Z')).locked, true);  // 19:30 WAT
  assert.equal(dailyLockState(new Date('2026-12-08T22:59:00Z')).locked, true);  // 23:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T06:59:00Z')).locked, true);  // 07:59 WAT
  assert.equal(dailyLockState(new Date('2026-12-09T07:00:00Z')).locked, false); // 08:00 WAT
});
