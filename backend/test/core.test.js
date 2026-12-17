import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCandles, assessCandleSeries, calculateATR } from '../src/core/candles.js';
import { findSwings, detectStructureBreak } from '../src/core/structure.js';
import { estimateSetupProbability, wilsonInterval } from '../src/services/probability.js';

const bars = [
  { time: 1, open: 10, high: 12, low: 9, close: 11 },
  { time: 2, open: 11, high: 13, low: 10, close: 12 },
  { time: 3, open: 12, high: 14, low: 11, close: 13 },
  { time: 4, open: 13, high: 15, low: 12, close: 14 },
  { time: 5, open: 14, high: 16, low: 13, close: 15 },
  { time: 6, open: 15, high: 20, low: 14, close: 19 },
];

test('normalizes candles, excludes unfinished bars and sorts/deduplicates', () => {
  const out = normalizeCandles([...bars, { ...bars[0], close: 10.5 }, { ...bars[5], time: 7, complete: false }]);
  assert.equal(out.length, bars.length);
  assert.equal(out[0].close, 10.5);
  assert.equal(out.at(-1).time, 6);
});

test('rejects malformed OHLC and detects stale/gapped series', () => {
  assert.equal(normalizeCandles([{ time: 1, open: 10, high: 8, low: 9, close: 9 }]).length, 0);
  const normalized = normalizeCandles([{ ...bars[0], time: 1000 }, { ...bars[1], time: 9000 }]);
  const status = assessCandleSeries(normalized, { expectedIntervalMs: 1000, now: 20000, maxAgeMs: 1000 });
  assert.equal(status.healthy, false);
  assert.ok(status.issues.includes('CANDLE_GAPS_DETECTED'));
  assert.ok(status.issues.includes('STALE_CANDLES'));
});

test('calculates ATR only with sufficient history', () => {
  assert.equal(calculateATR(bars, 14), null);
  assert.ok(calculateATR(bars, 3) > 0);
});

test('finds confirmed swings and detects close-based BOS', () => {
  const data = [
    { time: 1, high: 10, low: 5, close: 8 }, { time: 2, high: 12, low: 6, close: 9 },
    { time: 3, high: 11, low: 7, close: 10 }, { time: 4, high: 10, low: 6, close: 8 },
    { time: 5, high: 11, low: 7, close: 9 }, { time: 6, high: 14, low: 8, close: 13 },
  ];
  const swings = findSwings(data, { left: 1, right: 1 });
  const event = detectStructureBreak(data, swings);
  assert.equal(event.event, 'BOS');
  assert.equal(event.direction, 'BULLISH');
});

test('does not label raw historical hit rate as probability without validation', () => {
  const result = estimateSetupProbability({ wins: 72, total: 100 });
  assert.equal(result.status, 'RESEARCH_ONLY');
  assert.equal(result.probability, null);
  assert.equal(result.observedRate, 0.72);
});

test('returns NOT_ESTIMABLE for inadequate samples', () => {
  assert.equal(estimateSetupProbability({ wins: 8, total: 10 }).status, 'NOT_ESTIMABLE');
});

test('Wilson interval is bounded and contains observed rate', () => {
  const ci = wilsonInterval(70, 100);
  assert.ok(ci.low < 0.7 && ci.high > 0.7);
  assert.ok(ci.low >= 0 && ci.high <= 1);
});

import { aggregateCandles, filterCompletedCandles } from '../src/market-data/timeframes.js';
import { assessFeed, assessSpread } from '../src/market-data/feedHealth.js';
import { marketSession } from '../src/market-data/sessions.js';
import { FixtureProvider } from '../src/market-data/provider.js';
import { MarketDataService } from '../src/market-data/marketDataService.js';

test('aggregates ordered 1m candles into UTC-aligned 5m candles', () => {
  const source = Array.from({ length: 5 }, (_, i) => ({ time: i * 60_000, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i, volume: 2, complete: true }));
  const out = aggregateCandles(source, '5m');
  assert.equal(out.length, 1);
  assert.equal(out[0].open, 10);
  assert.equal(out[0].close, 15);
  assert.equal(out[0].high, 16);
  assert.equal(out[0].low, 9);
  assert.equal(out[0].volume, 10);
});

test('filters candles whose timeframe has not fully elapsed', () => {
  const data = [{ time: 0 }, { time: 60_000 }, { time: 120_000 }];
  assert.deepEqual(filterCompletedCandles(data, '1m', 150_000).map(x => x.time), [0, 60_000]);
});

test('feed health rejects stale, short or gapped series', () => {
  const candles = Array.from({ length: 3 }, (_, i) => ({ time: i * 60_000 }));
  const result = assessFeed({ candles, timeframe: '1m', now: 600_000, minCandles: 3 });
  assert.equal(result.healthy, false);
  assert.ok(result.issues.includes('STALE_FEED'));
});

test('spread assessment rejects invalid and excessively wide quotes', () => {
  assert.equal(assessSpread({ bid: 10, ask: 9 }).healthy, false);
  assert.equal(assessSpread({ bid: 10, ask: 10.5, maxSpread: 0.2 }).reason, 'SPREAD_TOO_WIDE');
});

test('session labels are deterministic in UTC', () => {
  assert.equal(marketSession(Date.UTC(2026, 0, 1, 8)), 'LONDON');
  assert.equal(marketSession(Date.UTC(2026, 0, 1, 13)), 'LONDON_NEW_YORK_OVERLAP');
});

test('market data service fails closed when quote or feed is unhealthy', async () => {
  const now = 10 * 60_000;
  const fixtures = { 'TEST:1m': Array.from({ length: 40 }, (_, i) => ({ time: i * 60_000, open: 1, high: 2, low: 0.5, close: 1.5 })) };
  const provider = new FixtureProvider(fixtures, {});
  const service = new MarketDataService(provider, { now: () => now });
  const result = await service.snapshot({ symbol: 'TEST', timeframe: '1m', minCandles: 5 });
  assert.equal(result.publicationAllowed, false);
  assert.equal(result.quote, null);
});

import { detectFairValueGaps, detectEqualLiquidity, detectLiquiditySweeps, calculateDisplacement, analyzeMarketStructure } from '../src/core/structure.js';
test('detects bullish and bearish three-candle fair value gaps', () => {
  const c=[{time:1,high:10,low:8},{time:2,high:12,low:9},{time:3,high:14,low:11}];
  assert.equal(detectFairValueGaps(c)[0].type,'BULLISH_FVG');
  const b=[{time:1,high:14,low:12},{time:2,high:13,low:10},{time:3,high:11,low:8}];
  assert.equal(detectFairValueGaps(b)[0].type,'BEARISH_FVG');
});
test('clusters repeated swing highs and lows into liquidity candidates', () => {
  const pools=detectEqualLiquidity({highs:[{index:1,time:1,price:100},{index:4,time:4,price:100.02}],lows:[{index:2,time:2,price:90},{index:5,time:5,price:90.01}]},{tolerance:0.001});
  assert.equal(pools.length,2);
  assert.equal(pools[0].touches,2);
});
test('detects a sweep only when wick breaches and close returns inside', () => {
  const candles=[{time:1,high:10,low:8,close:9},{time:2,high:12,low:9,close:11},{time:3,high:11,low:9,close:10},{time:4,high:13,low:9,close:11}];
  const swings={highs:[{index:1,time:2,price:12}],lows:[]};
  assert.equal(detectLiquiditySweeps(candles,swings)[0].type,'BUY_SIDE_SWEEP');
});
test('displacement requires ATR expansion and directional close', () => {
  const c=[{time:1,open:10,high:13,low:9,close:12}];
  assert.equal(calculateDisplacement(c,2).detected,true);
  assert.equal(calculateDisplacement(c,null).reason,'ATR_UNAVAILABLE');
});
test('structure analysis fails closed on short or unordered candle series', () => {
  assert.equal(analyzeMarketStructure(bars.slice(0,5)).status,'INSUFFICIENT_DATA');
  assert.equal(analyzeMarketStructure(Array.from({length:8},(_,i)=>({...bars[i%bars.length],time:8-i}))).status,'INVALID_DATA');
});

import { classifyMarketRegime, detectRegimeTransition } from '../src/core/regime.js';

function syntheticCandles(count, direction = 1, step = 1) {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + direction * step * i;
    return { time: i * 60_000, open: close - direction * step * 0.2, high: close + 0.5, low: close - 0.5, close, complete: true };
  });
}

test('regime engine reports insufficient data instead of guessing', () => {
  const result = classifyMarketRegime(syntheticCandles(10));
  assert.equal(result.status, 'INSUFFICIENT_DATA');
  assert.equal(result.regime, 'UNKNOWN');
});

test('regime engine detects a persistent bullish trend', () => {
  const result = classifyMarketRegime(syntheticCandles(60, 1, 1));
  assert.equal(result.status, 'OK');
  assert.equal(result.regime, 'BULLISH_TREND');
  assert.equal(result.directionalBias, 'BULLISH');
  assert.ok(result.confidence <= 90);
  assert.ok(result.reasons.includes('CLASSIFICATION_IS_RULE_BASED_NOT_A_STATISTICAL_WIN_PROBABILITY'));
});

test('regime engine detects a persistent bearish trend', () => {
  const result = classifyMarketRegime(syntheticCandles(60, -1, 1));
  assert.equal(result.regime, 'BEARISH_TREND');
  assert.equal(result.directionalBias, 'BEARISH');
});

test('regime transition requires two valid classifications', () => {
  const up = classifyMarketRegime(syntheticCandles(60, 1, 1));
  const down = classifyMarketRegime(syntheticCandles(60, -1, 1));
  assert.equal(detectRegimeTransition(up, down).changed, true);
  assert.equal(detectRegimeTransition({ status: 'INSUFFICIENT_DATA' }, down), null);
});

import { discoverOpportunities } from '../src/core/opportunities.js';
test('opportunity discovery fails closed with insufficient candles', () => {
  const result = discoverOpportunities(bars);
  assert.equal(result.status, 'INSUFFICIENT_DATA');
  assert.equal(result.candidates.length, 0);
});
test('opportunity discovery rejects unordered or malformed candles', () => {
  const data = Array.from({length:40},(_,i)=>({time:i+1,open:10,high:12,low:9,close:11}));
  data[10].time = data[9].time;
  assert.equal(discoverOpportunities(data).status, 'INVALID_DATA');
});
test('opportunity discovery evaluates all eight strategy families without inventing probability or trade levels', () => {
  const data = Array.from({length:60},(_,i)=>{ const close=100+i*0.5; return {time:i+1,open:close-0.2,high:close+0.4,low:close-0.5,close}; });
  const result = discoverOpportunities(data, { regime: {status:'OK',regime:'BULLISH_TREND',directionalBias:'BULLISH',volatility:'NORMAL'} });
  assert.equal(result.status,'ANALYZED');
  assert.equal(result.diagnostics.strategyFamiliesEvaluated.length,8);
  for (const item of result.candidates) {
    assert.equal(item.probability,null);
    assert.equal(item.tradeLevels,null);
    assert.equal(item.status,'CANDIDATE_NOT_AUTHORIZED');
  }
});

import { labelForwardOutcome, summarizeCohort, chronologicalSplit, calibrationMetrics, groupPerformance } from '../src/services/probability.js';

test('probability outcome labeller resolves target and stop from forward candles', () => {
  const win=labelForwardOutcome({direction:'BULLISH',entry:100,stop:95,target:110,candles:[{open:100,high:111,low:99,close:108}]});
  assert.equal(win.outcome,'WIN');
  const loss=labelForwardOutcome({direction:'BEARISH',entry:100,stop:105,target:90,candles:[{open:100,high:106,low:98,close:101}]});
  assert.equal(loss.outcome,'LOSS');
});

test('probability labeller conservatively treats same-candle stop and target as stop first', () => {
  const result=labelForwardOutcome({direction:'BULLISH',entry:100,stop:95,target:105,candles:[{open:100,high:106,low:94,close:101}]});
  assert.equal(result.outcome,'LOSS');
  assert.match(result.ambiguity,/STOP_ASSUMED_FIRST/);
});

test('probability labeller rejects invalid levels and leaves unhit trades unresolved', () => {
  assert.equal(labelForwardOutcome({direction:'BULLISH',entry:100,stop:105,target:110,candles:[]}).status,'INVALID_LEVELS');
  assert.equal(labelForwardOutcome({direction:'BULLISH',entry:100,stop:95,target:110,candles:[{open:100,high:102,low:99,close:101}]}).status,'UNRESOLVED');
});

test('cohort summary reports observed rate and uncertainty without calling it forward probability', () => {
  const summary=summarizeCohort([{outcome:'WIN'},{outcome:'LOSS'},{outcome:'WIN'}],{minSamples:3});
  assert.equal(summary.observedWinRate,2/3);
  assert.equal(summary.status,'RESEARCHABLE');
  assert.ok(summary.confidence95.low<summary.observedWinRate);
});

test('chronological split never shuffles observations', () => {
  const result=chronologicalSplit([{timestamp:3},{timestamp:1},{timestamp:2}],2/3);
  assert.deepEqual(result.train.map(x=>x.timestamp),[1,2]);
  assert.deepEqual(result.test.map(x=>x.timestamp),[3]);
});

test('calibration metrics require pre-recorded predictions and expose holdout Brier score', () => {
  const result=calibrationMetrics([{predictedProbability:0.8,outcome:'WIN'},{predictedProbability:0.7,outcome:'LOSS'}],{bins:5,minSamples:2});
  assert.equal(result.status,'EVALUATED');
  assert.ok(Math.abs(result.brierScore-0.265)<1e-9);
});

test('group performance separates strategy and instrument cohorts', () => {
  const result=groupPerformance([{strategy:'A',symbol:'XAUUSD',outcome:'WIN'},{strategy:'B',symbol:'BTCUSD',outcome:'LOSS'}],['strategy','symbol']);
  assert.equal(result.strategy.A.sampleSize,1);
  assert.equal(result.symbol.BTCUSD.losses,1);
});

import { assessFvgLifecycle, calculatePremiumDiscount, compareTimeframeStructure } from '../src/core/structure.js';
test('FVG lifecycle distinguishes partial mitigation, full mitigation and close invalidation', () => {
  const base = [{time:1,high:10,low:8},{time:2,high:12,low:9},{time:3,high:14,low:11}];
  const gap = {type:'BULLISH_FVG',direction:'BULLISH',lower:10,upper:11,midpoint:10.5,candleIndex:2};
  assert.equal(assessFvgLifecycle([...base,{time:4,high:13,low:10.5,close:12}],[gap])[0].status,'PARTIALLY_MITIGATED');
  assert.equal(assessFvgLifecycle([...base,{time:4,high:13,low:9.8,close:12}],[gap])[0].status,'MITIGATED');
  assert.equal(assessFvgLifecycle([...base,{time:4,high:13,low:9,close:9.5}],[gap])[0].status,'INVALIDATED');
});
test('premium discount requires a valid confirmed swing range', () => {
  const swings={highs:[{price:120}],lows:[{price:100}]};
  assert.equal(calculatePremiumDiscount(swings,115).position,'PREMIUM');
  assert.equal(calculatePremiumDiscount(swings,105).position,'DISCOUNT');
  assert.equal(calculatePremiumDiscount({highs:[],lows:[]},105).status,'NOT_ESTABLISHED');
});
test('timeframe structure comparison exposes conflicts and missing contexts', () => {
  const a={status:'ANALYZED',structure:{bias:'BULLISH'}};
  const b={status:'ANALYZED',structure:{bias:'BEARISH'}};
  const result=compareTimeframeStructure({'1h':a,'15m':b,'4h':null});
  assert.equal(result.alignment,'CONFLICTED');
  assert.deepEqual(result.missingOrInvalidTimeframes,['4h']);
});
