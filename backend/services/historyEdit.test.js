import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLevelEdit } from './historyEdit.js';

const buy = (extra = {}) => ({ id: 't1', direction: 'BUY', entry: 1590.11, sl: 1569, tp1: 1625, result: 'OPEN', status: 'CONFIRMED', ...extra });

test('open trade: corrected levels save and rr is recalculated', () => {
  const { trade, warnings } = applyLevelEdit(buy(), { entry: '1591', sl: '1570', tp1: '1630', tp2: '', note: 'fixed' });
  assert.equal(trade.entry, 1591);
  assert.equal(trade.sl, 1570);
  assert.equal(trade.tp1, 1630);
  assert.equal(trade.tp2, null);
  assert.equal(trade.rr, 1.86);            // (1630-1591)/(1591-1570) = 39/21
  assert.equal(trade.note, 'fixed');
  assert.equal(trade.result, 'OPEN');
  assert.deepEqual(warnings, []);
});

test('closed WIN: R is recalculated from the exit price after a stop correction', () => {
  // Original: entry 1590.11, SL 1569 (risk 21.11), exit 1621 → +1.47R. Corrected SL 1580 (risk 10.11) → +3.0554R
  const trade = buy({ result: 'WIN', exitPrice: 1621, pnlR: 1.47 });
  const { trade: out } = applyLevelEdit(trade, { entry: 1590.11, sl: 1580, tp1: 1625 });
  assert.equal(out.result, 'WIN');
  assert.equal(out.pnlR, 3.0554);
  assert.equal(out.exitPrice, 1621);
});

test('closing a trade as a loss by correcting the exit price flips the result', () => {
  const trade = buy({ result: 'WIN', exitPrice: 1625, pnlR: 1.6 });
  const { trade: out } = applyLevelEdit(trade, { entry: 1590.11, sl: 1569, tp1: 1625, exitPrice: 1575 });
  assert.equal(out.result, 'LOSS');
  assert.equal(out.exitPrice, 1575);
  assert.equal(out.pnlR, -0.7158);          // (1575-1590.11)/21.11
});

test('BE trade stays at breakeven when entry is corrected', () => {
  const trade = buy({ result: 'BE', exitPrice: 1590.11, pnlR: 0 });
  const { trade: out } = applyLevelEdit(trade, { entry: 1591, sl: 1569, tp1: 1625 });
  assert.equal(out.result, 'BE');
  assert.equal(out.pnlR, 0);
  assert.equal(out.exitPrice, 1591);
});

test('SELL direction is validated and recalculated correctly', () => {
  const sell = { id: 's1', direction: 'SELL', entry: 100, sl: 110, tp1: 80, result: 'WIN', exitPrice: 85, pnlR: 1 };
  const { trade: out } = applyLevelEdit(sell, { entry: 100, sl: 110, tp1: 80 });
  assert.equal(out.pnlR, 1.5);             // (100-85)/10
  assert.throws(() => applyLevelEdit(sell, { entry: 100, sl: 90, tp1: 80 }), /SELL/);
});

test('invalid level order is rejected', () => {
  assert.throws(() => applyLevelEdit(buy(), { entry: 1590, sl: 1600, tp1: 1625 }), /BUY/);
  assert.throws(() => applyLevelEdit(buy(), { entry: 1590, sl: 1569, tp1: 1580 }), /BUY/);
  assert.throws(() => applyLevelEdit(buy(), { entry: 0, sl: 1569, tp1: 1625 }), /positive/);
  assert.throws(() => applyLevelEdit(buy(), { entry: 1590, sl: 1569, tp1: 1625, tp2: 1600 }), /Target 2/);
});

test('trade with partial exits keeps its realized R and is flagged', () => {
  const trade = buy({ result: 'WIN', exitPrice: 1625, pnlR: 1.6, partials: [{ pnlR: 1, percentClosed: 50 }] });
  const { trade: out, warnings } = applyLevelEdit(trade, { entry: 1591, sl: 1570, tp1: 1625 });
  assert.equal(out.pnlR, 1.6);
  assert.equal(warnings.length, 1);
});

test('clearing the note stores null', () => {
  const { trade } = applyLevelEdit(buy({ note: 'old' }), { entry: 1590.11, sl: 1569, tp1: 1625, note: '   ' });
  assert.equal(trade.note, null);
});
