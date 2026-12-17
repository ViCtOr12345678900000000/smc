import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveEngineScannerStatus, deriveScannerStatus } from './scannerLifecycle.js';

test('Engine scanner reports TESTING when its own setup model is under observation', () => {
  assert.equal(deriveEngineScannerStatus({ direction: 'Bearish', candidateModels: [{ model: 'SR_REJECTION_BREAKOUT_RETEST', state: 'WATCHING' }] }), 'TESTING');
});

test('Engine scanner reports TESTING for an active structural location even without Gemini', () => {
  assert.equal(deriveEngineScannerStatus({ direction: 'Bullish', activeZone: { type: 'SUPPORT', status: 'TESTING' }, candidateModels: [] }), 'TESTING');
});

test('directional bias alone does not become a setup', () => {
  assert.equal(deriveEngineScannerStatus({ direction: 'Bearish', candidateModels: [], lifecycleState: 'SCANNING' }), 'WAITING');
});

test('a fully confirmed Engine candidate retains CONFIRMED status', () => {
  assert.equal(deriveEngineScannerStatus({ direction: 'Bullish' }, { status: 'CONFIRMED' }), 'CONFIRMED');
});

test('scanner aggregate follows Engine lifecycle while Gemini is unavailable or off', () => {
  assert.equal(deriveScannerStatus('TESTING', 'UNAVAILABLE'), 'TESTING');
  assert.equal(deriveScannerStatus('TESTING', 'OFF'), 'TESTING');
  assert.equal(deriveScannerStatus('WAITING', 'UNAVAILABLE'), 'WAITING');
});

import { applyOpportunityLifecycle } from './scannerLifecycle.js';

test('opportunity lifecycle tracks detection, persistence and confirmation transitions', () => {
  const makeMap = state => ({ candidates:[{ id:'XAUUSD:FVG-1', family:'FVG_RETRACEMENT', state }] });
  const detected = applyOpportunityLifecycle('TEST-XAU', makeMap('WATCHING'), 1000);
  assert.equal(detected.candidates[0].lifecycleTracking.transition, 'DETECTED');
  const persisting = applyOpportunityLifecycle('TEST-XAU', makeMap('WATCHING'), 2000);
  assert.equal(persisting.candidates[0].lifecycleTracking.transition, 'PERSISTING');
  assert.equal(persisting.candidates[0].lifecycleTracking.ageMs, 1000);
  const confirmed = applyOpportunityLifecycle('TEST-XAU', makeMap('CONFIRMED'), 3000);
  assert.equal(confirmed.candidates[0].lifecycleTracking.transition, 'CONFIRMED');
  assert.equal(confirmed.candidates[0].lifecycleTracking.observationalOnly, true);
});
