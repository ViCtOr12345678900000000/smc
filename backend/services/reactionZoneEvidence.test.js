import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReactionZoneEvidence, getMissing4HReactionSides } from './reactionZoneEvidence.js';

function series() {
  const rows = [];
  for (let i = 0; i < 24; i++) {
    const close = i < 8 ? 110 - i : i < 12 ? 102 - (i - 8) : i === 12 ? 88 : i < 17 ? 90 + (i - 12) * 5 : 115 - (i - 17) * 2;
    rows.push({ time: i, open: close + 1, high: close + 3, low: close - 3, close });
  }
  rows[12] = { time: 12, open: 91, high: 94, low: 84, close: 90 };
  rows[13] = { time: 13, open: 91, high: 100, low: 90, close: 99 };
  rows[14] = { time: 14, open: 100, high: 108, low: 98, close: 106 };
  return rows;
}

test('accepts a 4H demand zone only when its bounds overlap a swing-origin candle followed by displacement', () => {
  const result = validateReactionZoneEvidence([{ id: 'demand', type: 'BULLISH_REACTION', timeframe: '4H', low: 84, high: 94 }], series());
  assert.equal(result.zones.length, 1);
  assert.equal(result.zones[0].evidenceValidation.passed, true);
});

test('rejects a nearby bullish candidate that is not an impulse origin', () => {
  const result = validateReactionZoneEvidence([{ id: 'noise', type: 'BULLISH_REACTION', timeframe: '4H', low: 111, high: 113 }], series());
  assert.equal(result.zones.length, 0);
  assert.ok(result.rejected.length);
});

test('does not promote 1H candidates into the primary 4H map', () => {
  const result = validateReactionZoneEvidence([{ id: 'h1', type: 'BEARISH_REACTION', timeframe: '1H', low: 110, high: 113 }], series());
  assert.equal(result.zones.length, 0);
});


test('accepts a 4H supply zone only when its bounds overlap a swing-high origin followed by bearish displacement', () => {
  const rows = [];
  for (let i = 0; i < 24; i++) {
    const close = i < 10 ? 90 + i * 2 : i < 13 ? 110 + (i - 10) : i < 18 ? 110 - (i - 13) * 6 : 80 + (i - 18) * 2;
    rows.push({ time: i, open: close - 1, high: close + 3, low: close - 3, close });
  }
  rows[12] = { time: 12, open: 111, high: 118, low: 108, close: 110 };
  rows[13] = { time: 13, open: 109, high: 111, low: 99, close: 100 };
  rows[14] = { time: 14, open: 100, high: 102, low: 90, close: 92 };
  const result = validateReactionZoneEvidence([{ id: 'supply', type: 'BEARISH_REACTION', timeframe: '4H', low: 108, high: 118 }], rows);
  assert.equal(result.zones.length, 1);
  assert.equal(result.zones[0].side, 'BEARISH');
});


test('validates a missing-side 2H fallback against 2H candles without relabelling it as 4H', () => {
  const result = validateReactionZoneEvidence([{ id: 'h2-demand', type: 'BULLISH_REACTION', timeframe: '2H', low: 84, high: 94 }], series(), '2H');
  assert.equal(result.zones.length, 1);
  assert.equal(result.zones[0].timeframe, '2H');
  assert.equal(result.zones[0].tf, '2H');
});


test('reports a complete 4H map when both validated sides exist', () => {
  assert.deepEqual(getMissing4HReactionSides([
    { side: 'BULLISH' }, { side: 'BEARISH' },
  ]), { missingSides: [], missing4HSide: null, status: 'COMPLETE' });
});

test('allows a 2H fallback target only when exactly one 4H side is missing', () => {
  assert.deepEqual(getMissing4HReactionSides([{ side: 'BULLISH' }]), {
    missingSides: ['BEARISH'], missing4HSide: 'BEARISH', status: 'ONE_SIDE_MISSING',
  });
});

test('does not arbitrarily select bullish when both 4H sides are missing', () => {
  assert.deepEqual(getMissing4HReactionSides([]), {
    missingSides: ['BULLISH', 'BEARISH'], missing4HSide: null, status: 'BOTH_SIDES_MISSING',
  });
});
