import test from 'node:test';
import assert from 'node:assert/strict';
import { hasGeminiCompletedCandleTrigger } from './gemini.js';

test('sweep setup accepts Gemini priceAction sweep plus completed rejection', () => {
  const ai = { setupCategory: 'LIQUIDITY_SWEEP_REVERSAL', priceAction: { liquidity: { isSweep: true }, rejection: { type: 'Bearish Rejection' } } };
  assert.equal(hasGeminiCompletedCandleTrigger(ai), true);
});

test('sweep setup accepts Gemini explicit sweep reversal', () => {
  const ai = { setupCategory: 'LIQUIDITY_SWEEP_REVERSAL', priceAction: { liquidity: { isSweep: true }, sweepReversal: { isReversal: true } } };
  assert.equal(hasGeminiCompletedCandleTrigger(ai), true);
});

test('sweep setup does not pass on rejection without a liquidity sweep', () => {
  const ai = { setupCategory: 'LIQUIDITY_SWEEP_REVERSAL', priceAction: { rejection: { type: 'Bearish Rejection' } } };
  assert.equal(hasGeminiCompletedCandleTrigger(ai), false);
});

test('sweep setup does not pass on sweep without reversal/rejection', () => {
  const ai = { setupCategory: 'LIQUIDITY_SWEEP_REVERSAL', priceAction: { liquidity: { isSweep: true } } };
  assert.equal(hasGeminiCompletedCandleTrigger(ai), false);
});
