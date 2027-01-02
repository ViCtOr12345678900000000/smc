import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncCounterTrendState, counterTrendBlockFor } from './counterTrendState.js';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const row = (o) => ({ symbol: 'ETHUSD', counterTrend: true, ...o });

test('an open counter-trend trade blocks new counter-trend setups for that symbol only', () => {
  syncCounterTrendState([row({ result: 'OPEN' }), row({ symbol: 'BTCUSD', result: 'WIN', counterTrend: false })]);
  assert.match(counterTrendBlockFor('ETHUSD', NOW), /already open/);
  assert.equal(counterTrendBlockFor('BTCUSD', NOW), null);
});

test('a counter-trend trade cancelled within 12 hours starts a cooldown', () => {
  syncCounterTrendState([row({ result: 'CANCELLED', cancelledAt: new Date(NOW - 3600_000).toISOString() })]);
  assert.match(counterTrendBlockFor('ETHUSD', NOW), /cooldown/);
});

test('the cooldown ends after 12 hours', () => {
  syncCounterTrendState([row({ result: 'EXPIRED', closedAt: new Date(NOW - 13 * 3600_000).toISOString() })]);
  assert.equal(counterTrendBlockFor('ETHUSD', NOW), null);
});

test('a stopped-out counter-trend trade starts the cooldown too', () => {
  syncCounterTrendState([row({ result: 'LOSS', closedAt: new Date(NOW - 60_000).toISOString() })]);
  assert.match(counterTrendBlockFor('ETHUSD', NOW), /cooldown/);
});

test('with-trend trades never count toward counter-trend state', () => {
  syncCounterTrendState([row({ counterTrend: false, result: 'OPEN' })]);
  assert.equal(counterTrendBlockFor('ETHUSD', NOW), null);
});
