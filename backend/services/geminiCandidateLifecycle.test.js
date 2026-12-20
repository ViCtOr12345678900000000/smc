import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorGeminiCandidate, rankGeminiCandidates } from './geminiCandidateLifecycle.js';

const strongBreakdown = {
  htfAlignment: 3, regimeSuitability: 2, structure: 2, liquiditySweep: 1,
  zoneQuality: 2, fvgConfluence: 1, displacement: 2, entryConfirmation: 2,
  targetSpace: 1, riskReward: 1,
};

test('zone touch moves a watched candidate to TESTING, never CONFIRMED', () => {
  const result = monitorGeminiCandidate({}, { state: 'WATCHING', side: 'BUY', entryZone: { low: 99, high: 101 }, scoreBreakdown: strongBreakdown }, { currentPrice: 100 });
  assert.equal(result.state, 'TESTING');
  assert.equal(result.monitoring.zoneTouched, true);
});

test('candidate confirms only with closed trigger, score and execution validation', () => {
  const result = monitorGeminiCandidate({}, { state: 'TESTING', side: 'BUY', triggerConfirmed: true, executionValid: true, invalidationPrice: 95, scoreBreakdown: strongBreakdown }, { candleClosed: true, closedCandleClose: 102 });
  assert.equal(result.state, 'CONFIRMED');
});

test('closed candle beyond invalidation kills candidate', () => {
  const result = monitorGeminiCandidate({}, { state: 'TESTING', side: 'BUY', invalidationPrice: 95, scoreBreakdown: strongBreakdown }, { candleClosed: true, closedCandleClose: 94 });
  assert.equal(result.state, 'INVALIDATED');
});

test('tick wick beyond invalidation does not invalidate without candle close', () => {
  const result = monitorGeminiCandidate({}, { state: 'TESTING', side: 'BUY', invalidationPrice: 95, scoreBreakdown: strongBreakdown }, { currentPrice: 94 });
  assert.equal(result.state, 'TESTING');
});

test('expired candidate is invalidated', () => {
  const result = monitorGeminiCandidate({}, { state: 'WATCHING', expiresAt: 1000 }, { timestamp: 1001 });
  assert.equal(result.state, 'INVALIDATED');
});

test('ranking chooses strongest qualified candidate without promoting alternatives', () => {
  const ranked = rankGeminiCandidates([
    { id: 'watch', state: 'TESTING', score20: 20, calculatedRR: 3, triggerConfirmed: true },
    { id: 'a', state: 'CONFIRMED', score20: 16, calculatedRR: 2, triggerConfirmed: true },
    { id: 'b', state: 'CONFIRMED', score20: 18, calculatedRR: 1.8, triggerConfirmed: true },
  ]);
  assert.deepEqual(ranked.map((x) => x.id), ['b', 'a']);
});
