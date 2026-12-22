import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBreakerBlocks, buildAdvancedLiquidity } from './institutionalIntelligence.js';
import { runRegimeEngine } from './regime.js';
import { hasHigherTimeframeInstitutionalReaction, findNearestDirectionalTarget } from './index.js';
import { findBreakerBlocks } from './zones.js';

test('failed supply block becomes a bullish breaker only after structural break and retest', () => {
  const candles = [
    {open:9,high:10,low:8,close:9},
    {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5},
    {open:12.2,high:12.8,low:10.5,close:11.8},
  ];
  const result = detectBreakerBlocks(candles, [{id:'s1',idx:1,type:'SUPPLY',low:8,high:11}], 1);
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'BULLISH_BREAKER');
  assert.equal(result[0].status, 'RETESTED');
});

test('breaker is rejected after a decisive close through its invalidation edge', () => {
  const candles = [
    {open:9,high:10,low:8,close:9},
    {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5},
    {open:12.2,high:12.8,low:10.5,close:11.8},
    {open:11,high:11.2,low:7,close:7.5},
  ];
  const breaker = detectBreakerBlocks(candles, [{id:'s1',idx:1,type:'SUPPLY',low:8,high:11}], 1)[0];
  assert.equal(breaker.invalidated, true);
  assert.equal(breaker.status, 'INVALIDATED');
});

test('advanced liquidity reports equal swing pools and a close-back-inside sweep', () => {
  const c = [];
  for (let i=0;i<16;i++) c.push({open:10,high:11+(i===3||i===8?2:0),low:9,close:10});
  c.push({open:10,high:13.5,low:9.5,close:10.5});
  const result = buildAdvancedLiquidity(c, 1);
  assert.ok(result.poolsHigh.some(p => p.touches >= 2));
  assert.equal(result.sweepDetail?.side, 'BUY_SIDE');
});

test('regime engine exposes trend phase and pullback diagnostics', () => {
  const candles = [];
  for (let i=0;i<60;i++) {
    const close = 100 + i * 0.8 + Math.sin(i) * 0.15;
    candles.push({open:close-0.3,high:close+0.2,low:close-0.5,close});
  }
  const result = runRegimeEngine({candles1H:candles,candles4H:candles});
  assert.ok(result.phase);
  assert.ok(['STRONG','MODERATE','WEAK'].includes(result.trendStrength));
  assert.ok(Object.hasOwn(result, 'pullback'));
});

test('liquidity intelligence distinguishes a close-through breakout from a wick sweep', () => {
  const candles = Array.from({length:12}, (_,i) => ({open:10,high:10.8,low:9.2,close:10}));
  candles[candles.length-1] = {open:10.5,high:11.8,low:10.4,close:11.5};
  const result = buildAdvancedLiquidity(candles, 1, {pdh:11});
  assert.equal(result.eventType, 'BREAKOUT');
  assert.equal(result.breakoutDetail?.direction, 'BULLISH');
  assert.equal(result.sweepDetail, null);
});

test('public findBreakerBlocks API returns integrated retested breaker zones', () => {
  const candles = [{open:9,high:10,low:8,close:9},{open:9,high:11,low:8,close:10},{open:10,high:13,low:9.5,close:12.5},{open:12.2,high:12.8,low:10.5,close:11.8}];
  const result = findBreakerBlocks(candles, [{id:'s1',idx:1,type:'SUPPLY',low:8,high:11}]);
  assert.equal(result[0]?.type, 'Bullish Breaker');
  assert.equal(result[0]?.status, 'fresh');
});

test('main SMC engine exposes integrated breaker, regime, liquidity and weighted score diagnostics', async () => {
  const { runSMCEngine } = await import('./index.js');
  const candles = [];
  for (let i=0;i<90;i++) {
    const close = 2000 + i * 0.2 + Math.sin(i/3) * 1.5;
    candles.push({time:Date.UTC(2026,0,1)+i*3600000,open:close-0.2,high:close+0.7,low:close-0.7,close});
  }
  const result = runSMCEngine(candles,'XAUUSD','Bearish','1H',{candles4H:candles,candles1D:candles,previousLevels:{pdh:2015,pdl:2005,pwh:2020,pwl:2000}});
  assert.ok(Array.isArray(result.breakers));
  assert.ok(result.marketRegime?.regime);
  assert.ok(result.liquidity?.poolsHigh);
  assert.ok(result.scoreBreakdown?.htfAlignment != null);
  assert.ok(result.continuationContext?.policy === 'CONTINUATION_FIRST');
});


test('higher-timeframe bearish institutional reaction requires zone touch and bearish rejection', () => {
  const zones = [{direction:'Bearish',low:100,high:102,midpoint:101,mitigated:false}];
  assert.equal(hasHigherTimeframeInstitutionalReaction({zones,direction:'Bearish',candle:{low:100.5,high:102.5,close:100.8},bearishReject:true}), true);
  assert.equal(hasHigherTimeframeInstitutionalReaction({zones,direction:'Bearish',candle:{low:103,high:104,close:103.2},bearishReject:true}), false);
  assert.equal(hasHigherTimeframeInstitutionalReaction({zones,direction:'Bearish',candle:{low:100.5,high:102.5,close:101.5},bearishReject:false}), false);
});

test('higher-timeframe bullish institutional reaction requires zone touch and bullish rejection', () => {
  const zones = [{direction:'Bullish',low:98,high:100,midpoint:99,mitigated:false}];
  assert.equal(hasHigherTimeframeInstitutionalReaction({zones,direction:'Bullish',candle:{low:97.8,high:99.5,close:99.3},bullishReject:true}), true);
  assert.equal(hasHigherTimeframeInstitutionalReaction({zones,direction:'Bullish',candle:{low:101,high:102,close:101.8},bullishReject:true}), false);
});


test('breaker freshness is measured from the retest candle, not the structural break', () => {
  const candles = [
    {open:9,high:10,low:8,close:9},
    {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5},
    {open:12.2,high:12.8,low:10.5,close:11.8},
    {open:11.8,high:12.2,low:11.2,close:11.9},
    {open:11.9,high:12.1,low:11.3,close:11.8},
    {open:11.8,high:12.0,low:11.4,close:11.7},
  ];
  const breaker = detectBreakerBlocks(candles, [{id:'freshness',idx:1,type:'SUPPLY',low:8,high:11}], 1)[0];
  assert.equal(breaker.retestIndex, 3);
  assert.equal(breaker.barsSinceRetest, 3);
  assert.equal(breaker.fresh, true);
});

test('breaker mitigation is tracked after the initial retest', () => {
  const candles = [
    {open:9,high:10,low:8,close:9},
    {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5},
    {open:12.2,high:12.8,low:10.5,close:11.8},
    {open:11.5,high:11.8,low:10.2,close:10.8},
  ];
  const breaker = detectBreakerBlocks(candles, [{id:'mitigation',idx:1,type:'SUPPLY',low:8,high:11}], 1)[0];
  assert.equal(breaker.mitigated, false);
  assert.equal(breaker.mitigationStatus, 'PARTIALLY_MITIGATED');
  assert.equal(breaker.status, 'RETESTED');
});


test('bearish 4H trend with bullish 1H retracement waits for bearish 4H institutional location reaction', async () => {
  const { runSMCEngine } = await import('./index.js');
  const h4 = [], h1 = [];
  for (let i=0;i<70;i++) { const close=200-i*.7+Math.sin(i*1.1)*1.8; h4.push({time:i,open:close+.25,high:close+.7,low:close-.7,close}); }
  for (let i=0;i<60;i++) { const close=i<52?180-i*.2+Math.sin(i)*.3:180-52*.2+(i-52)*.7+Math.sin(i)*.4; h1.push({time:i,open:close-.25,high:close+.7,low:close-.7,close}); }
  const result = runSMCEngine(h1,'TEST','Bearish','1H',{candles4H:h4,candles1D:h4});
  assert.equal(result.marketRegime.directionalBias,'BEARISH');
  assert.equal(result.marketRegime.lowerTimeframeRetracement,true);
  assert.equal(result.marketRegime.phase,'TREND_PULLBACK');
  assert.equal(result.continuationContext.pullbackLocationGate,true);
  assert.equal(result.entry,null);
});

test('bullish 4H trend with bearish 1H retracement waits for bullish 4H institutional location reaction', async () => {
  const { runSMCEngine } = await import('./index.js');
  const h4 = [], h1 = [];
  for (let i=0;i<70;i++) { const close=100+i*.7+Math.sin(i*1.1)*1.8; h4.push({time:i,open:close-.25,high:close+.7,low:close-.7,close}); }
  for (let i=0;i<60;i++) { const close=i<52?120+i*.2+Math.sin(i)*.3:120+52*.2-(i-52)*.7+Math.sin(i)*.4; h1.push({time:i,open:close+.25,high:close+.7,low:close-.7,close}); }
  const result = runSMCEngine(h1,'TEST','Bullish','1H',{candles4H:h4,candles1D:h4});
  assert.equal(result.marketRegime.directionalBias,'BULLISH');
  assert.equal(result.marketRegime.lowerTimeframeRetracement,true);
  assert.equal(result.marketRegime.phase,'TREND_PULLBACK');
  assert.equal(result.continuationContext.pullbackLocationGate,true);
  assert.equal(result.entry,null);
});


test('nearest liquidity target and opposing obstacle determine directional target selection', () => {
  assert.equal(findNearestDirectionalTarget('Bullish',100,{price:110},{price:106}),106);
  assert.equal(findNearestDirectionalTarget('Bearish',100,{price:90},{price:94}),94);
  assert.equal(findNearestDirectionalTarget('Neutral',100,{price:110},{price:90}),null);
});

test('breaker mitigation separates fresh, partial, full and structural invalidation', () => {
  const base = [
    {open:9,high:10,low:8,close:9},
    {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5},
    {open:12.2,high:12.8,low:10.5,close:11.8},
  ];
  const ob = [{id:'mitigation-test',idx:1,type:'SUPPLY',low:8,high:11}];
  const fresh = detectBreakerBlocks(base, ob, 1)[0];
  assert.equal(fresh.mitigationStatus, 'FRESH');
  assert.equal(fresh.mitigationDepth, 0);
  assert.equal(fresh.retestFresh, true);

  const boundaryGraze = detectBreakerBlocks([...base, {open:11.7,high:12,low:10.9,close:11.4}], ob, 1)[0];
  assert.equal(boundaryGraze.mitigationStatus, 'FRESH');
  assert.ok(boundaryGraze.mitigationDepth > 0 && boundaryGraze.mitigationDepth <= 0.05);

  const partial = detectBreakerBlocks([...base, {open:11.7,high:12,low:9.5,close:11.4}], ob, 1)[0];
  assert.equal(partial.mitigationStatus, 'PARTIALLY_MITIGATED');
  assert.ok(partial.mitigationDepth > 0 && partial.mitigationDepth < 1);
  assert.equal(partial.mitigated, false);
  assert.equal(partial.fresh, false);
  assert.equal(partial.retestFresh, true);

  // A wick consumes the entire zone while the close remains inside: full mitigation,
  // not structural invalidation (a close beyond the far edge is required for invalidation).
  const full = detectBreakerBlocks([...base, {open:11.7,high:12,low:7.8,close:9.5}], ob, 1)[0];
  assert.equal(full.mitigationStatus, 'FULLY_MITIGATED');
  assert.equal(full.mitigated, true);
  assert.equal(full.invalidated, false);

  const invalid = detectBreakerBlocks([...base, {open:11.7,high:12,low:7.2,close:7.7}], ob, 1)[0];
  assert.equal(invalid.mitigationStatus, 'INVALIDATED');
  assert.equal(invalid.invalidated, true);
  assert.equal(invalid.fresh, false);
  assert.equal(invalid.retestFresh, true); // temporal freshness remains separately observable
});

test('breaker retest freshness expires independently of mitigation classification', () => {
  const base = [
    {open:9,high:10,low:8,close:9}, {open:9,high:11,low:8,close:10},
    {open:10,high:13,low:9.5,close:12.5}, {open:12.2,high:12.8,low:10.5,close:11.8},
  ];
  const later = [...base, ...Array.from({length:4},()=>({open:12,high:12.5,low:11.2,close:12.2}))];
  const breaker = detectBreakerBlocks(later,[{id:'old',idx:1,type:'SUPPLY',low:8,high:11}],1)[0];
  assert.equal(breaker.mitigationStatus,'FRESH');
  assert.equal(breaker.retestFresh,false);
  assert.equal(breaker.fresh,false);
});
