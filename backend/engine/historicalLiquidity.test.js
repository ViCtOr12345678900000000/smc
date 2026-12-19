import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistoricalLiquidityContexts } from './historicalLiquidity.js';

test('historical daily and weekly liquidity levels use only completed prior periods', () => {
  const candles = [
    {time:'2026-01-05T10:00:00Z',high:10,low:8},
    {time:'2026-01-05T11:00:00Z',high:12,low:7},
    {time:'2026-01-06T10:00:00Z',high:14,low:9},
    {time:'2026-01-12T10:00:00Z',high:20,low:15},
  ];
  const contexts = buildHistoricalLiquidityContexts(candles);
  assert.deepEqual(contexts[0], {pdh:null,pdl:null,pwh:null,pwl:null});
  assert.equal(contexts[2].pdh,12);
  assert.equal(contexts[2].pdl,7);
  assert.equal(contexts[2].pwh,null);
  assert.equal(contexts[3].pdh,14);
  assert.equal(contexts[3].pdl,9);
  assert.equal(contexts[3].pwh,14);
  assert.equal(contexts[3].pwl,7);
});

test('current period extremes do not leak into its own previous-level context', () => {
  const candles = [
    {time:'2026-02-02T09:00:00Z',high:10,low:8},
    {time:'2026-02-02T10:00:00Z',high:100,low:1},
  ];
  const contexts = buildHistoricalLiquidityContexts(candles);
  assert.equal(contexts[1].pdh,null);
  assert.equal(contexts[1].pdl,null);
});

test('higher-timeframe resampling exposes only bars closed by the current source candle', async () => {
  const { completedHigherTimeframeCandles } = await import('./historicalLiquidity.js');
  const candles = [];
  for (let hour=0;hour<8;hour++) candles.push({time:Date.parse(`2026-03-02T${String(hour).padStart(2,'0')}:00:00Z`),open:hour,high:hour+1,low:hour-1,close:hour+0.5});
  const atHour6 = completedHigherTimeframeCandles(candles,'1H','4H',6);
  assert.equal(atHour6.length,1);
  assert.equal(atHour6[0].time,Date.parse('2026-03-02T00:00:00Z'));
  assert.equal(atHour6[0].close,3.5);
});
