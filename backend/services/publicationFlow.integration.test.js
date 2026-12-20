import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyGeminiPublication } from '../engine/publicationQualification.js';
import { publishQualifiedSignal } from './signalPublisher.js';

// Service-level integration harness: real deterministic qualification and publisher,
// with only database, Telegram and WebSocket boundaries mocked.
function harness() {
  const opportunities = new Map(); const history=[]; const telegram=[]; const website=[];
  const deps = {
    claimPublication: async (origin,id,signal,opportunityId) => {
      if (opportunities.has(opportunityId)) return false;
      opportunities.set(opportunityId,{origin,id,signal}); return true;
    },
    updatePublication: async () => true,
    recordTrade: async signal => history.push(signal),
    sendTelegram: async signal => { telegram.push(signal); return true; },
    broadcast: signal => website.push(signal),
    logger:{error(){},warn(){}},
  };
  return {deps,opportunities,history,telegram,website};
}
const engine = {id:'ENGINE-XAUUSD-4H-1H-SELL',symbol:'XAUUSD',tf:'1H',entryTf:'1H',side:'SELL',entry:200,sl:202,tp1:196,rr:2,score20:18,status:'CONFIRMED',validatedStatus:'CONFIRMED',activeZone:{id:'ZONE-XAU-1',originTime:'2026-12-19T10:00:00Z',low:199,high:201,type:'ORDER_BLOCK'},setupCategory:'ORDER_BLOCK_RETEST'};

test('Engine qualification flows through shared publication to history, website and Telegram', async () => {
  const h=harness();
  const result=await publishQualifiedSignal(engine,{...h.deps,origin:'ENGINE'});
  assert.equal(result,true); assert.equal(h.history.length,1); assert.equal(h.website.length,1); assert.equal(h.telegram.length,1);
});

test('Gemini must pass deterministic Engine qualification and publishes deterministic Engine levels only', async () => {
  const h=harness();
  const gate=qualifyGeminiPublication({ai:{side:'SELL',entry:205,sl:207,tp1:201},engineSignal:engine,engineContext:{marketRegime:{regime:'TRENDING_BEARISH'},continuationContext:{}}});
  assert.equal(gate.pass,true);
  const rejected=qualifyGeminiPublication({ai:{side:'BUY'},engineSignal:{...engine,status:'WAITING'},engineContext:{}});
  assert.equal(rejected.pass,false);
  const gemini={...engine,...gate.levels,id:'GEMINI-same-opportunity',signalOrigin:'GEMINI'};
  assert.equal(await publishQualifiedSignal(gemini,{...h.deps,origin:'GEMINI'}),true);
  assert.equal(h.history[0].entry,engine.entry); assert.equal(h.history[0].sl,engine.sl);
});

test('scanner-style Engine and Gemini candidates share one durable publication identity', async () => {
  const h=harness();
  const scannerEngine={...engine,id:'SCANNER-ENGINE-1'};
  const scannerGemini={...engine,id:'SCANNER-GEMINI-1',signalOrigin:'GEMINI'};
  assert.equal(await publishQualifiedSignal(scannerEngine,{...h.deps,origin:'ENGINE'}),true);
  assert.equal(await publishQualifiedSignal(scannerGemini,{...h.deps,origin:'GEMINI'}),false);
  assert.equal(h.history.length,1); assert.equal(h.website.length,1); assert.equal(h.telegram.length,1);
});

test('history failure leaves a claimed, explicitly failed publication and suppresses duplicate delivery', async () => {
  const h=harness();
  const result=await publishQualifiedSignal(engine,{...h.deps,recordTrade:async()=>{throw new Error('history store unavailable');},origin:'ENGINE'});
  assert.equal(result,true); assert.equal(h.telegram.length,0); assert.equal(h.website.length,0);
  assert.equal(await publishQualifiedSignal(engine,{...h.deps,origin:'GEMINI'}),false);
});
