import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHTFLocationGate } from './htfLocationGate.js';

test('HTF gate allows an active higher-timeframe location', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: { activeZone: { type: 'SUPPORT', direction: 'Bullish', status: 'TESTING' } }, side: 'BUY', score: 12 });
  assert.equal(result.allowed, true);
  assert.equal(result.hasHTFLocation, true);
});

test('HTF gate blocks lower-timeframe setups without an HTF location', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: null, score: 20 });
  assert.equal(result.allowed, false);
  assert.equal(result.exceptionalSweep, false);
});

test('only a high-score sweep reversal with displacement bypasses the HTF location gate', () => {
  assert.equal(evaluateHTFLocationGate({ score: 17, sweepReversal: true, displacement: true }).allowed, true);
  assert.equal(evaluateHTFLocationGate({ score: 16, sweepReversal: true, displacement: true }).allowed, false);
  assert.equal(evaluateHTFLocationGate({ score: 18, sweepReversal: true, displacement: false }).allowed, false);
});

test('broken higher-timeframe zones do not qualify', () => {
  const result = evaluateHTFLocationGate({ htfMarketMap: { activeZone: { type: 'SUPPORT', direction: 'Bullish', status: 'BROKEN' } }, side: 'BUY', score: 15 });
  assert.equal(result.allowed, false);
});

test('SELL requires a bearish-aligned HTF location even when bullish support is nearer', () => {
  const result = evaluateHTFLocationGate({
    side: 'SELL', score: 15,
    htfMarketMap: {
      activeZone: { id: 'support', type: 'SUPPORT', direction: 'Bullish', status: 'TESTING', distanceToPrice: 0.1 },
      zones: [
        { id: 'support', type: 'SUPPORT', direction: 'Bullish', status: 'TESTING', distanceToPrice: 0.1 },
        { id: 'supply', type: 'BEARISH_REACTION', direction: 'Bearish', status: 'APPROACHING', distanceToPrice: 0.8 },
      ],
    },
  });
  assert.equal(result.allowed, true);
  assert.equal(result.zone.id, 'supply');
});

test('SELL is blocked when only a bullish demand/support location is active', () => {
  const result = evaluateHTFLocationGate({
    side: 'SELL', score: 15,
    htfMarketMap: { activeZone: { type: 'SUPPORT', direction: 'Bullish', status: 'TESTING' }, zones: [] },
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /SELL-aligned/);
});

test('BUY is blocked when only bearish supply/resistance is active', () => {
  const result = evaluateHTFLocationGate({
    side: 'BUY', score: 15,
    htfMarketMap: { activeZone: { type: 'RESISTANCE', direction: 'Bearish', status: 'REJECTED' }, zones: [] },
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /BUY-aligned/);
});

test('direction-aligned rejection takes priority over a closer opposite-side zone', () => {
  const result = evaluateHTFLocationGate({
    side: 'SELL', score: 15,
    htfMarketMap: { zones: [
      { id: 'near-support', type: 'SUPPORT', direction: 'Bullish', status: 'REJECTED', distanceToPrice: 0.01 },
      { id: 'supply', type: 'RESISTANCE', direction: 'Bearish', status: 'TESTING', distanceToPrice: 0.5 },
    ] },
  });
  assert.equal(result.allowed, true);
  assert.equal(result.zone.id, 'supply');
});

test('HTF gate accepts a tested major support level from the independent S/R map', () => {
  const result = evaluateHTFLocationGate({
    side: 'BUY', score: 15,
    htfMarketMap: { supportResistance: [
      { id: 'major-support', type: 'SUPPORT', status: 'TESTING', strength: 'STRONG', distanceToPrice: 0 },
    ] },
  });
  assert.equal(result.allowed, true);
  assert.equal(result.zone.id, 'major-support');
});

test('HTF gate still refuses an untested developing structural candidate', () => {
  const result = evaluateHTFLocationGate({
    side: 'BUY', score: 20,
    htfMarketMap: { zones: [
      { id: 'candidate', type: 'BULLISH_REACTION', direction: 'Bullish', status: 'DEVELOPING_CANDIDATE' },
    ] },
  });
  assert.equal(result.allowed, false);
});
