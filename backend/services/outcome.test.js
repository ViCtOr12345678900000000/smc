import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateOutcome } from './outcome.js';
const bar = (high, low) => ({ high, low });
const buy = { side: 'BUY', entry: 100, sl: 98, tp1: 104 };
test('buy: target reached before stop is TP1', () => {
  const r = simulateOutcome(buy, [bar(101, 99.5), bar(104.5, 100.5)]);
  assert.equal(r.outcome, 'TP1'); assert.equal(r.filled, true); assert.equal(r.mfeR, 2.25);
});
test('buy: stop reached first is STOP', () => {
  assert.equal(simulateOutcome(buy, [bar(100.5, 97.5)]).outcome, 'STOP');
});
test('same bar touching stop and target counts as STOP (conservative)', () => {
  assert.equal(simulateOutcome(buy, [bar(105, 97)]).outcome, 'STOP');
});
test('entry never touched is NOT_FILLED', () => {
  assert.equal(simulateOutcome(buy, [bar(103, 101)]).outcome, 'NOT_FILLED');
});
test('sell is mirrored', () => {
  const sell = { side: 'SELL', entry: 100, sl: 102, tp1: 96 };
  assert.equal(simulateOutcome(sell, [bar(100.5, 95.5)]).outcome, 'TP1');
});
test('incomplete setup returns an error', () => {
  assert.ok(simulateOutcome({ side: 'BUY', entry: 100, sl: 100, tp1: 104 }, []).error);
});
