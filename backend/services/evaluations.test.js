import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSystemEvaluation, getSystemEvaluations, clearSystemEvaluations } from './evaluations.js';

test('dual-system evaluations are stored and retrieved by system/symbol partition', async () => {
  await clearSystemEvaluations();
  await recordSystemEvaluation('ENGINE', { symbol: 'ETHUSD', tf: '4H', score100: 75, direction: 'Bullish', entry: 2000 });
  await recordSystemEvaluation('GEMINI', { symbol: 'BTCUSD', tf: '1H', score100: 85, direction: 'Bearish', entry: 90000 });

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
  await recordSystemEvaluation('ENGINE', { symbol: 'XAUUSD', tf: '1H', score100: 50 });
  await recordSystemEvaluation('ENGINE', { symbol: 'XAUUSD', tf: '1H', score100: 60 });
  const rows = await getSystemEvaluations({ symbol: 'XAUUSD', system: 'ENGINE', limit: 20 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].score100, 60);
});


test('confirmed opportunity families retain separate IDs and evaluation rows within one scanner bucket', async () => {
  await clearSystemEvaluations();
  for (const [id, family] of [['OB_REACTION:1', 'OB_REACTION'], ['FVG_RETRACEMENT:1', 'FVG_RETRACEMENT']]) {
    await recordSystemEvaluation('ENGINE', {
      symbol:'XAUUSD', tf:`1H:${family}`, status:'CONFIRMED_CANDIDATE', score100:82,
      opportunityId:id, opportunityFamily:family, triggerConfirmed:true,
      reason:`Confirmed ${family} candidate ${id}`,
    });
  }
  const rows = await getSystemEvaluations({ symbol:'XAUUSD', system:'ENGINE', limit:20 });
  const candidates = rows.filter(row => row.opportunityId);
  assert.equal(candidates.length, 2);
  assert.deepEqual(new Set(candidates.map(row => row.opportunityId)), new Set(['OB_REACTION:1', 'FVG_RETRACEMENT:1']));
  assert.ok(candidates.every(row => row.triggerConfirmed === true));
});
