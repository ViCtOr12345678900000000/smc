import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-v7-history-'));
process.env.DATA_DIR = tempDir;
const history = await import(`./history.js?test=${Date.now()}`);

const base = (id, origin, symbol = 'XAUUSD') => ({
  id, signalOrigin: origin, source: origin === 'ENGINE' ? 'ENGINE_INDEPENDENT' : 'GEMINI',
  symbol, direction: 'BUY', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
  entry: 100, sl: 95, tp1: 110, tp2: 115, rr: 2, score20: 16,
});

test('stores ENGINE and GEMINI as independent records', async () => {
  await history.addTrade(base('engine-1', 'ENGINE'), { force: true });
  await history.addTrade(base('gemini-1', 'GEMINI'), { force: true });
  const rows = await history.getHistory();
  assert.equal(rows.length, 2);
  assert.deepEqual(new Set(rows.map(x => x.signalOrigin)), new Set(['ENGINE', 'GEMINI']));
});

test('records partial exits without closing the remaining position', async () => {
  await history.addTrade(base('partial-1', 'ENGINE', 'BTCUSD'), { force: true });
  const row = await history.addPartialResult('partial-1', { exitPrice: 108, percentClosed: 40, pnlR: 0.64 });
  assert.equal(row.result, 'OPEN');
  assert.equal(row.partials.length, 1);
  assert.equal(row.realizedPartialR, 0.64);
});

test('final close combines partial R with the final remaining-position R', async () => {
  await history.addTrade(base('final-1', 'GEMINI', 'EURUSD'), { force: true });
  await history.addPartialResult('final-1', { exitPrice: 108, percentClosed: 50, pnlR: 0.8 });
  const row = await history.updateTradeResult('final-1', null, 112, 0.6);
  assert.equal(row.result, 'WIN');
  assert.equal(row.pnlR, 1.4);
  assert.equal(row.exitPrice, 112);
});

test('moving stop to breakeven does not close the trade', async () => {
  await history.addTrade(base('be-1', 'ENGINE', 'GBPUSD'), { force: true });
  const row = await history.moveTradeStopToBE('be-1');
  assert.equal(row.sl, row.entry);
  assert.equal(row.result, 'OPEN');
  assert.equal(row.closedAt, undefined);
});

test('rejects partial closes above 100 percent total', async () => {
  await history.addTrade(base('over-1', 'ENGINE', 'AUDUSD'), { force: true });
  await history.addPartialResult('over-1', { exitPrice: 108, percentClosed: 70, pnlR: 0.5 });
  await assert.rejects(() => history.addPartialResult('over-1', { exitPrice: 109, percentClosed: 40, pnlR: 0.4 }), /cannot exceed 100%/);
});

test('trade history is written to durable JSON', async () => {
  const file = path.join(tempDir, 'tradeHistory.json');
  assert.equal(fs.existsSync(file), true);
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(stored.trades.length >= 5);
});
