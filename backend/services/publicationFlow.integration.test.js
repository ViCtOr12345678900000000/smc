import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyGeminiPublication } from '../engine/publicationQualification.js';
import { publishQualifiedSignal } from './signalPublisher.js';

function harness(){const calls=[];return{calls,deps:{claimPublication:async()=>{calls.push('claim');return true;},updatePublication:async()=>true,recordTrade:async()=>calls.push('history'),sendTelegram:async()=>calls.push('telegram'),broadcast:async()=>calls.push('website'),reserveCapacity:async()=>({reservationId:'r'}),releaseCapacity:async()=>true,logger:{warn(){},error(){}}}};}
function completedCandles(){const interval=30*60*1000,last=Date.now()-interval;return Array.from({length:12},(_,i)=>{const close=100+i*.1;return{time:last-(11-i)*interval,open:close-.05,high:close+.1,low:close-.1,close,complete:true,_stale:false};});}

test('a caller-created Gemini-looking signal cannot cross the shared publication boundary',async()=>{
 process.env.SMC_PUBLICATION_AUTHORITY_SECRET='test-secret-for-publication-flow';
 const h=harness();
 const signal={id:'GEMINI-FAKE',symbol:'XAUUSD',tf:'1H',entryTf:'1H',side:'BUY',entry:100,sl:98,tp1:104,tp2:108,rr:2,status:'CONFIRMED',validatedStatus:'CONFIRMED',signalOrigin:'GEMINI',system:'GEMINI',authority:'GEMINI',riskApproved:true,qualificationPassed:true,publicationApproval:{authority:'GEMINI',riskApproved:true,qualificationPassed:true}};
 assert.equal(await publishQualifiedSignal(signal,{...h.deps,origin:'GEMINI'}),false);
 assert.deepEqual(h.calls,[]);
});
test('Gemini without exact Engine zone ownership and boundaries is rejected',()=>{
 const candles=completedCandles();
 const gate=qualifyGeminiPublication({ai:{symbol:'XAUUSD',side:'SELL',entry:205,sl:207,tp1:201,selectedEngineZoneId:'ZONE-1',selectedEngineZoneCategory:'ORDER_BLOCK',activeZone:{id:'ZONE-1',category:'ORDER_BLOCK',tf:'4H',low:199,high:201,owner:'ENGINE',symbol:'XAUUSD'},setupCategory:'OB_MITIGATION',triggerConfirmed:true,confirmTf:'30M',triggerEvidence:{completedCandle:true,candleTime:candles.at(-1).time},_trustedConfirmationCandles:candles},engineZones:{ORDER_BLOCK:[{id:'ZONE-1',owner:'ENGINE',symbol:'XAUUSD',category:'ORDER_BLOCK',tf:'4H',low:198,high:202,lifecycle:'ACTIVE'}]}});
 assert.equal(gate.pass,false); assert.equal(gate.reason,'ENGINE_ZONE_BOUNDARIES_MISMATCH');
});
test('Engine analysis candidates are never publishable',async()=>{
 const h=harness();
 const engine={id:'ENGINE-XAUUSD-1',symbol:'XAUUSD',tf:'1H',side:'BUY',entry:100,sl:98,tp1:104,rr:2,status:'ANALYSIS_ONLY',validatedStatus:'ANALYSIS_ONLY',signalOrigin:'ENGINE',system:'ENGINE'};
 assert.equal(await publishQualifiedSignal(engine,{...h.deps,origin:'ENGINE'}),false);
 assert.deepEqual(h.calls,[]);
});
