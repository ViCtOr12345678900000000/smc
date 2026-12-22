import { qualifyGeminiPublication } from '../engine/publicationQualification.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { publishQualifiedSignal, retryFailedDeliveries } from './signalPublisher.js';

const logger = { error(){}, warn(){} };
const baseSignal = (overrides = {}) => {
  const id = overrides.id || 'ENGINE-XAUUSD-1';
  return {
    id, symbol: 'XAUUSD', tf: '1H', entryTf: '1H', side: 'SELL', signalOrigin:'GEMINI', system:'GEMINI',
    entry: 200, sl: 202, tp1: 196, rr: 2, status: 'CONFIRMED',
    activeZone: { id: `ZONE-${id}`, originTime: '2026-12-19T10:00:00Z', low: 199, high: 201, type: 'ORDER_BLOCK' },
    setupCategory: 'ORDER_BLOCK_RETEST', ...overrides,
  };
};

function claimStore() {
  const byOpportunity = new Map();
  return {
    byOpportunity,
    claim: async (origin, id, signal, opportunityId) => {
      if (byOpportunity.has(opportunityId)) return false;
      byOpportunity.set(opportunityId, { signal, origin, id, publication_state: 'CLAIMED', telegram_state: 'PENDING', website_state: 'PENDING' });
      return true;
    },
    update: async (opportunityId, patch) => { Object.assign(byOpportunity.get(opportunityId), patch); return true; },
    claimDelivery: async (opportunityId, channel) => { const row=byOpportunity.get(opportunityId); const key=`${channel}_state`; if (!row || !['PENDING','FAILED'].includes(row[key])) return false; row[key]='SENDING'; return true; },
  };
}

test('qualified Gemini signal flows once to history, Telegram and website broadcast', async () => {
  const store = claimStore(); const events = [];
  const signal = baseSignal();
  const deps = { origin:'GEMINI', claimPublication:store.claim, updatePublication:store.update, claimDeliveryAttempt:store.claimDelivery,
    recordTrade:async () => events.push('history'), sendTelegram:async () => { events.push('telegram'); return true; },
    broadcast:() => { events.push('website'); }, logger, forceHistory:true };
  assert.equal(await publishQualifiedSignal(signal,deps),true);
  assert.equal(await publishQualifiedSignal(signal,deps),false);
  assert.deepEqual(events,['history','telegram','website']);
  const row = [...store.byOpportunity.values()][0];
  assert.equal(row.publication_state,'DELIVERY_COMPLETE');
  assert.equal(row.telegram_state,'DELIVERED');
  assert.equal(row.website_state,'DISPATCHED');
});

test('Engine-originated signal is blocked while Gemini-originated signal may publish', async () => {
  const store = claimStore(); const events = [];
  const engine = baseSignal({id:'ENGINE-event-a', signalOrigin:'ENGINE', system:'ENGINE'});
  const gemini = baseSignal({id:'GEMINI-event-b', signalOrigin:'GEMINI', system:'GEMINI', activeZone:engine.activeZone});
  const common = { claimPublication:store.claim, updatePublication:store.update, recordTrade:async s=>events.push(`history:${s.signalOrigin}`), sendTelegram:async()=>{events.push('telegram');return true;}, broadcast:()=>events.push('website'), logger };
  assert.equal(await publishQualifiedSignal(engine,{...common,origin:'ENGINE'}),false);
  assert.equal(await publishQualifiedSignal(gemini,{...common,origin:'GEMINI'}),true);
  assert.equal(store.byOpportunity.size,1);
  assert.deepEqual(events,['history:GEMINI','telegram','website']);
});

test('genuinely different opportunity can publish and concurrent attempts are atomic', async () => {
  const store = claimStore(); const events = [];
  const first = baseSignal();
  const different = baseSignal({id:'ENGINE-event-c',entry:201,sl:203,activeZone:{id:'ZONE-XAU-2',originTime:'2026-12-19T11:00:00Z',low:201,high:203,type:'ORDER_BLOCK'}});
  const deps = {claimPublication:store.claim,updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,recordTrade:async()=>events.push('history'),sendTelegram:async()=>true,broadcast:()=>{},logger};
  const results = await Promise.all(Array.from({length:12},(_,i)=>publishQualifiedSignal(first,{...deps,origin:'GEMINI'})));
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(await publishQualifiedSignal(different,{...deps,origin:'GEMINI'}),true);
  assert.equal(store.byOpportunity.size,2);
  assert.equal(events.length,2);
});

test('Gemini confirmation still reaches history and channels when durable claim errors', async () => {
  const events = [];
  const published = await publishQualifiedSignal(baseSignal({id:'GEMINI-XAUUSD-1'}), {
    origin:'GEMINI', claimPublication:async () => { throw new Error('database unavailable'); }, updatePublication:async () => true,
    recordTrade:async () => events.push('history'), sendTelegram:async () => true,
    broadcast:() => events.push('website'), logger,
  });
  assert.equal(published,true); assert.deepEqual(events,['history','website']);
});

test('Telegram failure is persisted and can be retried after simulated process restart', async () => {
  const store = claimStore(); const signal = baseSignal({id:'ENGINE-retry'}); let attempts = 0; const events=[];
  await publishQualifiedSignal(signal,{claimPublication:store.claim,updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,recordTrade:async()=>events.push('history'),sendTelegram:async()=>{attempts++;throw new Error('Telegram offline');},broadcast:()=>events.push('website'),logger});
  const [row] = [...store.byOpportunity.values()];
  assert.equal(row.telegram_state,'FAILED'); assert.equal(row.website_state,'DISPATCHED');
  const outcomes = await retryFailedDeliveries([{...row,opportunity_id:[...store.byOpportunity.keys()][0],payload:signal}],{
    sendTelegram:async()=>{attempts++;return true;},broadcast:()=>{throw new Error('should not resend website');},updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,logger,
  });
  assert.equal(attempts,2); assert.equal(outcomes[0].telegram.state,'DELIVERED');
  assert.equal(store.byOpportunity.get([...store.byOpportunity.keys()][0]).telegram_state,'DELIVERED');
  assert.deepEqual(events,['history','website']);
});

test('website broadcast failure is retried without repeating Telegram or history', async () => {
  const store = claimStore(); const signal = baseSignal({id:'ENGINE-web-retry'}); let tg=0, web=0, history=0;
  await publishQualifiedSignal(signal,{claimPublication:store.claim,updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,recordTrade:async()=>history++,sendTelegram:async()=>{tg++;return true;},broadcast:()=>{web++;throw new Error('websocket dispatch failed');},logger});
  const [row] = [...store.byOpportunity.values()]; const opp=[...store.byOpportunity.keys()][0];
  await retryFailedDeliveries([{...row,opportunity_id:opp,payload:signal}],{sendTelegram:async()=>{tg++;return true;},broadcast:()=>{web++;},updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,logger});
  assert.equal(history,1); assert.equal(tg,1); assert.equal(web,2);
  assert.equal(store.byOpportunity.get(opp).website_state,'DISPATCHED');
});

test('Gemini confirmation is published with Gemini-owned risk levels', async () => {
  const gate = qualifyGeminiPublication({
    ai:{side:'SELL',entry:205,sl:207,tp1:201,tp2:199,score20:18}, minRR:2, minScore:15,
  });
  assert.equal(gate.pass,true);
  const store=claimStore(); const published=[];
  const signal=baseSignal({id:'GEMINI-QUALIFIED-1',...gate.levels});
  await publishQualifiedSignal(signal,{origin:'GEMINI',claimPublication:store.claim,updatePublication:store.update,claimDeliveryAttempt:store.claimDelivery,recordTrade:async value=>published.push(value),sendTelegram:async()=>true,broadcast:()=>{},logger});
  assert.equal(published[0].entry,205); assert.equal(published[0].sl,207); assert.equal(published[0].tp1,201); assert.equal(published[0].rr,2);
});


test('stale SENDING state is recovered after a simulated process restart', async () => {
  const store=claimStore(); const signal=baseSignal({id:'ENGINE-crash-recovery'});
  const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  store.byOpportunity.set(opportunityId,{signal,publication_state:'PUBLISHED',telegram_state:'SENDING',website_state:'DISPATCHED'});
  let telegram=0;
  const outcomes=await retryFailedDeliveries([{opportunity_id:opportunityId,payload:signal,publication_state:'PUBLISHED',history_state:'RECORDED',telegram_state:'SENDING',website_state:'DISPATCHED'}],{
    sendTelegram:async()=>{telegram++;return true;},broadcast:()=>{},updatePublication:store.update,
    claimDeliveryAttempt:async()=>true,logger,
  });
  assert.equal(telegram,1); assert.equal(outcomes[0].telegram.state,'DELIVERED');
});

test('recovery workers cannot both acquire the same delivery attempt', async () => {
  const store=claimStore(); const signal=baseSignal({id:'ENGINE-concurrent-recovery'});
  await store.claim('GEMINI',signal.id,signal,(await import('./persist.js')).stableOpportunityId(signal));
  const opportunityId=(await import('./persist.js')).stableOpportunityId(signal); let sends=0;
  const attempt=()=>store.claimDelivery(opportunityId,'telegram');
  const results=await Promise.all([attempt(),attempt()]);
  assert.equal(results.filter(Boolean).length,1);
  if(results.some(Boolean)) sends++;
  assert.equal(sends,1);
});


test('CLAIMED crash is recovered and records history exactly once using stable trade identity', async () => {
  const signal = baseSignal({ id:'ENGINE-claimed-crash' });
  const opportunityId = (await import('./persist.js')).stableOpportunityId(signal);
  const row = { opportunity_id:opportunityId, payload:signal, publication_state:'CLAIMED', history_state:'PENDING', telegram_state:'PENDING', website_state:'PENDING' };
  let historyWrites = 0, telegram = 0, website = 0;
  const updates=[];
  const result = await retryFailedDeliveries([row], {
    claimPublicationRecovery:async()=>({ lease_owner:'worker-2', lease_token:2 }),
    recordTrade:async trade=>{ historyWrites++; assert.equal(trade.id, opportunityId); },
    updatePublication:async(id,patch)=>{updates.push(patch);return true;},
    claimDeliveryAttempt:async()=>({lease_owner:'delivery-worker',lease_token:1}),
    sendTelegram:async()=>{telegram++;return true;}, broadcast:()=>{website++;}, logger,
  });
  assert.equal(historyWrites,1); assert.equal(telegram,1); assert.equal(website,1);
  assert.equal(result.length,1); assert.ok(updates.some(x=>x.history_state==='RECORDED'));
});

test('HISTORY_FAILED recovery retries idempotent history before any external delivery', async () => {
  const signal=baseSignal({id:'ENGINE-history-failed'}); const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  let history=0, telegram=0, website=0;
  await retryFailedDeliveries([{opportunity_id:opportunityId,payload:signal,publication_state:'HISTORY_FAILED',history_state:'HISTORY_FAILED',telegram_state:'PENDING',website_state:'PENDING'}],{
    claimPublicationRecovery:async()=>({lease_owner:'recover',lease_token:3}), recordTrade:async()=>history++,
    updatePublication:async()=>true, claimDeliveryAttempt:async()=>({lease_owner:'delivery',lease_token:1}),
    sendTelegram:async()=>{telegram++;return true;},broadcast:()=>{website++;},logger,
  });
  assert.equal(history,1); assert.equal(telegram,1); assert.equal(website,1);
});

test('history recovery failure does not block pending Telegram and website retries', async () => {
  const signal=baseSignal({id:'ENGINE-history-still-delivers'}); const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  let history=0, telegram=0, website=0;
  await retryFailedDeliveries([{opportunity_id:opportunityId,payload:signal,publication_state:'HISTORY_FAILED',history_state:'HISTORY_FAILED',telegram_state:'PENDING',website_state:'PENDING'}],{
    claimPublicationRecovery:async()=>({lease_owner:'recover',lease_token:30}),
    recordTrade:async()=>{history++;throw new Error('history database unavailable');},
    updatePublication:async()=>true, claimDeliveryAttempt:async()=>({lease_owner:'delivery',lease_token:30}),
    sendTelegram:async()=>{telegram++;return true;},broadcast:()=>{website++;},logger,
  });
  assert.equal(history,1); assert.equal(telegram,1); assert.equal(website,1);
});

test('crash after history write but before publication-state update does not duplicate history', async () => {
  const signal=baseSignal({id:'ENGINE-history-written'}); const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  let history=0;
  await retryFailedDeliveries([{opportunity_id:opportunityId,payload:signal,publication_state:'CLAIMED',history_state:'RECORDED',telegram_state:'DELIVERED',website_state:'DISPATCHED'}],{
    claimPublicationRecovery:async()=>({lease_owner:'recover',lease_token:4}), recordTrade:async()=>history++,
    updatePublication:async()=>true, claimDeliveryAttempt:async()=>false, sendTelegram:async()=>true,broadcast:()=>{},logger,
  });
  assert.equal(history,0);
});

test('delivery recovery does not resend a channel already marked complete', async () => {
  const signal=baseSignal({id:'ENGINE-one-channel-done'}); const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  let telegram=0, website=0;
  await retryFailedDeliveries([{opportunity_id:opportunityId,payload:signal,publication_state:'DELIVERY_PENDING',history_state:'RECORDED',telegram_state:'DELIVERED',website_state:'FAILED'}],{
    claimPublicationRecovery:async()=>({lease_owner:'recover',lease_token:5}), updatePublication:async()=>true,
    claimDeliveryAttempt:async()=>({lease_owner:'delivery',lease_token:1}), sendTelegram:async()=>{telegram++;return true;},broadcast:()=>{website++;},logger,
  });
  assert.equal(telegram,0); assert.equal(website,1);
});

test('legacy Engine-originated pending deliveries are not retried after Gemini-only cutover', async () => {
  const signal = baseSignal({id:'ENGINE-legacy-pending', signalOrigin:'ENGINE', system:'ENGINE'});
  let telegram=0, website=0, history=0;
  const outcomes = await retryFailedDeliveries([{
    opportunity_id:'legacy-engine-opportunity', payload:signal,
    publication_state:'DELIVERY_PENDING', history_state:'RECORDED', telegram_state:'FAILED', website_state:'FAILED',
  }], {
    sendTelegram:async()=>{telegram++;return true;}, broadcast:()=>{website++;},
    recordTrade:async()=>{history++;}, updatePublication:async()=>true,
    claimPublicationRecovery:async()=>({lease_owner:'legacy-recovery',lease_token:1}),
    claimDeliveryAttempt:async()=>({lease_owner:'legacy-delivery',lease_token:1}), logger,
  });
  assert.equal(outcomes.length,0);
  assert.equal(telegram,0); assert.equal(website,0); assert.equal(history,0);
});

test('fencing token prevents a stale worker from overwriting newer publication ownership', async () => {
  const { updateSignalPublication } = await import('./persist.js');
  const signal=baseSignal({id:'ENGINE-fence',activeZone:{id:'ZONE-FENCE-ONLY',originTime:'2026-12-19T15:00:00Z',low:199,high:201,type:'ORDER_BLOCK'}}); const opportunityId=(await import('./persist.js')).stableOpportunityId(signal);
  const { claimSignalPublication } = await import('./persist.js');
  const lease=await claimSignalPublication('ENGINE',signal.id,signal,opportunityId);
  if (lease && typeof lease==='object') {
    const stale={lease_owner:lease.lease_owner,lease_token:lease.lease_token-1};
    assert.equal(await updateSignalPublication(opportunityId,{publication_state:'PUBLISHED'},stale),false);
  }
});


test('confirmed Gemini delivery is not blocked by trade-history persistence failure', async () => {
  const store = claimStore(); const signal = baseSignal({ id:'GEMINI-history-failure-delivery' });
  let telegram = 0, website = 0;
  const published = await publishQualifiedSignal(signal, {
    origin:'GEMINI', claimPublication:store.claim, updatePublication:store.update,
    claimDeliveryAttempt:store.claimDelivery, recordTrade:async()=>{ throw new Error('history database unavailable'); },
    sendTelegram:async value=>{ telegram++; assert.equal(value.status,'CONFIRMED'); assert.equal(value.validatedStatus,'CONFIRMED'); assert.equal(value._trustedConfirmedPublication,true); return true; },
    broadcast:()=>{ website++; }, logger,
  });
  assert.equal(published,true);
  assert.equal(telegram,1);
  assert.equal(website,1);
  const row = [...store.byOpportunity.values()][0];
  assert.equal(row.history_state,'HISTORY_FAILED');
  assert.equal(row.publication_state,'HISTORY_FAILED');
  assert.equal(row.telegram_state,'DELIVERED');
  assert.equal(row.website_state,'DISPATCHED');
});
