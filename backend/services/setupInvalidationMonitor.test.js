import test from 'node:test';
import assert from 'node:assert/strict';
import { isSetupInvalidationReviewEvent } from './setupInvalidationMonitor.js';
test('BUY setup crossing its invalidation only requests a Gemini lifecycle review', () => {
  const setup = { status: 'CONFIRMED', side: 'BUY', sl: 98 };
  assert.equal(isSetupInvalidationReviewEvent(setup, 97.9), true);
  assert.equal(isSetupInvalidationReviewEvent(setup, 98.1), false);
});
test('SELL setup crossing its invalidation only requests a Gemini lifecycle review', () => {
  const setup = { status: 'TESTING', side: 'SELL', invalidation: 102 };
  assert.equal(isSetupInvalidationReviewEvent(setup, 102.1), true);
  assert.equal(isSetupInvalidationReviewEvent(setup, 101.9), false);
});
test('monitor does not decide lifecycle for waiting, invalidated, or incomplete setups', () => {
  assert.equal(isSetupInvalidationReviewEvent({ status: 'WAITING', side: 'BUY', sl: 98 }, 97), false);
  assert.equal(isSetupInvalidationReviewEvent({ status: 'INVALIDATED', side: 'BUY', sl: 98 }, 97), false);
  assert.equal(isSetupInvalidationReviewEvent({ status: 'CONFIRMED', side: 'BUY' }, 97), false);
});
