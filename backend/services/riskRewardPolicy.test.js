import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifiesExecutableRR, normalizeMinRR } from './riskRewardPolicy.js';

test('universal executable RR floor is strictly greater than 1R', () => {
  for (const rr of [1.000001, 1.01, 1.1, 1.5, 1.7, 1.99, 2, 2.5]) {
    assert.equal(qualifiesExecutableRR(rr), true, `${rr}R should qualify`);
  }
  for (const rr of [1, 0.9999, 0.9, 0, NaN, Infinity]) {
    assert.equal(qualifiesExecutableRR(rr), false, `${rr}R should be rejected`);
  }
});

test('a deliberately configured higher minimum is respected without a hidden 2R floor', () => {
  assert.equal(qualifiesExecutableRR(1.5, 1.5), true);
  assert.equal(qualifiesExecutableRR(1.49, 1.5), false);
  assert.equal(qualifiesExecutableRR(1.99, 1.5), true);
  assert.equal(normalizeMinRR(1), 1);
});
