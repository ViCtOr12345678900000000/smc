import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closedChronological, riskMetrics, sqnRating, equityAndDrawdown, drawdownSummary,
  rollingExpectancy, rDistribution, byWeekday, monthlyStats, weeklyConsistency, sampleConfidence,
} from './performanceAnalytics.js';

const row = (result, pnlR, iso) => ({ result, pnlR, date: iso ? new Date(iso) : null, symbol: 'XAUUSD' });

test('closedChronological drops open, pending and cancelled rows and sorts by date', () => {
  const out = closedChronological([
    row('WIN', 1, '2026-01-05'), row('OPEN', 0, '2026-01-01'), row('CANCELLED', 9, '2026-01-02'),
    row('LOSS', -1, '2026-01-03'), row('BE', 0, '2026-01-04'),
  ]);
  assert.deepEqual(out.map(t => t.result), ['LOSS', 'BE', 'WIN']);
});

test('riskMetrics computes expectancy, payoff, SQN and streaks', () => {
  const closed = closedChronological([
    row('WIN', 2, '2026-01-01'), row('LOSS', -1, '2026-01-02'), row('WIN', 2, '2026-01-03'),
    row('LOSS', -1, '2026-01-04'), row('LOSS', -1, '2026-01-05'), row('BE', 0, '2026-01-06'),
    row('WIN', 2, '2026-01-07'),
  ]);
  const m = riskMetrics(closed);
  assert.equal(m.n, 7);
  assert.equal(m.expectancy, 0.43);            // (2-1+2-1-1+0+2)/7 = 3/7
  assert.equal(m.avgWin, 2);
  assert.equal(m.avgLoss, -1);
  assert.equal(m.payoff, 2);                   // 2 / |-1|
  assert.equal(m.maxConsecLosses, 2);          // BE does not break the run
  assert.equal(m.maxConsecWins, 1);
  assert.equal(m.largestWin, 2);
  assert.equal(m.largestLoss, -1);
  // Kelly: W = 3/6 = 0.5, payoff 2 → 0.5 - 0.5/2 = 0.25 → 25%
  assert.equal(m.kellyPct, 25);
  // SQN = sqrt(7) * mean / sampleStdev
  assert.ok(Math.abs(m.sqn - 0.75) < 0.01, `sqn was ${m.sqn}`);
});

test('riskMetrics returns nulls rather than NaN for empty input', () => {
  const m = riskMetrics([]);
  assert.equal(m.n, 0);
  assert.equal(m.expectancy, null);
  assert.equal(m.sqn, null);
  assert.equal(m.payoff, null);
  assert.equal(m.kellyPct, null);
});

test('sqnRating uses Van Tharp bands', () => {
  assert.equal(sqnRating(1.0), 'Poor');
  assert.equal(sqnRating(2.2), 'Average');
  assert.equal(sqnRating(2.7), 'Good');
  assert.equal(sqnRating(4), 'Excellent');
  assert.equal(sqnRating(null), '—');
});

test('equityAndDrawdown and drawdownSummary track peak-to-trough and time underwater', () => {
  const closed = closedChronological([
    row('WIN', 2, '2026-01-01'), row('LOSS', -1, '2026-01-02'), row('LOSS', -1, '2026-01-03'),
    row('LOSS', -1, '2026-01-04'), row('WIN', 3, '2026-01-05'),
  ]);
  const series = equityAndDrawdown(closed);
  assert.deepEqual(series.map(p => p.cumR), [2, 1, 0, -1, 2]);
  assert.deepEqual(series.map(p => p.ddR), [0, -1, -2, -3, 0]);
  const s = drawdownSummary(series);
  assert.equal(s.maxDD, -3);
  assert.equal(s.longestTrades, 3);
  assert.equal(s.underwaterNow, false);
});

test('rollingExpectancy starts when the window is full', () => {
  const closed = closedChronological([row('WIN', 1, '2026-01-01'), row('LOSS', -1, '2026-01-02'), row('WIN', 1, '2026-01-03')]);
  assert.deepEqual(rollingExpectancy(closed, 2), [{ n: 2, exp: 0 }, { n: 3, exp: 0 }]);
  assert.deepEqual(rollingExpectancy(closed, 5), []);
});

test('rDistribution keeps empty bins between extremes', () => {
  const closed = closedChronological([row('WIN', 1, '2026-01-01'), row('LOSS', -1, '2026-01-02')]);
  const bins = rDistribution(closed, 0.5);
  assert.deepEqual(bins.map(b => b.lo), [-1, -0.5, 0, 0.5, 1]);
  assert.deepEqual(bins.map(b => b.count), [1, 0, 0, 0, 1]);
});

test('byWeekday groups by opening weekday, Monday first', () => {
  // 2026-01-05 is a Monday, 2026-01-07 a Wednesday.
  const rows = [row('WIN', 2, '2026-01-07T10:00:00'), row('LOSS', -1, '2026-01-05T10:00:00')];
  const out = byWeekday(rows);
  assert.deepEqual(out.map(r => r.label), ['Mon', 'Wed']);
  assert.equal(out[0].netR, -1);
});

test('monthlyStats groups by calendar month with running total', () => {
  const rows = [row('WIN', 2, '2026-01-10T10:00:00'), row('LOSS', -1, '2026-02-03T10:00:00'), row('WIN', 1, '2026-02-20T10:00:00')];
  const out = monthlyStats(rows);
  assert.deepEqual(out.map(m => m.key), ['2026-01', '2026-02']);
  assert.deepEqual(out.map(m => m.cumR), [2, 2]);
  assert.equal(out[1].netR, 0);
});

test('weeklyConsistency counts losing-week runs and guards thin samples', () => {
  const w = weeklyConsistency([
    { closed: 2, netR: -1 }, { closed: 1, netR: -2 }, { closed: 1, netR: 3 }, { closed: 0, netR: 0 }, { closed: 1, netR: -1 },
  ]);
  assert.equal(w.weeks, 4);
  assert.equal(w.longestLosingWeeks, 2);
  assert.notEqual(w.sharpeAnnual, null);
  assert.equal(weeklyConsistency([{ closed: 1, netR: 1 }]).sharpeAnnual, null);
});

test('sampleConfidence flags small samples', () => {
  assert.equal(sampleConfidence(12).level, 'Low');
  assert.equal(sampleConfidence(45).level, 'Moderate');
  assert.equal(sampleConfidence(150).level, 'High');
});
