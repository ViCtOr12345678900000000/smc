import test from 'node:test';
import assert from 'node:assert/strict';
import { getScoreBreakdownView } from './scoreBreakdown.js';

const institutional = (overrides = {}) => ({
  htfAlignment: 3, regimeSuitability: 0, structure: 0, liquiditySweep: 0,
  zoneQuality: 0, fvgConfluence: 0, displacement: 0, entryConfirmation: 0,
  targetSpace: 1, riskReward: 0, ...overrides,
});

test('institutional Engine breakdown uses the actual weighted category names and maxima', () => {
  const view = getScoreBreakdownView(institutional(), 'ENGINE');
  assert.equal(view.total, 4);
  assert.equal(view.max, 20);
  assert.deepEqual(view.rows.map(row => row.max), [3,2,2,2,2,2,2,2,1,2]);
  assert.equal(view.rows.find(row => row.key === 'htfAlignment').max, 3);
  assert.equal(view.rows.find(row => row.key === 'targetSpace').max, 1);
});

test('institutional Engine breakdown total reflects every populated category', () => {
  const breakdown = institutional({ htfAlignment: 3, regimeSuitability: 2, structure: 1,
    liquiditySweep: 1, displacement: 2, targetSpace: 1, riskReward: 1 });
  const view = getScoreBreakdownView(breakdown, 'ENGINE');
  assert.equal(view.total, 11);
  assert.equal(view.max, 20);
});

test('institutional scores 15 and 0 are represented exactly', () => {
  const fifteen = getScoreBreakdownView(institutional({ htfAlignment: 3, regimeSuitability: 2,
    structure: 2, liquiditySweep: 2, zoneQuality: 1, fvgConfluence: 1,
    displacement: 2, entryConfirmation: 1, targetSpace: 1, riskReward: 0 }), 'ENGINE');
  assert.equal(fifteen.total, 15);
  const zero = getScoreBreakdownView(institutional(Object.fromEntries(
    Object.keys(institutional()).map(key => [key, 0]))), 'ENGINE');
  assert.equal(zero.total, 0);
  assert.equal(zero.max, 20);
});

test('partial institutional breakdown retains institutional maxima for shared-only keys', () => {
  const view = getScoreBreakdownView({ structure: 2, displacement: 2, targetSpace: 1 }, 'ENGINE');
  assert.equal(view.max, 20);
  assert.equal(view.total, 5);
  assert.equal(view.rows.find(row => row.key === 'targetSpace').max, 1);
});

test('malformed evidence is rejected rather than coerced or clamped', () => {
  for (const malformed of [true, '1', ' ', NaN, Infinity, -1, 4, 1.5]) {
    assert.equal(getScoreBreakdownView(institutional({ htfAlignment: malformed }), 'ENGINE'), null,
      `expected ${String(malformed)} to be rejected`);
  }
  assert.equal(getScoreBreakdownView(institutional({ targetSpace: 2 }), 'ENGINE'), null);
});

test('Gemini legacy breakdown is rejected, not displayed under the old rubric', () => {
  const breakdown = { htfContext:2, srLocation:1, structure:1, liquidity:1, obFvg:2, displacement:1, candleConfirmation:1, ltfConfirmation:1, targetSpace:1, rrQuality:2 };
  assert.equal(getScoreBreakdownView(breakdown, 'GEMINI'), null);
});

test('Gemini uses the shared institutional labels and maxima', () => {
  const view = getScoreBreakdownView(institutional({ structure: 1, displacement: 1 }), 'GEMINI');
  assert.equal(view.total, 6); // htfAlignment 3 + targetSpace 1 + structure 1 + displacement 1
  assert.equal(view.max, 20);
  assert.equal(view.rows.find(row => row.key === 'htfAlignment').label, 'HTF alignment');
});

test('legacy Engine breakdown remains supported', () => {
  const view = getScoreBreakdownView({ htfContext: 1, targetSpace: 1 }, 'ENGINE');
  assert.equal(view.total, 2);
  assert.equal(view.max, 20);
});
