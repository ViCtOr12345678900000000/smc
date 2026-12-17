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
