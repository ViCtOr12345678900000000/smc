import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifiesExecutableRR } from './riskRewardPolicy.js';

test('backtest qualifies the actual TP1 RR at the agreed threshold', () => {
  for (const rr of [1.1, 1.5, 1.7, 2]) assert.equal(qualifiesExecutableRR(rr), true, `${rr}R should qualify`);
  assert.equal(qualifiesExecutableRR(1), false);
  assert.equal(qualifiesExecutableRR(0.99), false);
});

test('backtest applies a deliberately higher configured minimum to TP1 RR', () => {
  assert.equal(qualifiesExecutableRR(1.7, 1.5), true);
  assert.equal(qualifiesExecutableRR(1.4, 1.5), false);
});
