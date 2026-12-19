import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRecoveryFactor } from '../engine/performanceMetrics.js';

test('recovery factor uses consistent monetary units', () => {
  assert.equal(calculateRecoveryFactor(1200, 400), 3);
});
test('recovery factor is unavailable when drawdown is zero or invalid', () => {
  assert.equal(calculateRecoveryFactor(1200, 0), null);
  assert.equal(calculateRecoveryFactor(1200, NaN), null);
});
