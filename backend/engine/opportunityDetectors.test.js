import test from 'node:test';
import assert from 'node:assert/strict';
import { detectOpportunityFamilies } from './opportunityDetectors.js';

test('opportunity detector always evaluates every opportunity family without fabricating a trade', () => {
  const result = detectOpportunityFamilies({ candles: [{ open: 10, high: 11, low: 9, close: 10.2, complete: true }] });
  assert.deepEqual(result.candidates.map(x => x.family), [
    'REACTION_ZONE','BOS_BREAKOUT_RETEST','FAILED_BREAKOUT_REVERSAL','FVG_RETRACEMENT','LIQUIDITY_SWEEP_REVERSAL','ORDER_BLOCK_BREAKER_RETEST','TREND_CONTINUATION',
  ]);
  assert.equal(result.confirmed.length, 0);
  assert.equal(result.rules.candidateIsTradePermission, false);
});

test('FVG retracement requires an Engine-provided band and a completed directional close', () => {
  const fvg = { id: 'FVG-1', type: 'BULLISH_FVG', low: 99, high: 101, status: 'ACTIVE' };
  const result = detectOpportunityFamilies({
    candles: [{ open: 100.4, high: 101, low: 99.5, close: 100.8, complete: true }],
    liveFvgs: [fvg],
  });
  const candidate = result.candidates.find(x => x.family === 'FVG_RETRACEMENT');
  assert.equal(candidate.state, 'CONFIRMED');
  assert.equal(candidate.location.id, 'FVG-1');
  assert.equal(candidate.owner, 'SMC_ENGINE');
});

test('an unconfirmed FVG touch remains WATCHING, not a confirmed opportunity', () => {
  const result = detectOpportunityFamilies({
    candles: [{ open: 100.5, high: 101, low: 99.5, close: 100.2, complete: true }],
    liveFvgs: [{ id: 'FVG-2', type: 'BULLISH_FVG', low: 99, high: 101, status: 'ACTIVE' }],
  });
  assert.equal(result.candidates.find(x => x.family === 'FVG_RETRACEMENT').state, 'WATCHING');
});

test('the remaining opportunity families are independently discoverable from Engine evidence', () => {
  const candle = { time: 2, open: 100, high: 102, low: 99.5, close: 101.8, complete: true };
  const reaction = detectOpportunityFamilies({
    candles: [candle], reactionZones: [{ id: 'RZ-1', type: 'BULLISH_REACTION', direction: 'Bullish', low: 99, high: 100, status: 'TESTING' }],
    reactionConfirmed: true, reactionDirection: 'Bullish',
  });
  assert.equal(reaction.candidates.find(x => x.family === 'REACTION_ZONE').state, 'CONFIRMED');

  const bos = detectOpportunityFamilies({ candles: [candle], atr: 1, breakout: { events: [{ type: 'BULLISH_BREAKOUT', status: 'RETEST_HELD', level: 100 }] } });
  assert.equal(bos.candidates.find(x => x.family === 'BOS_BREAKOUT_RETEST').state, 'CONFIRMED');

  const sweep = detectOpportunityFamilies({ candles: [candle], sweepSide: 'Bullish' });
  assert.equal(sweep.candidates.find(x => x.family === 'LIQUIDITY_SWEEP_REVERSAL').state, 'CONFIRMED');

  const ob = detectOpportunityFamilies({ candles: [candle], liveOrderBlocks: [{ id: 'OB-1', type: 'DEMAND', low: 99, high: 100.5, status: 'ACTIVE' }] });
  assert.equal(ob.candidates.find(x => x.family === 'ORDER_BLOCK_BREAKER_RETEST').state, 'CONFIRMED');

  const breaker = detectOpportunityFamilies({
    candles: [
      { time: 0, open: 10, high: 10.2, low: 8.8, close: 9, complete: true },
      { time: 1, open: 9.2, high: 11.2, low: 9.1, close: 11, complete: true },
      { time: 2, open: 10.4, high: 10.8, low: 9.9, close: 10.6, complete: true },
    ],
    orderBlocks: [{ id: 'OLD-SUPPLY', idx: 0, type: 'SUPPLY', low: 9, high: 10 }],
  });
  const breakerCandidate = breaker.candidates.find(x => x.family === 'ORDER_BLOCK_BREAKER_RETEST');
  assert.equal(breakerCandidate.state, 'CONFIRMED');
  assert.equal(breakerCandidate.side, 'Bullish');

  const continuation = detectOpportunityFamilies({
    candles: [candle], atr: 1, htfBias: 'Bullish', regime: { regime: 'TRENDING_BULLISH' },
    liveOrderBlocks: [{ id: 'OB-TREND', type: 'DEMAND', low: 99, high: 100.5, status: 'ACTIVE' }],
  });
  assert.equal(continuation.candidates.find(x => x.family === 'TREND_CONTINUATION').state, 'CONFIRMED');
});

test('context-aware evaluation ranks regime-aligned candidates without changing trigger state', () => {
  const candle = { open: 100, high: 102, low: 99, close: 101.8, complete: true };
  const result = detectOpportunityFamilies({
    candles: [candle], atr: 1, htfBias: 'Bullish', regime: { regime: 'TRENDING_BULLISH', confidence: 'HIGH' },
    liveOrderBlocks: [{ id: 'OB-TREND', type: 'DEMAND', low: 99, high: 100.5, status: 'ACTIVE' }],
  });
  const continuation = result.candidates.find(x => x.family === 'TREND_CONTINUATION');
  assert.equal(continuation.state, 'CONFIRMED');
  assert.equal(continuation.contextEvaluation.regimeAligned, true);
  assert.match(continuation.contextEvaluation.meaning, /not a probability/);
});


test('failed breakout reversal is not mislabelled as a successful BOS retest', () => {
  const result = detectOpportunityFamilies({
    candles: [{ open: 101, high: 102, low: 99, close: 99.5, complete: true }],
    failedBreakoutEvent: { type: 'FAILED_BREAKOUT', level: 101 },
  });
  assert.equal(result.candidates.find(x => x.family === 'BOS_BREAKOUT_RETEST').state, 'NOT_PRESENT');
  const reversal = result.candidates.find(x => x.family === 'FAILED_BREAKOUT_REVERSAL');
  assert.equal(reversal.side, 'Bearish');
  assert.equal(reversal.state, 'CONFIRMED');
});
