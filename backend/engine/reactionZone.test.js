import test from 'node:test';
import assert from 'node:assert/strict';
import { runReactionZoneEngine } from './reactionZone.js';

test('null live price is treated as missing, not numeric zero', () => {
  const result = runReactionZoneEngine({
    price: null,
    zones: [{ id: 'demand', type: 'BULLISH_REACTION', direction: 'Bullish', low: 100, high: 102 }],
    atr: 1,
  });
  assert.equal(result.activeZone, null);
  assert.equal(result.summary, 'No live price');
});

test('price below bullish demand is not labelled approaching', () => {
  const result = runReactionZoneEngine({
    price: 98,
    zones: [{ id: 'demand', type: 'BULLISH_REACTION', direction: 'Bullish', low: 100, high: 102 }],
    atr: 2,
  });
  assert.equal(result.activeZone.status, 'BELOW_ZONE_UNCONFIRMED');
  assert.equal(result.activeZone.isTradeSignal, false);
});

test('price above bearish supply is not labelled approaching', () => {
  const result = runReactionZoneEngine({
    price: 104,
    zones: [{ id: 'supply', type: 'BEARISH_REACTION', direction: 'Bearish', low: 100, high: 102 }],
    atr: 2,
  });
  assert.equal(result.activeZone.status, 'ABOVE_ZONE_UNCONFIRMED');
});
