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
  const scanner = new AutonomousScanner({ marketData, store: new OpportunityStore(join(tmpdir(), `pti-${Date.now()}.json`)), instruments: ['XAUUSD'], timeframes: ['15m'] });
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
  const scanner = new AutonomousScanner({ marketData, store, instruments: ['BTCUSD'], timeframes: ['5m'], now: () => 1000 });
  try {
    const first = await scanner.runCycle();
    const second = await scanner.runCycle();
    assert.equal(first.marketsChecked, 1);
    assert.equal(second.unchangedSkipped, 1);
    assert.equal(scanner.status().metrics.analyses, 1);
    assert.equal(scanner.status().metrics.unchangedSkipped, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('scanner round-robins configured markets instead of starving later instruments', async () => {
  const seen = [];
  const marketData = { snapshot: async ({ symbol }) => { seen.push(symbol); return { publicationAllowed: false, feed: { healthy: false } }; } };
  const scanner = new AutonomousScanner({ marketData, store: {}, instruments: ['A','B','C'], timeframes: ['1m'], maxMarketsPerCycle: 2 });
  await scanner.runCycle(); await scanner.runCycle();
  assert.deepEqual(seen, ['A','B','C','A']);
});

test('scanner coalesces duplicate event-driven market requests', () => {
  const scanner = new AutonomousScanner({ marketData: {}, store: {} });
  assert.equal(scanner.enqueueMarket({ symbol: 'XAUUSD', timeframe: '1m' }), true);
  assert.equal(scanner.enqueueMarket({ symbol: 'XAUUSD', timeframe: '1m' }), false);
  assert.equal(scanner.status().metrics.queueCoalesced, 1);
});
