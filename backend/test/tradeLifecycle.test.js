import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTradeLifecycle } from '../src/services/tradeLifecycle.js';

const record = (direction = 'BULLISH', tradeLevels = { entry: 100, stopLoss: 95, takeProfit: 110 }) => ({ id: 'x', state: 'WAITING_FOR_CONFIRMATION', candidate: { direction }, lifecycle: { state: 'WAITING_FOR_CONFIRMATION', tradeLevels } });

test('missing explicit trade levels cannot create an entry', () => {
  const r = record(); r.lifecycle.tradeLevels = null;
  assert.equal(evaluateTradeLifecycle(r, []).reason, 'EXPLICIT_ENTRY_SL_TP_REQUIRED');
});
test('entry is triggered only when a completed candle touches entry', () => {
  const result = evaluateTradeLifecycle(record(), [{ open: 102, high: 104, low: 101, close: 103 }]);
  assert.equal(result.state, 'WAITING_FOR_CONFIRMATION');
});
test('bullish target hit advances lifecycle to TP_HIT', () => {
  const result = evaluateTradeLifecycle(record(), [{ open: 99, high: 111, low: 98, close: 109 }]);
  assert.equal(result.state, 'TP_HIT');
});
test('same-candle stop and target assumes stop first', () => {
  const result = evaluateTradeLifecycle(record(), [{ open: 100, high: 111, low: 94, close: 105 }]);
  assert.equal(result.state, 'SL_HIT');
  assert.equal(result.reason, 'STOP_AND_TARGET_SAME_CANDLE_STOP_FIRST');
});
test('bearish geometry and target are evaluated correctly', () => {
  const r = record('BEARISH', { entry: 100, stopLoss: 105, takeProfit: 90 });
  assert.equal(evaluateTradeLifecycle(r, [{ open: 101, high: 102, low: 89, close: 91 }]).state, 'TP_HIT');
});
test('invalid level geometry does not advance lifecycle', () => {
  const r = record('BULLISH', { entry: 100, stopLoss: 105, takeProfit: 90 });
  assert.equal(evaluateTradeLifecycle(r, [{ open: 100, high: 110, low: 90, close: 100 }]).reason, 'INVALID_TRADE_LEVEL_GEOMETRY');
});
test('terminal states cannot be reevaluated into another state', () => {
  const r = record(); r.lifecycle.state = 'TP_HIT';
  assert.equal(evaluateTradeLifecycle(r, []).state, 'TP_HIT');
});
