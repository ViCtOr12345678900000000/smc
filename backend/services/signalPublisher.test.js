import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { publicationApprovalPayload, isGeminiPublicationEligible } from '../engine/publicationQualification.js';
import { publishQualifiedSignal, retryFailedDeliveries } from './signalPublisher.js';
import { stableOpportunityId } from './persist.js';
process.env.SMC_PUBLICATION_AUTHORITY_SECRET='unit-test-only-authority-secret-32-bytes-minimum';
const logger={warn(){},error(){}};
const riskChecks=['TRADE_GEOMETRY','MINIMUM_RR','ENTRY_DISTANCE','DAILY_TRADE_LIMIT','OPEN_POSITION_LIMIT','DAILY_LOSS_LIMIT'];
function makeSignal(overrides={}) {
 const signal={id:'GEMINI-XAUUSD-1H-BUY-100-98',symbol:'XAUUSD',tf:'1H',entryTf:'1H',side:'BUY',direction:'BUY',entry:100,sl:98,tp1:104,tp2:108,rr:2,livePrice:100,price:100,distanceFromEntryPct:0,orderType:'MARKET',setupCategory:'OB_MITIGATION',entryModel:'OB_MITIGATION',activeZone:{id:'ZONE-1',owner:'ENGINE',category:'ORDER_BLOCK',type:'ORDER_BLOCK',low:98,high:102,tf:'4H',lifecycle:'ACTIVE',originTime:'2026-12-20T00:00:00Z'},selectedEngineZoneId:'ZONE-1',selectedEngineZoneCategory:'ORDER_BLOCK',triggerEvidence:{completedCandle:true,candleTime:'2026-12-20T07:00:00Z'},invalidation:{price:98,reason:'SL'},signalOrigin:'GEMINI',system:'GEMINI',status:'CONFIRMED',validatedStatus:'CONFIRMED',...overrides};
 signal.opportunityId=stableOpportunityId({...signal,opportunityId:null});
 const approvedAt=new Date().toISOString(), expiresAt=new Date(Date.now()+60000).toISOString();
 const approval={version:2,authority:'GEMINI',opportunityId:signal.opportunityId,approvedAt,expiresAt,minRR:2,riskChecks:[...riskChecks],riskSnapshot:{tradesToday:0,openPositions:0,realizedLossR:0},riskLimits:{maxTradesPerDay:2,maxOpenPositions:3,maxDailyLossR:3}};
 approval.signature=createHmac('sha256',process.env.SMC_PUBLICATION_AUTHORITY_SECRET).update(publicationApprovalPayload(signal,approval)).digest('hex');
 signal.publicationApproval=approval;
 return signal;
}
function harness(){
 const opportunities=new Map(),history=[],telegram=[],website=[],reservations=new Map();
 const deps={claimPublication:async(o,id,s,oid)=>{if(opportunities.has(oid))return false;opportunities.set(oid,{origin:o,id,signal:s});return {lease_owner:'test',lease_token:1};},updatePublication:async()=>true,claimDeliveryAttempt:async()=>({lease_owner:'test',lease_token:1}),recordTrade:async s=>history.push(s),sendTelegram:async s=>{telegram.push(s);return true;},broadcast:async s=>{website.push(s);return true;},reserveCapacity:async oid=>{if(reservations.has(oid))return false;const r={reservationId:`R-${oid}`};reservations.set(oid,r);return r;},releaseCapacity:async id=>{for(const [k,v] of reservations)if(v.reservationId===id)reservations.delete(k);return true;},logger};
 return {deps,opportunities,history,telegram,website,reservations};
}

test('complete signed approval is accepted and shared publisher delivers exact levels',async()=>{
 const h=harness(), signal=makeSignal();
 assert.equal(isGeminiPublicationEligible(signal),true);
 assert.equal(await publishQualifiedSignal(signal,{...h.deps,origin:'GEMINI'}),true);
 assert.equal(h.history.length,1); assert.equal(h.telegram[0].entry,100); assert.equal(h.website[0].tp1,104);
});
test('caller-supplied authority metadata without HMAC is rejected at shared publisher',async()=>{
 const h=harness(), signal={...makeSignal(),publicationApproval:{authority:'GEMINI',riskApproved:true,qualificationPassed:true}};
 assert.equal(await publishQualifiedSignal(signal,{...h.deps,origin:'GEMINI'}),false); assert.equal(h.history.length,0);
});
test('Engine-originated signal cannot reuse Gemini approval',async()=>{
 const h=harness(), signal=makeSignal({signalOrigin:'ENGINE',system:'ENGINE'});
 assert.equal(isGeminiPublicationEligible(signal),false);
 assert.equal(await publishQualifiedSignal(signal,{...h.deps,origin:'GEMINI'}),false);
});
test('WAIT and unconfirmed Gemini signals are rejected even with a copied approval',()=>{
 const confirmed=makeSignal();
 assert.equal(isGeminiPublicationEligible({...confirmed,status:'WAITING',validatedStatus:'WAITING'}),false);
 assert.equal(isGeminiPublicationEligible({...confirmed,validatedStatus:'TESTING'}),false);
});
test('every security-relevant signed field is tamper evident',()=>{
 const original=makeSignal();
 const mutations=[
  s=>s.entry++,s=>s.sl++,s=>s.tp1++,s=>s.tp2++,s=>s.rr+=0.1,
  s=>s.setupCategory='FVG_RETRACEMENT',s=>s.activeZone.id='OTHER',s=>s.activeZone.category='FVG',
  s=>s.activeZone.low-=0.1,s=>s.activeZone.high+=0.1,s=>s.activeZone.tf='1D',s=>s.selectedEngineZoneCategory='FVG',
  s=>s.triggerEvidence.completedCandle=false,s=>s.confirmationEvidence={completed:false},s=>s.invalidationConditions={condition:'changed'},
  s=>s.geminiPriceAction={structure:{direction:'SELL'}},s=>s.invalidation.reason='changed',
  s=>s.opportunityId='OPP-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',s=>s.signalOrigin='ENGINE',s=>s.system='ENGINE',
  s=>s.tf='4H',s=>s.entryTf='4H',s=>s.livePrice+=1,s=>s.distanceFromEntryPct=1,s=>s.orderType='LIMIT',s=>s.validatedStatus='WAITING',
 ];
 for(const mutate of mutations){const copy=structuredClone(original);mutate(copy);assert.equal(isGeminiPublicationEligible(copy),false);}
});
test('expired, malformed and missing signatures are rejected',()=>{
 const signal=makeSignal();
 assert.equal(isGeminiPublicationEligible(signal,{now:Date.now()+120000}),false);
 assert.equal(isGeminiPublicationEligible({...signal,publicationApproval:{...signal.publicationApproval,signature:'xyz'}}),false);
 assert.equal(isGeminiPublicationEligible({...signal,publicationApproval:{...signal.publicationApproval,signature:undefined}}),false);
});
test('missing dedicated signing secret fails closed',()=>{
 const signal=makeSignal(), secret=process.env.SMC_PUBLICATION_AUTHORITY_SECRET;
 delete process.env.SMC_PUBLICATION_AUTHORITY_SECRET;
 try { assert.equal(isGeminiPublicationEligible(signal),false); } finally { process.env.SMC_PUBLICATION_AUTHORITY_SECRET=secret; }
});
test('publisher requires atomic reservation and fails closed if reservation is unavailable',async()=>{
 const h=harness(), signal=makeSignal();
 assert.equal(await publishQualifiedSignal(signal,{...h.deps,reserveCapacity:undefined}),false);
 assert.equal(h.history.length,0);
});
test('duplicate concurrent requests cannot publish the same opportunity twice',async()=>{
 const h=harness(), signal=makeSignal();
 const results=await Promise.all(Array.from({length:10},()=>publishQualifiedSignal(signal,{...h.deps})));
 assert.equal(results.filter(Boolean).length,1); assert.equal(h.history.length,1);
});
test('failed publication claim releases the atomic reservation',async()=>{
 const h=harness(), signal=makeSignal();
 const result=await publishQualifiedSignal(signal,{...h.deps,claimPublication:async()=>false});
 assert.equal(result,false); assert.equal(h.reservations.size,0);
});
test('recovery rejects legacy Engine, missing-origin and missing-signature records',async()=>{
 const h=harness();
 const rows=[
  {opportunity_id:'LEGACY-1',signal_origin:'ENGINE',payload:{...makeSignal(),signalOrigin:'ENGINE',system:'ENGINE'}},
  {opportunity_id:'LEGACY-2',payload:makeSignal()},
  {opportunity_id:'LEGACY-3',signal_origin:'GEMINI',payload:{...makeSignal(),publicationApproval:null}},
 ];
 const result=await retryFailedDeliveries(rows,{...h.deps,claimPublicationRecovery:async()=>({lease_owner:'r',lease_token:1})});
 assert.equal(result.length,3); assert.equal(result.every(x=>x.rejected),true); assert.equal(h.telegram.length,0);
});
test('recovery recognizes a history write completed before a crash and does not reserve or duplicate it',async()=>{
 const h=harness(), signal=makeSignal();
 const row={opportunity_id:signal.opportunityId,signal_origin:'GEMINI',payload:signal,publication_state:'HISTORY_FAILED',history_state:'PENDING',telegram_state:'PENDING',website_state:'PENDING'};
 let reserveCalls=0;
 const result=await retryFailedDeliveries([row],{...h.deps,claimPublicationRecovery:async()=>({lease_owner:'r',lease_token:1}),getRiskSnapshot:async()=>({tradesToday:1,openPositions:1,realizedLossR:0,trades:[{id:signal.opportunityId,opportunityId:signal.opportunityId}]}),reserveRecoveryCapacity:async()=>{reserveCalls++;return false;}});
 assert.equal(reserveCalls,0); assert.equal(result.length,1); assert.equal(h.history.length,0); assert.equal(h.telegram.length,1);
});
test('recovery preserves a valid signed payload and retries delivery without re-signing',async()=>{
 const h=harness(), signal=makeSignal();
 const row={opportunity_id:signal.opportunityId,signal_origin:'GEMINI',payload:signal,publication_state:'PUBLISHED',history_state:'RECORDED',telegram_state:'PENDING',website_state:'PENDING'};
 const result=await retryFailedDeliveries([row],{...h.deps,claimPublicationRecovery:async()=>({lease_owner:'r',lease_token:1})});
 assert.equal(result.length,1); assert.equal(h.telegram.length,1); assert.equal(h.website.length,1);
});
