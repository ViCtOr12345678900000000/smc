import test from 'node:test';
import assert from 'node:assert/strict';
import { saveStaticSR, loadStaticSR, saveZoneSnapshot, loadZoneSnapshot, saveSignalSnapshot, loadSignalSnapshot, saveServerAlertState, loadServerAlertState } from './persist.js';

test('Static S/R persists independent weekly, daily, 4H and 1H snapshots', async () => {
  const snapshot = { weekly: [{ id: 'w1', price: 100 }], daily: [{ id: 'd1', price: 95 }], h4: [{ id: 'h4', price: 97 }], h1: [{ id: 'h1', price: 98 }] };
  await saveStaticSR('XAUUSD', snapshot);
  assert.deepEqual((await loadStaticSR('XAUUSD', 'WEEKLY')).levels, snapshot.weekly);
  assert.deepEqual((await loadStaticSR('XAUUSD', 'DAILY')).levels, snapshot.daily);
  assert.deepEqual((await loadStaticSR('XAUUSD', '4H')).levels, snapshot.h4);
  assert.deepEqual((await loadStaticSR('XAUUSD', '1H')).levels, snapshot.h1);
  assert.deepEqual((await loadStaticSR('XAUUSD')).snapshot, snapshot);
});

test('zone, signal and server alert snapshots round-trip through persistence adapter', async () => {
  const zones = { staticSR: { daily: [{ price: 1 }] }, capturedAt: '2026-12-08T00:00:00.000Z' };
  await saveZoneSnapshot('BTCUSD', zones);
  assert.deepEqual((await loadZoneSnapshot('BTCUSD')).snapshot, zones);
  await saveSignalSnapshot({ id: 'ENGINE-test-1', symbol: 'ETHUSD', signalOrigin: 'ENGINE', status: 'WAITING' });
  assert.equal((await loadSignalSnapshot('ENGINE-test-1', 'ENGINE')).status, 'WAITING');
  await saveServerAlertState({ history: [{ id: 'a1' }], lastStatus: { XAUUSD: { status: 'CONFIRMED' } } });
  assert.equal((await loadServerAlertState()).history[0].id, 'a1');
});
