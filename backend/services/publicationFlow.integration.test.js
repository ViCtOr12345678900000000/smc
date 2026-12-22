import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyGeminiPublication } from '../engine/publicationQualification.js';
import { publishQualifiedSignal } from './signalPublisher.js';

function harness() {
  const opportunities = new Map(); const history=[]; const telegram=[]; const website=[];
  const deps = {
    claimPublication: async (origin,id,signal,opportunityId) => { if (opportunities.has(opportunityId)) return false; opportunities.set(opportunityId,{origin,id,signal}); return true; },
    updatePublication: async () => true,
    recordTrade: async signal => history.push(signal),
    sendTelegram: async signal => { telegram.push(signal); return true; },
    broadcast: signal => website.push(signal), logger:{error(){},warn(){}},
  };
  return {deps,opportunities,history,telegram,website};
}
const gemini = {id:'GEMINI-XAUUSD-1H-SELL',symbol:'XAUUSD',tf:'1H',entryTf:'1H',side:'SELL',direction:'Bearish',entry:200,sl:202,tp1:196,tp2:194,rr:2,score20:18,status:'CONFIRMED',validatedStatus:'CONFIRMED',signalOrigin:'GEMINI',system:'GEMINI',activeZone:{id:'ZONE-XAU-1',originTime:'2026-12-19T10:00:00Z',low:199,high:201,type:'ORDER_BLOCK'},setupCategory:'ORDER_BLOCK_RETEST'};
const engine = {...gemini,id:'ENGINE-XAUUSD-1H-SELL',signalOrigin:'ENGINE',system:'ENGINE'};

test('Gemini-originated confirmed trade flows to history, website and Telegram', async () => {
  const h=harness();
  assert.equal(await publishQualifiedSignal(gemini,{...h.deps,origin:'GEMINI'}),true);
  assert.equal(h.history.length,1); assert.equal(h.website.length,1); assert.equal(h.telegram.length,1);
  assert.equal(h.telegram[0].signalOrigin,'GEMINI');
});

test('Engine-originated independent signal is suppressed from all publication channels', async () => {
  const h=harness();
  assert.equal(await publishQualifiedSignal(engine,{...h.deps,origin:'ENGINE'}),false);
  assert.equal(h.history.length,0); assert.equal(h.website.length,0); assert.equal(h.telegram.length,0);
});

test('conflicting Engine system label cannot be published even when signalOrigin says Gemini', async () => {
  const h=harness();
  const conflicted={...gemini,id:'GEMINI-CONFLICTED',system:'ENGINE'};
  assert.equal(await publishQualifiedSignal(conflicted,{...h.deps,origin:'GEMINI'}),false);
  assert.equal(h.history.length,0); assert.equal(h.telegram.length,0); assert.equal(h.website.length,0);
});

test('Gemini publication uses Gemini-proposed prices even when Engine proposes different prices', async () => {
  const h=harness();
  const gate=qualifyGeminiPublication({ai:{side:'SELL',entry:205,sl:207,tp1:201,tp2:199,score20:18},engineSignal:{side:'BUY',status:'WAITING',score20:0,entry:100,sl:99,tp1:102},engineContext:{marketRegime:{regime:'RANGING'}},minRR:2,minScore:15});
  assert.equal(gate.pass,true);
  const signal={...gemini,...gate.levels,id:'GEMINI-OWN-LEVELS'};
  await publishQualifiedSignal(signal,{...h.deps,origin:'GEMINI'});
  assert.equal(h.history[0].entry,205); assert.equal(h.history[0].sl,207); assert.equal(h.history[0].tp1,201);
});

test('confirmed Gemini signal without zone timestamps still reaches history, Telegram and website', async () => {
  const h = harness();
  const noTimestamp = {...gemini, id:'GEMINI-NO-TIMESTAMP', activeZone:{id:'ZONE-NO-TS',low:199,high:201,type:'SUPPORT'}, triggerEvidence:null};
  assert.equal(await publishQualifiedSignal(noTimestamp,{...h.deps,origin:'GEMINI'}),true);
  assert.equal(h.history.length,1); assert.equal(h.telegram.length,1); assert.equal(h.website.length,1);
});
