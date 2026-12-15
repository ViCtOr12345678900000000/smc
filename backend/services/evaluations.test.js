import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSystemEvaluation, getSystemEvaluations, clearSystemEvaluations } from './evaluations.js';

test('dual-system evaluations are stored and retrieved by system/symbol partition', async () => {
  await clearSystemEvaluations();
  await recordSystemEvaluation('ENGINE', { symbol: 'ETHUSD', tf: '4H', score20: 15, direction: 'Bullish', entry: 2000 });
  await recordSystemEvaluation('GEMINI', { symbol: 'BTCUSD', tf: '1H', score20: 17, direction: 'Bearish', entry: 90000 });

  const all = await getSystemEvaluations({ limit: 20 });
  assert.equal(all.length, 2);
  assert.ok(all.some(row => row.symbol === 'ETHUSD' && row.system === 'ENGINE'));
  assert.ok(all.some(row => row.symbol === 'BTCUSD' && row.system === 'GEMINI'));

  const eth = await getSystemEvaluations({ symbol: 'ETHUSD', limit: 20 });
  assert.equal(eth.length, 1);
  assert.equal(eth[0].tf, '4H');
});

test('same five-minute evaluation bucket updates rather than duplicates', async () => {
  await clearSystemEvaluations();
  await recordSystemEvaluation('ENGINE', { symbol: 'XAUUSD', tf: '1H', score20: 10 });
  await recordSystemEvaluation('ENGINE', { symbol: 'XAUUSD', tf: '1H', score20: 12 });
  const rows = await getSystemEvaluations({ symbol: 'XAUUSD', system: 'ENGINE', limit: 20 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].score20, 12);
});
