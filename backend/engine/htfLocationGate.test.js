import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHTFLocationGate } from './htfLocationGate.js';

test('HTF gate allows an active higher-timeframe location', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: { activeZone: { type: 'SUPPORT', status: 'TESTING' } }, score: 12 });
  assert.equal(result.allowed, true);
  assert.equal(result.hasHTFLocation, true);
});

test('HTF gate blocks lower-timeframe setups without an HTF location', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: null, score: 20 });
  assert.equal(result.allowed, false);
  assert.equal(result.exceptionalSweep, false);
});

test('only a high-score sweep reversal with displacement bypasses the HTF location gate', () => {
  assert.equal(evaluateHTFLocationGate({ score: 17, sweepReversal: true, displacement: true }).allowed, true);
  assert.equal(evaluateHTFLocationGate({ score: 16, sweepReversal: true, displacement: true }).allowed, false);
  assert.equal(evaluateHTFLocationGate({ score: 18, sweepReversal: true, displacement: false }).allowed, false);
});

test('broken higher-timeframe zones do not qualify', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: { activeZone: { type: 'SUPPORT', status: 'BROKEN' } }, score: 15 });
  assert.equal(result.allowed, false);
});
