import test from 'node:test';
import assert from 'node:assert/strict';
import { candleRelaxNote } from './gemini.js';

test('setting on: the prompt gets no override', () => {
  assert.equal(candleRelaxNote({ requireConfirmationCandle: true }, '30M'), '');
  assert.equal(candleRelaxNote({}, '30M'), '');
});
test('setting off: the prompt says the candle requirement is disabled and names the timeframe', () => {
  const note = candleRelaxNote({ requireConfirmationCandle: false }, '30M');
  assert.match(note, /DISABLED/);
  assert.match(note, /30M/);
  assert.match(note, /overrides any earlier instruction/);
});
