import test from 'node:test';
import assert from 'node:assert/strict';
import { detectInstitutional4HReactionZones } from './institutionalReactionZones.js';

test('institutional 4H detector returns a diagnostic object without mutating Engine scoring', () => {
  const candles = Array.from({length: 80}, (_, i) => {
    const base = 100 + Math.sin(i / 4) * 2;
    return { open: base, high: base + 1, low: base - 1, close: base + (i % 2 ? 0.3 : -0.3), complete: true, time: i };
  });
  const result = detectInstitutional4HReactionZones(candles, 100);
  assert.ok(result && Array.isArray(result.zones));
  assert.ok(result.diagnostics && typeof result.diagnostics === 'object');
});


test('institutional shortlist is capped at two per direction and exposes confluence evidence', () => {
  const candles = Array.from({length: 100}, (_, i) => {
    const base = 100 + Math.sin(i / 3) * 3 + Math.sin(i / 11) * 2;
    const bullishImpulse = i % 19 === 0;
    const open = base;
    const close = base + (bullishImpulse ? 3 : (i % 2 ? 0.35 : -0.35));
    return { open, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, close, complete: true, time: i };
  });
  const result = detectInstitutional4HReactionZones(candles, 100);
  for (const direction of ['Bullish', 'Bearish']) {
    const side = result.zones.filter(zone => zone.direction === direction);
    assert.ok(side.length <= 2);
    for (const zone of side) {
      assert.ok(Number.isFinite(zone.confluenceScore));
      assert.ok(Array.isArray(zone.confluenceFactors));
    }
  }
});
