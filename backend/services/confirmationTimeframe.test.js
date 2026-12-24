import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceStructuralGate } from './gemini.js';

const setup = { side: 'BUY', validatedStatus: 'CONFIRMED', score20: 16, entry: 100, sl: 98, tp1: 104, structuralFailures: [] };
const opts = (confirmationPriceAction) => ({ livePrice: 100, htfBias: 'BULLISH', candles1H: [], priceAction: null, confirmationPriceAction, confirmationTf: '30M' });
const hasCandleFailure = gate => gate.structuralFailures.some(f => /NO CONFIRMATION CANDLE/.test(f));

test('confirmation timeframe: a bullish rejection on the 30M confirmation TF passes the candle check', () => {
  const gate = enforceStructuralGate({ ...setup }, opts({ engulfing: { bullish: false, bearish: false }, rejection: { bullish: true, bearish: false } }));
  assert.equal(hasCandleFailure(gate), false);
});

test('confirmation timeframe: a bullish engulfing on the 30M confirmation TF passes', () => {
  const gate = enforceStructuralGate({ ...setup }, opts({ engulfing: { bullish: true, bearish: false }, rejection: { bullish: false, bearish: false } }));
  assert.equal(hasCandleFailure(gate), false);
});

test('confirmation timeframe: no bullish candle on the confirmation TF blocks a BUY from CONFIRMED', () => {
  const gate = enforceStructuralGate({ ...setup }, opts({ engulfing: { bullish: false, bearish: true }, rejection: { bullish: false, bearish: false } }));
  assert.equal(hasCandleFailure(gate), true);
  assert.notEqual(gate.validatedStatus, 'CONFIRMED');
});

test('confirmation timeframe: a bearish candle does not confirm a BUY', () => {
  const gate = enforceStructuralGate({ ...setup }, opts({ engulfing: { bullish: false, bearish: false }, rejection: { bullish: false, bearish: true } }));
  assert.equal(hasCandleFailure(gate), true);
});

test('confirmation timeframe: when no confirmation candles were supplied the check is skipped, not invented', () => {
  const gate = enforceStructuralGate({ ...setup }, opts(null));
  assert.equal(hasCandleFailure(gate), false);
});
