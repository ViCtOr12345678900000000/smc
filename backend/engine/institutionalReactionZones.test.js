import test from 'node:test';
import assert from 'node:assert/strict';
import { detectInstitutional4HReactionZones } from './institutionalReactionZones.js';
import { buildEngine4HZoneMap } from './index.js';

function bullishFixture() {
  const rows = Array.from({length: 50}, (_, i) => ({ time: i * 14400, open: 100, high: 102, low: 98, close: 100.2, complete: true }));
  rows[30] = { ...rows[30], high: 104, low: 99 };
  rows[38] = { ...rows[38], open: 94, close: 93, high: 94.5, low: 90 };
  rows[39] = { ...rows[39], open: 93, close: 96, high: 97, low: 92.5 };
  rows[40] = { ...rows[40], open: 98, close: 108, high: 109, low: 97.5 };
  for (let i = 41; i < rows.length; i++) rows[i] = { ...rows[i], open: 108, close: 109, high: 111, low: 107 };
  return rows;
}

function bearishFixture() {
  const rows = Array.from({length: 50}, (_, i) => ({ time: i * 14400, open: 100, high: 102, low: 98, close: 100.2, complete: true }));
  rows[30] = { ...rows[30], low: 96, high: 101 };
  rows[38] = { ...rows[38], open: 108, close: 111, high: 112, low: 107.5 };
  rows[39] = { ...rows[39], open: 109, close: 106, high: 110, low: 105 };
  rows[40] = { ...rows[40], open: 105, close: 94, high: 106, low: 93 };
  for (let i = 41; i < rows.length; i++) rows[i] = { ...rows[i], open: 94, close: 93, high: 95, low: 91 };
  return rows;
}

test('bullish 4H zone is final bearish origin + adjacent FVG, in discount and untouched by later closes', () => {
  const candles = bullishFixture();
  const result = detectInstitutional4HReactionZones(candles, 109);
  const zone = result.zones.find(z => z.direction === 'Bullish');
  assert.ok(zone);
  assert.equal(zone.source, '4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN');
  assert.equal(zone.structureBreak.type, 'BOS_UP');
  assert.equal(zone.premiumDiscount, 'DISCOUNT');
  assert.equal(zone.hasAdjacentFvg, true);
  assert.equal(zone.originIndex, 38);
  assert.ok(zone.displacement.candles >= 2, 'multi-candle displacement leg is recognised');
  assert.equal(zone.freshness, 'UNMITIGATED_BY_4H_CLOSE');
  assert.ok(zone.high > zone.low, 'reaction zone has a real price range');
});

test('bearish 4H zone is final bullish origin in premium after a bearish structure break', () => {
  const candles = bearishFixture();
  const result = detectInstitutional4HReactionZones(candles, 93);
  const zone = result.zones.find(z => z.direction === 'Bearish');
  assert.ok(zone);
  assert.equal(zone.structureBreak.type, 'BOS_DOWN');
  assert.equal(zone.premiumDiscount, 'PREMIUM');
  assert.equal(zone.originIndex, 38);
  assert.ok(zone.high > zone.low);
});

test('a later completed 4H close entering the origin zone removes it as mitigated', () => {
  const candles = bullishFixture();
  candles[49] = { ...candles[49], open: 96, close: 95, high: 97, low: 94 };
  const result = detectInstitutional4HReactionZones(candles, 95);
  assert.equal(result.zones.some(z => z.direction === 'Bullish'), false);
});

test('Engine map exposes only algorithmically qualified reaction zones and never substitutes S/R', () => {
  const candles = bullishFixture();
  const map = buildEngine4HZoneMap(candles, candles, 109, 1);
  assert.ok(map);
  assert.ok(map.bullishZone);
  assert.equal(map.bullishZone.source, '4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN');
  assert.equal(map.owner, 'SMC_ENGINE');
  assert.equal(map.independentOfGemini, true);
  assert.ok(map.reactionZones.every(z => z.isTradeSignal === false));
  assert.equal(map.reactionZones.some(z => z.source === 'STRUCTURAL_SWING_FALLBACK'), false);
});

test('Engine authoritative map does not fabricate reaction zones from ordinary support/resistance', () => {
  const candles = Array.from({length: 80}, (_, i) => {
    const mid = 100 + Math.sin(i * Math.PI / 6) * 3;
    return { time: i, open: mid - 0.1, close: mid + 0.1, high: mid + 0.5, low: mid - 0.5, complete: true };
  });
  const map = buildEngine4HZoneMap(candles, candles, 100, 1);
  assert.ok(map);
  assert.equal(map.reactionZones.length, 0);
  assert.equal(map.bullishZone, null);
  assert.equal(map.bearishZone, null);
});


test('a wick-only revisit does not invalidate a zone when the completed candle closes outside it', () => {
  const candles = bullishFixture();
  candles[49] = { ...candles[49], open: 109, close: 110, high: 111, low: 91 };
  const result = detectInstitutional4HReactionZones(candles, 110);
  assert.ok(result.zones.some(z => z.direction === 'Bullish'));
});

test('incomplete candles cannot mitigate an otherwise fresh reaction zone', () => {
  const candles = bullishFixture();
  candles[49] = { ...candles[49], open: 96, close: 95, high: 97, low: 94, complete: false };
  const result = detectInstitutional4HReactionZones(candles, 95);
  assert.ok(result.zones.some(z => z.direction === 'Bullish'));
});

test('multi-candle displacement keeps the first close-confirmed BOS even when later candles continue beyond it', () => {
  const candles = bullishFixture();
  candles[41] = { ...candles[41], open: 109, close: 112, high: 114, low: 108.5 };
  const result = detectInstitutional4HReactionZones(candles, 112);
  const zone = result.zones.find(z => z.direction === 'Bullish');
  assert.ok(zone, 'a continuing displacement candle must not hide the earlier BOS');
  assert.equal(zone.structureBreak.type, 'BOS_UP');
  assert.ok(zone.structureBreak.candleIndex < zone.displacementIndex);
});

test('reaction-zone detection is scale-independent across instruments with different quote magnitudes', () => {
  const candles = bullishFixture().map(c => ({
    ...c,
    open: c.open * 1000,
    high: c.high * 1000,
    low: c.low * 1000,
    close: c.close * 1000,
  }));
  const result = detectInstitutional4HReactionZones(candles, 109000);
  const zone = result.zones.find(z => z.direction === 'Bullish');
  assert.ok(zone);
  assert.ok(zone.high > zone.low);
  assert.equal(zone.structureBreak.type, 'BOS_UP');
});

test('short 4H history returns an explicit diagnostic instead of an absent map', () => {
  const candles = bullishFixture().slice(0, 20);
  const map = buildEngine4HZoneMap(candles, candles, 100, 1);
  assert.ok(map);
  assert.equal(map.reactionZones.length, 0);
  assert.equal(map.zoneDetection.reason, 'INSUFFICIENT_4H_HISTORY');
});
