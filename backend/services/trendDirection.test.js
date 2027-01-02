import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectFourHChoch, counterTrendConfirmation, counterTrendGate, counterTrendBlock,
  candidateVerdict, filterCandidatesByTrend, zoneContaining, nearReferenceLevel, averageTrueRange,
} from './trendDirection.js';

// Builds candles that follow a zigzag through the given [index, price] turning points, linearly between them.
// Turning points marked 'H' are highs, 'L' are lows. Filler candles have high = low = close.
function zigzag(points, total) {
  const out = [];
  for (let i = 0; i < total; i += 1) {
    let a = points[0];
    let b = points[points.length - 1];
    for (let k = 0; k < points.length - 1; k += 1) {
      if (i >= points[k][0] && i <= points[k + 1][0]) { a = points[k]; b = points[k + 1]; break; }
    }
    const span = b[0] - a[0] || 1;
    const v = a[1] + ((b[1] - a[1]) * (i - a[0])) / span;
    const turn = points.find(p => p[0] === i);
    const high = turn && turn[2] === 'H' ? turn[1] : v + 0.01;
    const low = turn && turn[2] === 'L' ? turn[1] : v - 0.01;
    out.push({ open: v, high, low, close: v, complete: true });
  }
  return out;
}

// Bearish structure: H110 L90 H105 (lower high) L85 (lower low), then a close through 105.
const BEAR_CHOCH_UP = zigzag([[0, 100, 'L'], [4, 110, 'H'], [8, 90, 'L'], [12, 105, 'H'], [16, 85, 'L'], [20, 107]], 21);
// Same structure but price never closes above the lower high.
const BEAR_NO_BREAK = zigzag([[0, 100, 'L'], [4, 110, 'H'], [8, 90, 'L'], [12, 105, 'H'], [16, 85, 'L'], [20, 100]], 21);
// Bullish structure: L90 H110 L95 (higher low) H115 (higher high), then a close through 95.
const BULL_CHOCH_DOWN = zigzag([[0, 100, 'H'], [4, 90, 'L'], [8, 110, 'H'], [12, 95, 'L'], [16, 115, 'H'], [20, 93]], 21);

test('BUY CHoCH: lower highs and lower lows, then a close above the last lower high', () => {
  const r = detectFourHChoch(BEAR_CHOCH_UP, 'BUY');
  assert.equal(r.confirmed, true);
  assert.equal(r.level, 105);
});

test('BUY CHoCH: no close through the lower high means no CHoCH', () => {
  assert.equal(detectFourHChoch(BEAR_NO_BREAK, 'BUY').confirmed, false);
});

test('SELL CHoCH: higher highs and higher lows, then a close below the last higher low', () => {
  const r = detectFourHChoch(BULL_CHOCH_DOWN, 'SELL');
  assert.equal(r.confirmed, true);
  assert.equal(r.level, 95);
});

test('CHoCH is not confirmed against the wrong structure', () => {
  assert.equal(detectFourHChoch(BULL_CHOCH_DOWN, 'BUY').confirmed, false);
});

test('counter-trend confirmation needs a closed displacement candle beyond the level', () => {
  const bullDisplacement = [{ open: 100, high: 110, low: 99, close: 109, complete: true }];
  assert.equal(counterTrendConfirmation(bullDisplacement, 'BUY', 105).ok, true);
  const wickOnly = [{ open: 100, high: 110, low: 99, close: 101, complete: true }];
  assert.equal(counterTrendConfirmation(wickOnly, 'BUY', 105).ok, false);
  const forming = [{ open: 100, high: 110, low: 99, close: 109, complete: false }];
  assert.equal(counterTrendConfirmation(forming, 'BUY', 105).ok, false);
});

test('zone lookup and near-level check', () => {
  const zones = [{ low: 100, high: 110 }];
  assert.ok(zoneContaining(105, zones));
  assert.equal(zoneContaining(120, zones), null);
  assert.equal(nearReferenceLevel({ low: 100, high: 110 }, [111], 0), false);
  assert.equal(nearReferenceLevel({ low: 100, high: 110 }, [111], 2), true);
});

test('ATR needs enough candles', () => {
  assert.equal(averageTrueRange([{ open: 1, high: 2, low: 1, close: 1 }]), null);
});

const GOOD_CHOCH = detectFourHChoch(BEAR_CHOCH_UP, 'BUY');
const PASSING = {
  score20: 18, calculatedRR: 2.2, zone: { low: 100, high: 110 }, touches: 1,
  referenceLevels: [108], atr: 1, choch: GOOD_CHOCH,
  confirmation: { ok: true, reason: 'ok' },
};

test('counter-trend gate passes when every rule is met', () => {
  assert.deepEqual(counterTrendGate(PASSING), { ok: true, failures: [] });
});

test('counter-trend gate rejects score below 18, RR below 2, a re-touched zone, and no level', () => {
  assert.equal(counterTrendGate({ ...PASSING, score20: 17 }).ok, false);
  assert.equal(counterTrendGate({ ...PASSING, calculatedRR: 1.9 }).ok, false);
  assert.equal(counterTrendGate({ ...PASSING, touches: 2 }).ok, false);
  assert.equal(counterTrendGate({ ...PASSING, referenceLevels: [200] }).ok, false);
  assert.equal(counterTrendGate({ ...PASSING, zone: null }).ok, false);
});

test('counter-trend block: one open per symbol and a cooldown after invalidation', () => {
  assert.match(counterTrendBlock({ openCounterTrend: true }), /already open/);
  const now = 1_000_000_000_000;
  assert.match(counterTrendBlock({ invalidatedAt: now - 60_000, now }), /cooldown/);
  assert.equal(counterTrendBlock({ invalidatedAt: now - 13 * 3600_000, now }), null);
  assert.equal(counterTrendBlock({}), null);
});

test('verdict: with-trend candle inside a zone is kept; outside a zone it is dropped', () => {
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'BULLISH', hasEntry: true, inZone: true }).keep, true);
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'BULLISH', hasEntry: true, inZone: false }).keep, false);
});

test('verdict: a bearish 4H drops every long', () => {
  const v = candidateVerdict({ side: 'BUY', htfDir: 'BEARISH', hasEntry: true, inZone: true, counterTrendEnabled: true, counterEval: { ok: true, failures: [] } });
  assert.equal(v.counter, true);
  assert.equal(v.keep, true);
  const off = candidateVerdict({ side: 'BUY', htfDir: 'BEARISH', hasEntry: true, inZone: true, counterTrendEnabled: false });
  assert.equal(off.keep, false);
  assert.match(off.reason, /off/);
});

test('verdict: counter-trend stays dead when the toggle is off, even if rules pass', () => {
  assert.equal(candidateVerdict({ side: 'SELL', htfDir: 'BULLISH', counterTrendEnabled: false, counterEval: { ok: true, failures: [] } }).keep, false);
});

test('verdict: counter-trend blocked by the one-per-symbol rule or cooldown', () => {
  const v = candidateVerdict({ side: 'SELL', htfDir: 'BULLISH', counterTrendEnabled: true, counterBlock: 'cooldown', counterEval: { ok: true, failures: [] } });
  assert.equal(v.keep, false);
});

test('verdict: neutral 4H is no trade unless range mode is on', () => {
  assert.equal(candidateVerdict({ side: 'SELL', htfDir: 'NEUTRAL', hasEntry: true, inZone: true }).keep, false);
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'NEUTRAL', hasEntry: true, inZone: true }).keep, false);
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'NEUTRAL', rangeMode: true, hasEntry: true, inZone: true }).keep, true);
});

test('verdict: an unknown 4H reading produces no setups', () => {
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'UNKNOWN', htfUnknown: true }).keep, false);
  assert.equal(candidateVerdict({ side: 'BUY', htfDir: 'BULLISH', htfUnknown: true }).keep, false);
});

test('filter: keeps allowed candidates and reports dropped ones with a reason', () => {
  const cands = [
    { id: 'a', side: 'BUY' },
    { id: 'b', side: 'SELL' },
  ];
  const { kept, dropped } = filterCandidatesByTrend(cands, c => candidateVerdict({
    side: c.side, htfDir: 'BULLISH', hasEntry: true, inZone: true, counterTrendEnabled: false,
  }));
  assert.deepEqual(kept.map(c => c.id), ['a']);
  assert.equal(dropped[0].id, 'b');
  assert.match(dropped[0].reason, /off/);
});

import { retraceSequence } from './trendDirection.js';

const bar = (open, high, low, close) => ({ open, high, low, close, complete: true });
// Demand zone 99-101. Impulse up, pullback into the zone, then a bullish close above the zone.
const PULLBACK_OK = [
  bar(100, 104, 99.5, 103), bar(103, 108.5, 102.5, 108), bar(108, 116, 107.5, 115),
  bar(115, 121, 114, 120), bar(112, 112.5, 100, 100.5), bar(100.5, 103.5, 100.2, 103),
];
const ZONE = { low: 99, high: 101 };

test('pullback sequence: leave the zone, return into it, then a closed confirmation beyond the zone', () => {
  assert.equal(retraceSequence(PULLBACK_OK, ZONE, 'BUY').ok, true);
});

test('pullback sequence: no return into the zone means no setup yet', () => {
  assert.match(retraceSequence(PULLBACK_OK.slice(1, 4), ZONE, 'BUY').reason, /not pulled back/);
});

test('pullback sequence: the touch without a closed confirmation is not enough', () => {
  const noConfirm = [...PULLBACK_OK.slice(0, 5), bar(100.5, 101.2, 100.2, 100.2)];
  assert.match(retraceSequence(noConfirm, ZONE, 'BUY').reason, /confirmation/);
});

test('pullback sequence: a forming candle does not count as confirmation', () => {
  const forming = [...PULLBACK_OK.slice(0, 5), { ...bar(100.5, 103.5, 100.2, 103), complete: false }];
  assert.equal(retraceSequence(forming, ZONE, 'BUY').ok, false);
});
