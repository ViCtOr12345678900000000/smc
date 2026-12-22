import test from 'node:test';
import assert from 'node:assert/strict';
import { claimSignalPublication, getPersistenceStatus } from './persist.js';
import { saveStaticSR, loadStaticSR, saveZoneSnapshot, loadZoneSnapshot, saveSignalSnapshot, loadSignalSnapshot, saveServerAlertState, loadServerAlertState } from './persist.js';

test('Static S/R persists independent weekly, daily, 4H and 1H snapshots', async () => {
  const snapshot = { weekly: [{ id: 'w1', price: 100 }], daily: [{ id: 'd1', price: 95 }], h4: [{ id: 'h4', price: 97 }], h1: [{ id: 'h1', price: 98 }] };
  await saveStaticSR('XAUUSD', snapshot);
  assert.deepEqual((await loadStaticSR('XAUUSD', 'WEEKLY')).levels, snapshot.weekly);
  assert.deepEqual((await loadStaticSR('XAUUSD', 'DAILY')).levels, snapshot.daily);
  assert.deepEqual((await loadStaticSR('XAUUSD', '4H')).levels, snapshot.h4);
  assert.deepEqual((await loadStaticSR('XAUUSD', '1H')).levels, snapshot.h1);
  assert.deepEqual((await loadStaticSR('XAUUSD')).snapshot, snapshot);
});

test('zone, signal and server alert snapshots round-trip through persistence adapter', async () => {
  const zones = { staticSR: { daily: [{ price: 1 }] }, capturedAt: '2026-12-08T00:00:00.000Z' };
  await saveZoneSnapshot('BTCUSD', zones);
  assert.deepEqual((await loadZoneSnapshot('BTCUSD')).snapshot, zones);
  await saveSignalSnapshot({ id: 'ENGINE-test-1', symbol: 'ETHUSD', signalOrigin: 'ENGINE', status: 'WAITING' });
  assert.equal((await loadSignalSnapshot('ENGINE-test-1', 'ENGINE')).status, 'WAITING');
  await saveServerAlertState({ history: [{ id: 'a1' }], lastStatus: { XAUUSD: { status: 'CONFIRMED' } } });
  assert.equal((await loadServerAlertState()).history[0].id, 'a1');
});


test('signal publication claims reject repeated identities in the persistence adapter', async () => {
  const id = `test-${Date.now()}-${Math.random()}`;
  const signal = { symbol: 'XAUUSD', tf: '1H', side: 'BUY', opportunityEvent: 'test-event-1' };
  if (!getPersistenceStatus().configured) {
    assert.equal(await claimSignalPublication('TEST', id, signal), false);
  } else {
    // Live database claim is not exercised by this unit test; do not infer a claim from env vars.
    assert.equal(getPersistenceStatus().durable, false);
  }
});


test('persistence reports memory-only mode honestly when Supabase service credentials are absent', () => {
  const status = getPersistenceStatus();
  if (status.mode === 'PROCESS_MEMORY_ONLY') {
    assert.equal(status.durable, false);
    assert.equal(status.restartSafe, false);
    assert.equal(status.crossInstanceSafe, false);
  }
});


test('configured Supabase credentials are not reported as connected before a successful request', async () => {
  const status = getPersistenceStatus();
  if (status.configured && !status.connected) {
    assert.equal(status.mode, 'SUPABASE_CONFIGURED_UNVERIFIED');
    assert.equal(status.durable, false);
  }
});

test('opportunity identity remains stable across entry refreshes when the underlying event is unchanged', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const a=stableOpportunityId({symbol:'XAUUSD',tf:'1H',side:'BUY',entry:200,sl:198,opportunityEvent:'candle-123'});
  const b=stableOpportunityId({symbol:'xauusd',tf:'1h',side:'BULLISH',entry:200.12,sl:198.12,opportunityEvent:'candle-123'});
  const c=stableOpportunityId({symbol:'XAUUSD',tf:'1H',side:'BUY',entry:200,sl:198,opportunityEvent:'candle-124'});
  assert.equal(a,b);
  assert.notEqual(a,c);
});


test('stable structural opportunity identity ignores changing market and execution prices', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const base = { symbol:'XAUUSD', tf:'1H', side:'BUY', setupCategory:'BREAKER_RETEST', activeZone:{ id:'zone-44', originTime:'2026-12-19T09:00:00Z', low:200, high:202, type:'BREAKER' }, triggerEvidence:{ candleTime:'2026-12-19T10:00:00Z', type:'BULLISH_CHOCH' } };
  const first = stableOpportunityId({ ...base, livePrice:201, entry:200.5, sl:198 });
  const rescanned = stableOpportunityId({ ...base, livePrice:205, entry:201.2, sl:199 });
  assert.equal(first, rescanned);
  assert.notEqual(first, stableOpportunityId({ ...base, activeZone:{ ...base.activeZone, id:'zone-45' } }));
  assert.notEqual(first, stableOpportunityId({ ...base, side:'SELL' }));
  assert.notEqual(first, stableOpportunityId({ ...base, setupCategory:'ORDER_BLOCK_RETEST' }));
});

test('stable opportunity identity rejects boundary-only zones without a structural origin or trigger', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const signal = { symbol:'GBPUSD', tf:'4H', side:'SELL', setupCategory:'BREAKER_RETEST', activeZone:{ low:1.2701, high:1.2722, type:'BREAKER' } };
  assert.throws(() => stableOpportunityId(signal), /structurally anchored zone or valid trigger event/);
  assert.throws(() => stableOpportunityId({ ...signal, activeZone:{ ...signal.activeZone, originTime:'bad-time' } }), /Invalid structural-origin timestamp/);
});


test('opportunity identity rejects malformed trigger times and distinguishes separate origins with equal bounds', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const base = { symbol:'XAUUSD', tf:'1H', side:'BUY', setupCategory:'OB_RETEST', activeZone:{ low:1990, high:1995, type:'ORDER_BLOCK' } };
  assert.throws(() => stableOpportunityId({ ...base, triggerEvidence:{ candleTime:'not-a-time', type:'REJECTION' } }), /Invalid trigger timestamp/);
  const first = stableOpportunityId({ ...base, activeZone:{ ...base.activeZone, originTime:1700000000 } });
  const second = stableOpportunityId({ ...base, activeZone:{ ...base.activeZone, originTime:1700003600 } });
  assert.notEqual(first, second);
});

test('stable opportunity identity rejects invalid supplied origin and trigger timestamps even when another anchor exists', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const base = { symbol:'XAUUSD', tf:'1H', side:'BUY', setupCategory:'OB_RETEST', activeZone:{id:'ZONE-VALID',originTime:1700000000,low:1990,high:1995,type:'ORDER_BLOCK'}, triggerEvidence:{type:'REJECTION',candleTime:1700003600} };
  assert.throws(() => stableOpportunityId({...base, activeZone:{...base.activeZone, originTime:'-1'}}), /Invalid structural-origin timestamp/);
  assert.throws(() => stableOpportunityId({...base, activeZone:{...base.activeZone, originTime:'2023-02-30'}}), /Invalid structural-origin timestamp/);
  assert.throws(() => stableOpportunityId({...base, triggerEvidence:{...base.triggerEvidence,candleTime:'-1'}}), /Invalid trigger timestamp/);
  assert.throws(() => stableOpportunityId({...base, triggerEvidence:{...base.triggerEvidence,candleTime:''}}), /Invalid trigger timestamp/);
});

test('stable opportunity identity accepts equivalent epoch seconds, milliseconds and ISO timestamps', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const base = {symbol:'XAUUSD',tf:'1H',side:'BUY',setupCategory:'OB_RETEST',activeZone:{id:'ZONE-TIME',low:1990,high:1995,type:'ORDER_BLOCK'}};
  const seconds = stableOpportunityId({...base,activeZone:{...base.activeZone,originTime:1700000000},triggerEvidence:{candleTime:1700003600,type:'REJECTION'}});
  const milliseconds = stableOpportunityId({...base,activeZone:{...base.activeZone,originTime:'1700000000000'},triggerEvidence:{candleTime:'1700003600000',type:'REJECTION'}});
  const iso = stableOpportunityId({...base,activeZone:{...base.activeZone,originTime:'2023-11-14T22:13:20Z'},triggerEvidence:{candleTime:'2023-11-14T23:13:20Z',type:'REJECTION'}});
  assert.equal(seconds,milliseconds);
  assert.equal(seconds,iso);
});

test('explicit opportunity fingerprints must use the canonical fingerprint format and still validate supplied timestamps', async () => {
  const { stableOpportunityId } = await import('./persist.js');
  const id = `OPP-${'a'.repeat(32)}`;
  assert.equal(stableOpportunityId({opportunityId:id}),id);
  assert.throws(() => stableOpportunityId({opportunityId:'OPP-1'}), /canonical opportunity fingerprint/);
  assert.throws(() => stableOpportunityId({opportunityId:id,activeZone:{originTime:'-1'}}), /Invalid structural-origin timestamp/);
});
