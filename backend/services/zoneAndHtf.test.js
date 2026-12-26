import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveActiveZone, resolveHtfDirection } from './gemini.js';

const zones = [
  { id: 'ZONE-OLD', name: 'OB-D-977', low: 44952.53, high: 45200 },
  { id: 'ZONE-0550', name: 'OB-D-977', low: 49198.31, high: 49400 },
];

test('zone: the zone Gemini cites by ID is used, even when an older zone shares its name', () => {
  const z = resolveActiveZone({ activeZone: { id: 'ZONE-0550', name: 'OB-D-977' } }, zones);
  assert.equal(z.id, 'ZONE-0550');
  assert.equal(z.low, 49198.31);
});
test('zone: with no ID match, the name is used', () => {
  const z = resolveActiveZone({ activeZone: { id: 'ZONE-MISSING', name: 'OB-D-977' } }, zones);
  assert.equal(z.id, 'ZONE-OLD');
});

test('4H: an engine bullish reading is authoritative', () => {
  const r = resolveHtfDirection({ geminiMTF: { '4H': { direction: 'BEARISH' } } }, { htfBias: 'Bullish' });
  assert.equal(r.direction, 'BULLISH');
  assert.equal(r.source, 'engine');
});
test('4H: a trending label is read as its direction', () => {
  const r = resolveHtfDirection({}, { htfBias: 'TRENDING_BULLISH' });
  assert.equal(r.direction, 'BULLISH');
});
