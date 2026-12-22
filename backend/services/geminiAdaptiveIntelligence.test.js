import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAdaptiveSetup, rankAdaptiveZones, compareAdaptiveOpportunities } from './geminiAdaptiveIntelligence.js';

test('healthy pullback remains eligible when structure intact and within impulse threshold', () => {
  const a = assessAdaptiveSetup({ side: 'BUY', entry: 100 }, { impulseRange: 20, pullbackRange: 8, structureIntact: true, currentPrice: 100.2, maxEntryDistance: 1, targetSpaceAvailable: true, trendSide: 'BUY' });
  assert.equal(a.pullbackQuality, 'HEALTHY');
  assert.equal(a.adaptiveStatus, 'NO_ADVERSE_FLAG');
});

test('deep but intact pullback is caution, not automatic invalidation', () => {
  const a = assessAdaptiveSetup({ side: 'BUY' }, { impulseRange: 20, pullbackRange: 14, structureIntact: true });
  assert.equal(a.pullbackQuality, 'DEEP_BUT_INTACT');
  assert.equal(a.adaptiveStatus, 'NO_ADVERSE_FLAG');
});

test('broken structure, late entry, blocked target or trend conflict require reassessment', () => {
  for (const context of [
    { structureIntact: false },
    { currentPrice: 110, maxEntryDistance: 2 },
    { targetSpaceAvailable: false },
    { trendSide: 'SELL' },
  ]) {
    const a = assessAdaptiveSetup({ side: 'BUY', entry: 100 }, context);
    assert.equal(a.adaptiveStatus, 'REASSESS');
  }
});

test('missing measurements remain unknown and do not invent a pullback classification', () => {
  const a = assessAdaptiveSetup({ side: 'BUY' }, {});
  assert.equal(a.pullbackQuality, 'UNKNOWN');
  assert.equal(a.pullbackRatio, null);
  assert.equal(a.lateEntry, null);
});

test('zone ranking prefers valid directional zones and then explicit quality/distance', () => {
  const ranked = rankAdaptiveZones([
    { id: 'far', side: 'BUY', qualityScore: 8, distanceToPrice: 5 },
    { id: 'best', side: 'BUY', qualityScore: 9, distanceToPrice: 2 },
    { id: 'wrong', side: 'SELL', qualityScore: 10, distanceToPrice: 1 },
    { id: 'mitigated', side: 'BUY', qualityScore: 10, distanceToPrice: 1, mitigated: true },
  ], 'BUY');
  assert.deepEqual(ranked.map(z => z.id), ['best', 'far', 'wrong', 'mitigated']);
  assert.equal(ranked[0].eligible, true);
  assert.equal(ranked[2].eligible, false);
});

test('adaptive comparison never promotes unconfirmed or reassess candidates', () => {
  const ranked = compareAdaptiveOpportunities([
    { id: 'watch', state: 'TESTING', score20: 20, calculatedRR: 3 },
    { id: 'blocked', state: 'CONFIRMED', score20: 19, calculatedRR: 2, adaptiveAssessment: { adaptiveStatus: 'REASSESS' } },
    { id: 'valid', state: 'CONFIRMED', score20: 17, calculatedRR: 2, adaptiveAssessment: { adaptiveStatus: 'CAUTION' } },
  ]);
  assert.deepEqual(ranked.map(x => x.id), ['valid', 'watch', 'blocked']);
  assert.equal(ranked[0].adaptiveEligible, true);
  assert.equal(ranked[1].adaptiveEligible, false);
});
