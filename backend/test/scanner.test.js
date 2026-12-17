import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpportunityStore } from '../src/scanner/opportunityStore.js';
import { AutonomousScanner } from '../src/scanner/scannerService.js';

test('scanner refuses to start without a configured market-data service', () => {
  const scanner = new AutonomousScanner({ marketData: null, store: null, instruments: ['XAUUSD'] });
  assert.throws(() => scanner.start(), /SCANNER_DEPENDENCIES_NOT_CONFIGURED/);
});
test('opportunity store deduplicates repeated discoveries and persists state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pti-')); const path = join(dir, 'state.json');
  try {
    const store = new OpportunityStore(path); const candidate = { id: 'LQ:BULL:123', strategy: 'LIQUIDITY_SWEEP_REVERSAL' };
    assert.equal((await store.upsert(candidate)).created, true);
    assert.equal((await store.upsert(candidate)).created, false);
    const reopened = new OpportunityStore(path);
    const rows = await reopened.list(); const events = await reopened.events();
    assert.equal(rows.length, 1); assert.equal(rows[0].observations, 2); assert.equal(events.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('scanner skips overlapping cycles', async () => {
  let release; const gate = new Promise(r => { release = r; });
  const marketData = { snapshot: async () => { await gate; return { publicationAllowed: false, feed: { healthy: false } }; } };
  const scanner = new AutonomousScanner({ marketData, store: new OpportunityStore(join(tmpdir(), `pti-${Date.now()}.json`)), instruments: ['XAUUSD'], timeframes: ['30m'] });
  const first = scanner.runCycle();
  await new Promise(r => setTimeout(r, 5));
  const second = await scanner.runCycle();
  assert.deepEqual(second, { skipped: true, reason: 'CYCLE_ALREADY_RUNNING' });
  release(); await first;
});

test('scanner skips strategy analysis when the latest completed candle is unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pti-cache-')); let analyses = 0;
  const candles = Array.from({ length: 40 }, (_, i) => ({ time: i + 1, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i }));
  const marketData = { snapshot: async () => ({ publicationAllowed: true, feed: { healthy: true }, quote: { healthy: true }, candles, provider: 'test' }) };
  const store = { upsert: async () => ({ created: true }) };
  const scanner = new AutonomousScanner({ marketData, store, instruments: ['BTCUSD'], timeframes: ['30m'], now: () => 1000 });
  try {
    const first = await scanner.runCycle();
    const second = await scanner.runCycle();
    assert.equal(first.marketsChecked, 1);
    assert.equal(second.unchangedSkipped, 1);
    assert.equal(scanner.status().metrics.analyses, 1);
    assert.equal(scanner.status().metrics.unchangedSkipped, 1);
    const stages=scanner.status().trackedMarkets[0].pipelineStages;
    assert.equal(stages.find(x=>x.stage==='STRUCTURE_AND_LIQUIDITY').status,'COMPLETED');
    assert.equal(stages.find(x=>x.stage==='OPPORTUNITY_DISCOVERY').status,'COMPLETED');
    assert.equal(stages.find(x=>x.stage==='STRATEGY_VALIDATION').status,'NOT_RUN');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('scanner round-robins configured markets instead of starving later instruments', async () => {
  const seen = [];
  const marketData = { snapshot: async ({ symbol }) => { seen.push(symbol); return { publicationAllowed: false, feed: { healthy: false } }; } };
  const scanner = new AutonomousScanner({ marketData, store: {}, instruments: ['A','B','C'], timeframes: ['1h'], maxMarketsPerCycle: 2 });
  await scanner.runCycle(); await scanner.runCycle();
  assert.deepEqual(seen, ['A','B','C','A']);
});

test('scanner coalesces duplicate event-driven market requests', () => {
  const scanner = new AutonomousScanner({ marketData: {}, store: {} });
  assert.equal(scanner.enqueueMarket({ symbol: 'XAUUSD', timeframe: '30m' }), true);
  assert.equal(scanner.enqueueMarket({ symbol: 'XAUUSD', timeframe: '30m' }), false);
  assert.equal(scanner.status().metrics.queueCoalesced, 1);
});


test('scanner status exposes latest per-instrument observed price and feed state', async () => {
 const marketData = { snapshot: async () => ({ publicationAllowed:false, provider:'test-provider', observedAt:'2026-12-17T10:00:00.000Z', candles:[{time:1,close:2500}], quote:{bid:2499,ask:2501,healthy:true}, feed:{healthy:false,reason:'STALE_CANDLES'} }) };
 const scanner = new AutonomousScanner({ marketData, store:{}, instruments:['XAUUSD'], timeframes:['30m'] });
 await scanner.runCycle();
 const row = scanner.status().trackedMarkets[0];
 assert.equal(row.symbol,'XAUUSD'); assert.equal(row.price,2500); assert.equal(row.feedHealthy,false); assert.equal(row.status,'DATA_GATED');
});

test('scanner rejects sub-30m setup timeframes and reports allowed universe', async () => {
 const scanner = new AutonomousScanner({ marketData:{snapshot:async()=>({})}, store:{}, instruments:['XAUUSD'], timeframes:['1m','5m','15m','30m','1h','2h','4h','1d'] });
 assert.deepEqual(scanner.status().timeframes,['30m','1h','2h','4h','1d']);
 assert.equal(scanner.enqueueMarket({symbol:'XAUUSD',timeframe:'15m'}),false);
 assert.equal((await scanner.runMarket({symbol:'XAUUSD',timeframe:'15m'})).status,'REJECTED_INELIGIBLE_SETUP_TIMEFRAME');
});

test('scanner enriches candidates with higher-timeframe context and keeps incomplete strategy evidence waiting', async () => {
  const candles = Array.from({length: 45}, (_, i) => ({
    time: (i + 1) * 1_800_000,
    open: 100 + i * 0.15,
    high: 101 + i * 0.15,
    low: 99.5 + i * 0.15,
    close: 100.5 + i * 0.15,
    complete: true,
  }));
  // A completed bullish gap followed by a retracement into its range.
  candles[36] = {...candles[36], open: 106, high: 108, low: 105.5, close: 107.5};
  candles[38] = {...candles[38], open: 109.3, high: 110, low: 109, close: 109.7};
  candles[44] = {...candles[44], open: 108.6, high: 109.1, low: 108.5, close: 108.8};
  const requested = [];
  const marketData = { snapshot: async ({timeframe}) => {
    requested.push(timeframe);
    return { publicationAllowed:true, provider:'test', feed:{healthy:true}, quote:{healthy:true,bid:107.9,ask:108.1}, candles, observedAt:new Date().toISOString() };
  }};
  const records=[];
  const store = { upsert: async (candidate, metadata) => { records.push({candidate,metadata}); return {created:true}; }, transition: async (id,state,reason) => records.push({id,state,reason}) };
  const scanner = new AutonomousScanner({marketData,store,instruments:['XAUUSD'],timeframes:['30m'],maxMarketsPerCycle:1});
  await scanner.runMarket({symbol:'XAUUSD',timeframe:'30m',force:true});
  assert.ok(records.some(x=>x.candidate), 'synthetic completed candles should produce a discovery candidate');
  assert.ok(requested.includes('1h'));
  assert.ok(records.find(x=>x.candidate).candidate.strategyValidation);
  assert.ok(records.some(x=>x.state==='WAITING_FOR_CONFIRMATION'));
  assert.ok(!requested.includes('15m'));
});

test('scanner keeps independent diagnostics for each symbol and setup timeframe', async () => {
  const marketData = { snapshot: async ({ timeframe }) => ({
    publicationAllowed: false,
    provider: 'test-provider',
    candles: [{ time: 1, close: timeframe === '30m' ? 2500 : 2600 }],
    quote: { bid: 2499, ask: 2501, healthy: true },
    feed: { healthy: false, reason: 'STALE_CANDLES' }
  }) };
  const scanner = new AutonomousScanner({ marketData, store: {}, instruments: ['XAUUSD'], timeframes: ['30m', '1h'] });
  await scanner.runMarket({ symbol: 'XAUUSD', timeframe: '30m' });
  await scanner.runMarket({ symbol: 'XAUUSD', timeframe: '1h' });
  const rows = scanner.status().trackedMarkets;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.timeframe), ['30m', '1h']);
  assert.equal(scanner.status().candidateNotifications, false);
  assert.equal(scanner.status().publicationPolicy, 'CONFIRMED_AUTHORIZED_SETUPS_ONLY');
});

test('scanner reports all eight strategy families separately from candidate detection and validation', async () => {
  const candles = Array.from({length:45}, (_, i) => ({
    time:(i+1)*1_800_000, open:100+i*.15, high:101+i*.15, low:99.5+i*.15, close:100.5+i*.15, complete:true
  }));
  candles[36] = {...candles[36], open:106, high:108, low:105.5, close:107.5};
  candles[38] = {...candles[38], open:109.3, high:110, low:109, close:109.7};
  candles[44] = {...candles[44], open:108.6, high:109.1, low:108.5, close:108.8};
  const marketData = { snapshot: async ({timeframe}) => ({ publicationAllowed:true, provider:'test', feed:{healthy:true}, quote:{healthy:true,bid:107.9,ask:108.1}, candles }) };
  const store = { upsert: async () => ({created:true}), transition: async () => ({}) };
  const scanner = new AutonomousScanner({marketData,store,instruments:['XAUUSD'],timeframes:['30m']});
  const result = await scanner.runMarket({symbol:'XAUUSD',timeframe:'30m',force:true});
  assert.equal(result.strategyFamiliesEvaluated.length,8);
  assert.ok(result.candidateFamilies.includes('FVG_RETRACEMENT'));
  assert.equal(result.strategyValidation.waiting, result.candidatesFound);
  const row = scanner.status().trackedMarkets[0];
  const coverage = row.pipelineStages.find(x=>x.stage==='STRATEGY_FAMILY_COVERAGE');
  assert.equal(coverage.status,'COMPLETED');
  assert.ok(coverage.notDetected.length > 0);
  assert.equal(row.pipelineStages.find(x=>x.stage==='STRATEGY_VALIDATION').status,'BLOCKED');
  assert.equal(row.pipelineStages.find(x=>x.stage==='PROBABILITY_RESEARCH').status,'BLOCKED');
  assert.equal(row.pipelineStages.find(x=>x.stage==='GEMINI_REVIEW').status,'NOT_RUN');
  assert.equal(row.pipelineStages.find(x=>x.stage==='AUTHORIZATION').status,'BLOCKED');
});
