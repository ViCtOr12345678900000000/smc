import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFactsNote } from './gemini.js';

const base = { price: 49260.4, entryTf: '1H', atrEntry: 412.3456, atr4h: 980.1, swings: { highs: [49900, 50300, 50600], lows: [48100, 48650, 48900] }, session: 'London', newsReason: null };

test('facts: prints the live price, ATRs, swings and session as numbers', () => {
  const note = buildFactsNote(base);
  assert.match(note, /CALCULATED FACTS/);
  assert.match(note, /Live price: 49260/);
  assert.match(note, /ATR\(14\) on 1H: 412.346/);
  assert.match(note, /ATR\(14\) on 4H: 980.1/);
  assert.match(note, /swing highs on 1H \(oldest to newest\): 49900, 50300, 50600/);
  assert.match(note, /Session: London/);
});
test('facts: a news block is stated plainly', () => {
  assert.match(buildFactsNote({ ...base, newsReason: 'high-impact USD news within 30 min' }), /News window: BLOCKED - high-impact USD news/);
});
test('facts: missing values are shown as n/a or none, never invented', () => {
  const note = buildFactsNote({ ...base, atrEntry: NaN, swings: { highs: [], lows: [] } });
  assert.match(note, /ATR\(14\) on 1H: n\/a/);
  assert.match(note, /none confirmed/);
});
