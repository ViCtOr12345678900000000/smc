import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-pub-'));
process.env.DATA_DIR = dir;
const { reserveGeminiPublication, releaseGeminiPublication, resetGeminiPublicationGuardForTests } = await import('./geminiPublicationGuard.js');
const signal = { status: 'CONFIRMED', validatedStatus: 'CONFIRMED', side: 'BUY', entry: 100, sl: 98, tp1: 104, tp2: 108, multiTimeframePriceAction: { timeframes: [{ timeframe: '1H', candleClosed: true, candleTime: '2026-12-14T08:00:00Z' }] } };
test('same Gemini lifecycle publication is idempotent and durable', () => {
  resetGeminiPublicationGuardForTests();
  assert.equal(reserveGeminiPublication('EURUSD', '4H', signal, 'trade-telegram'), true);
  assert.equal(reserveGeminiPublication('EURUSD', '4H', signal, 'trade-telegram'), false);
  assert.equal(fs.existsSync(path.join(dir, 'gemini-publication-state.json')), true);
});
test('distinct channel, candle, or lifecycle status is not suppressed', () => {
  assert.equal(reserveGeminiPublication('EURUSD', '4H', signal, 'trade-ledger'), true);
  const nextCandle = { ...signal, multiTimeframePriceAction: { timeframes: [{ timeframe: '1H', candleClosed: true, candleTime: '2026-12-14T09:00:00Z' }] } };
  assert.equal(reserveGeminiPublication('EURUSD', '4H', nextCandle, 'trade-telegram'), true);
  assert.equal(reserveGeminiPublication('EURUSD', '4H', { ...signal, status: 'INVALIDATED', validatedStatus: 'INVALIDATED' }, 'trade-telegram'), true);
});
test('failed publication can release its reservation for retry', () => {
  const fresh = { ...signal, entry: 101 };
  assert.equal(reserveGeminiPublication('GBPUSD', '1H', fresh, 'trade-telegram'), true);
  assert.equal(releaseGeminiPublication('GBPUSD', '1H', fresh, 'trade-telegram'), true);
  assert.equal(reserveGeminiPublication('GBPUSD', '1H', fresh, 'trade-telegram'), true);
});
