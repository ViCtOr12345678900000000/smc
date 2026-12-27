import test from 'node:test';
import assert from 'node:assert/strict';
import { traderChecks, verifyTriggerClaim } from './geminiZones.js';
const zones = [{ type: 'DEMAND', low: 99, high: 101, status: 'ACTIVE' }];
const plan = { side: 'BUY', entry: 100, sl: 98.5, tp1: 103 };
test('trader: a stop 1.5 ATR away and TP1 at 2R passes the ATR rules', () => {
  assert.deepEqual(traderChecks(plan, zones, 1), []);
});
test('trader: a stop closer than 1 ATR is refused', () => {
  assert.ok(traderChecks({ ...plan, sl: 99.5 }, zones, 1).some(r => /closer than 1 ATR/.test(r)));
});
test('trader: a stop more than 4 ATR away is refused', () => {
  assert.ok(traderChecks({ ...plan, sl: 90 }, zones, 1).some(r => /more than 4 ATR/.test(r)));
});
test('trader: TP1 under 1.5R is refused', () => {
  assert.ok(traderChecks({ ...plan, tp1: 101.5 }, zones, 1).some(r => /less than 1.5R/.test(r)));
});
test('trigger claim: no claim is not a refusal', () => {
  assert.deepEqual(verifyTriggerClaim({}, []), []);
});
test('trigger claim: a claim matching a completed candle passes', () => {
  const candles = [{ time: 1000, complete: true }, { time: 2000, complete: true }];
  assert.deepEqual(verifyTriggerClaim({ triggerCandleTime: 2000 }, candles), []);
});
test('trigger claim: a claim matching no candle is refused', () => {
  const candles = [{ time: 1000, complete: true }];
  assert.equal(verifyTriggerClaim({ triggerCandleTime: 3000 }, candles).length, 1);
});
