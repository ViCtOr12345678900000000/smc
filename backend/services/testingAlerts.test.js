import test from 'node:test';
import assert from 'node:assert/strict';
import { alertableTesting, testingKey, formatTestingAlert } from './testingAlerts.js';
const row = (status, extra = {}) => ({ symbol: 'USDJPY', systems: { gemini: { status, side: 'BUY', entry: 162.62, sl: 162.45, tp1: 162.9, rr: 1.65, score20: 15, ...extra } } });
test('alert: a TESTING Gemini setup with entry, SL and TP1 is alertable', () => {
  assert.ok(alertableTesting(row('TESTING')));
});
test('alert: a setup missing a level, or not TESTING, is not alertable', () => {
  assert.equal(alertableTesting(row('TESTING', { tp1: null })), null);
  assert.equal(alertableTesting(row('WATCHING')), null);
});
test('alert: the key is the same for the same entry, so a repeat is suppressed', () => {
  const a = alertableTesting(row('TESTING')), b = alertableTesting(row('TESTING', { sl: 162.44 }));
  assert.equal(testingKey(a), testingKey(b));
});
test('alert: the message names the levels and says it is not confirmed', () => {
  const m = formatTestingAlert(alertableTesting(row('TESTING')));
  assert.match(m, /USDJPY BUY/); assert.match(m, /Entry 162\.620/); assert.match(m, /not confirmed/);
});
