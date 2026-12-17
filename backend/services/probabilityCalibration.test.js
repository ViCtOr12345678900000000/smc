import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProbabilityCalibration } from './probabilityCalibration.js';

test('calibration refuses to claim availability on a small sample', () => {
  const result = evaluateProbabilityCalibration([{ predictedProbability: 0.7, outcome: true }], { minSamples: 30 });
  assert.equal(result.available, false);
  assert.match(result.reason, /Insufficient sample/);
});

test('calibration computes Brier score and observed reliability bins', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ predictedProbability: 0.7, outcome: i < 70 }));
  const result = evaluateProbabilityCalibration(rows, { minSamples: 100 });
  assert.equal(result.available, true);
  assert.equal(result.sampleSize, 100);
  assert.equal(result.bins[0].observedWinRate, 0.7);
  assert.ok(result.brierScore >= 0 && result.brierScore <= 1);
});

test('stratified calibration separates setup family and market regime', async () => {
  const { evaluateStratifiedCalibration, getValidatedHistoricalRate } = await import('./probabilityCalibration.js');
  const rows = Array.from({ length: 60 }, (_, i) => ({ predictedProbability: .6, outcome: i < 36, setupFamily: 'FVG_RETRACEMENT', marketRegime: 'TRENDING_BULLISH', isOutOfSample: true, resolved: true }));
  const report = evaluateStratifiedCalibration(rows, { minSamples: 50 });
  assert.equal(report.bySetupFamily[0].label, 'FVG_RETRACEMENT');
  assert.equal(report.byMarketRegime[0].label, 'TRENDING_BULLISH');
  const rate = getValidatedHistoricalRate(rows, { setupFamily: 'FVG_RETRACEMENT', marketRegime: 'TRENDING_BULLISH', minSamples: 50 });
  assert.equal(rate.available, true); assert.equal(rate.rate, .6);
});
