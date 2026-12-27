import test from 'node:test';
import assert from 'node:assert/strict';
import { weekendLockReason } from './marketHours.js';

// December: London is on GMT, so UTC and London times match.
const at = iso => new Date(iso);
test('crypto is never locked', () => {
  assert.equal(weekendLockReason('BTCUSD', at('2026-12-26T12:00:00Z')), null);
  assert.equal(weekendLockReason('ETHUSD', at('2026-12-27T10:00:00Z')), null);
});
test('Friday before 22:00 is open for FX and gold', () => {
  assert.equal(weekendLockReason('EURUSD', at('2026-12-25T21:00:00Z')), null);
});
test('Friday from 22:00 is locked', () => {
  assert.match(weekendLockReason('XAUUSD', at('2026-12-25T22:30:00Z')), /Friday 22:00/);
});
test('Saturday is locked all day', () => {
  assert.notEqual(weekendLockReason('USDJPY', at('2026-12-26T12:00:00Z')), null);
});
test('Sunday before 23:00 is locked', () => {
  assert.notEqual(weekendLockReason('GBPUSD', at('2026-12-27T22:30:00Z')), null);
});
test('Sunday from 23:00 is unlocked', () => {
  assert.equal(weekendLockReason('AUDUSD', at('2026-12-27T23:30:00Z')), null);
});
test('Monday is open', () => {
  assert.equal(weekendLockReason('XAGUSD', at('2026-12-28T10:00:00Z')), null);
});
