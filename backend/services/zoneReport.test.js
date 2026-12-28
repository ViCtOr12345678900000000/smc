import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptZones } from './geminiZones.js';
const args = { symbol: 'BTCUSD', price: 49000, atr: 500, lastTime: 1000 };
test('report: a zone too wide for the ATR is counted as rejected', () => {
  const report = {};
  acceptZones([{ type: 'DEMAND', low: 40000, high: 49000 }], { ...args, report });
  assert.equal(report.too_wide_or_too_far, 1);
});
test('report: a good zone is accepted and nothing is rejected', () => {
  const report = {};
  const added = acceptZones([{ type: 'DEMAND', low: 48500, high: 48800 }], { ...args, report });
  assert.equal(added.length, 1);
  assert.deepEqual(report, {});
});
test('report: a supply zone below price is rejected as wrong side', () => {
  const report = {};
  acceptZones([{ type: 'SUPPLY', low: 48000, high: 48400 }], { ...args, report });
  assert.equal(report.wrong_side_of_price, 1);
});
