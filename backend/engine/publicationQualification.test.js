import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyGeminiPublication } from './publicationQualification.js';
const active=(id,category,low=98,high=102,tf='4H')=>({id,category,owner:'ENGINE',symbol:'XAUUSD',low,high,tf,lifecycle:'ACTIVE'});
const confirmationCandles=(tf='30M')=>{const interval=({'15M':15,'30M':30,'1H':60,'4H':240}[tf]||30)*60*1000,last=Date.now()-interval;return Array.from({length:12},(_,i)=>{const close=100+i*.1;return{time:last-(11-i)*interval,open:close-.05,high:close+.1,low:close-.1,close,complete:true,_stale:false};});};
const confirmed=ai=>{const rows=confirmationCandles(ai.confirmTf||'30M');return{...ai,confirmTf:ai.confirmTf||'30M',triggerConfirmed:true,triggerEvidence:ai.triggerEvidence||{completedCandle:true,candleTime:rows.at(-1).time,timeframe:ai.confirmTf||'30M'},_trustedConfirmationCandles:rows};};
const candles=(direction='BUY')=>Array.from({length:36},(_,i)=>{
 const wave=[0,0.6,1.2,0.6,0,-0.6][i%6];
 const center=(direction==='BUY'?i*0.35:-i*0.35)+wave;
 return {time:Date.now()-(35-i)*4*60*60*1000,open:center-0.1,low:center-0.2,high:center+0.2,close:center+0.1,complete:true,_stale:false};
});

const retracement=(direction='BUY')=>{
 const closes=direction==='BUY'?[101,102,103,102.5,102,103,102.5,102,101.5,101,100.5,100]:[109,108,107,108,109,108,108.5,109,109.5,110,110.5,111];
 return closes.map((close,i)=>{const open=direction==='BUY'?(i<6?close-0.4:close+0.4):(i<6?close+0.4:close-0.4);return {time:Date.now()-(11-i)*60*60*1000,open,high:direction==='SELL'&&i<6?close+3:Math.max(close,open)+0.2,low:direction==='BUY'&&i<6?close-3:Math.min(close,open)-0.2,close,complete:true,_stale:false};});
};


test('Gemini qualifies BUY using exact Engine-owned reaction zone and own levels',()=>{
 const z=active('ZONE-1','REACTION',98,102);
 const ai=confirmed({symbol:'XAUUSD',side:'BUY',entry:100,sl:98,tp1:104,tp2:108,selectedEngineZoneId:'ZONE-1',selectedEngineZoneCategory:'REACTION',activeZone:z,setupCategory:'REACTION_ZONE'});
 const result=qualifyGeminiPublication({ai,engineZones:{REACTION:[z]}});
 assert.equal(result.pass,true); assert.equal(result.levels.entry,100);
});
test('Gemini SELL levels are validated independently of Engine direction or score',()=>{
 const z=active('ZONE-2','ORDER_BLOCK',98,102);
 const ai=confirmed({symbol:'XAUUSD',side:'SELL',entry:100,sl:102,tp1:96,activeZone:z,selectedEngineZoneId:'ZONE-2',selectedEngineZoneCategory:'ORDER_BLOCK',setupCategory:'OB_MITIGATION'});
 const result=qualifyGeminiPublication({ai,engineZones:{ORDER_BLOCK:[z]}});
 assert.equal(result.pass,true); assert.equal(result.levels.side,'SELL');
});
test('Engine candidate is not required and cannot replace Gemini levels',()=>{
 const z=active('ZONE-3','FVG',98,102);
 const ai=confirmed({symbol:'XAUUSD',side:'BUY',entry:101,sl:99,tp1:105,selectedEngineZoneId:'ZONE-3',selectedEngineZoneCategory:'FVG',activeZone:z,setupCategory:'FVG_RETRACEMENT'});
 const result=qualifyGeminiPublication({ai,engineZones:{FVG:[z]},engineSignal:{side:'SELL',status:'WAITING',score20:0,entry:1,sl:2,tp1:0}});
 assert.equal(result.pass,true); assert.equal(result.levels.entry,101);
});
test('missing Engine zone reference blocks location setup confirmation',()=>{
 assert.equal(qualifyGeminiPublication({ai:confirmed({side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'REACTION_ZONE'})}).pass,false);
});
test('invalid geometry and below-minimum RR are rejected',()=>{
 assert.equal(qualifyGeminiPublication({ai:confirmed({side:'BUY',entry:100,sl:101,tp1:104,setupCategory:'REACTION_ZONE'})}).pass,false);
 assert.equal(qualifyGeminiPublication({ai:confirmed({side:'BUY',entry:100,sl:98,tp1:103,setupCategory:'REACTION_ZONE'})}).pass,false);
});
test('bullish continuation requires real fresh bullish 4H candle structure',()=>{
 const confirmRows=confirmationCandles(); const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',confirmTf:'30M',triggerConfirmed:true,triggerEvidence:{completedCandle:true,candleTime:confirmRows.at(-1).time},_trustedConfirmationCandles:confirmRows,_trustedHtfCandles:candles('BUY'),_trustedHtfTimeframe:'4H',_trustedEntryCandles:retracement('BUY'),_trustedEntryTimeframe:'1H'};
 const result=qualifyGeminiPublication({ai}); assert.equal(result.pass,true); assert.equal(result.selectedZoneId,null);
});
test('bearish continuation requires real fresh bearish 4H candle structure',()=>{
 const confirmRows=confirmationCandles(); const ai={side:'SELL',entry:100,sl:102,tp1:96,setupCategory:'TREND_PULLBACK_CONTINUATION',confirmTf:'30M',triggerConfirmed:true,triggerEvidence:{candleClosed:true,candleTime:confirmRows.at(-1).time},_trustedConfirmationCandles:confirmRows,_trustedHtfCandles:candles('SELL'),_trustedHtfTimeframe:'4H',_trustedEntryCandles:retracement('SELL'),_trustedEntryTimeframe:'1H'};
 assert.equal(qualifyGeminiPublication({ai}).pass,true);
});
test('continuation rejects missing lower-timeframe corrective retracement',()=>{
 const confirmRows=confirmationCandles(); const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',confirmTf:'30M',triggerConfirmed:true,triggerEvidence:{completedCandle:true,candleTime:confirmRows.at(-1).time},_trustedConfirmationCandles:confirmRows,_trustedHtfCandles:candles('BUY'),_trustedHtfTimeframe:'4H'};
 assert.equal(qualifyGeminiPublication({ai}).reason,'VERIFIED_HTF_TREND_AND_CORRECTIVE_RETRACEMENT_REQUIRED');
});
test('continuation rejects a lower-timeframe retracement that breaks the prior swing low',()=>{
 const broken=retracement('BUY'); broken[11].close=95; broken[11].low=94;
 const confirmRows=confirmationCandles(); const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',confirmTf:'30M',triggerConfirmed:true,triggerEvidence:{completedCandle:true,candleTime:confirmRows.at(-1).time},_trustedConfirmationCandles:confirmRows,_trustedHtfCandles:candles('BUY'),_trustedHtfTimeframe:'4H',_trustedEntryCandles:broken,_trustedEntryTimeframe:'1H'};
 assert.equal(qualifyGeminiPublication({ai}).reason,'VERIFIED_HTF_TREND_AND_CORRECTIVE_RETRACEMENT_REQUIRED');
});
test('HTF Boolean assertions without candle evidence cannot qualify continuation',()=>{
 const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',triggerConfirmed:true,completedCandleConfirmation:true,htfBias:'BULLISH',htfVerified:true};
 assert.equal(qualifyGeminiPublication({ai}).reason,'VERIFIED_COMPLETED_CONFIRMATION_CANDLE_REQUIRED');
});
test('stale, incomplete or missing HTF candles reject continuation',()=>{
 const base={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',triggerConfirmed:true,triggerEvidence:{completedCandle:true}};
 assert.equal(qualifyGeminiPublication({ai:{...base,_trustedHtfCandles:[]}}).pass,false);
 const stale=candles('BUY'); stale[23]._stale=true;
 assert.equal(qualifyGeminiPublication({ai:{...base,_trustedHtfCandles:stale}}).pass,false);
});
test('a Gemini completed-candle Boolean without a matching trusted candle is rejected',()=>{
 const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'LIQUIDITY_SWEEP_REVERSAL',triggerConfirmed:true,triggerEvidence:{completedCandle:true,candleTime:1700000000,sweepReversal:true},_trustedConfirmationCandles:[]};
 assert.equal(qualifyGeminiPublication({ai}).reason,'VERIFIED_COMPLETED_CONFIRMATION_CANDLE_REQUIRED');
});
test('continuation is vetoed by contradictory reversal evidence',()=>{
 const confirmRows=confirmationCandles(); const ai={side:'BUY',entry:100,sl:98,tp1:104,setupCategory:'TREND_PULLBACK_CONTINUATION',confirmTf:'30M',triggerConfirmed:true,triggerEvidence:{completedCandle:true,candleTime:confirmRows.at(-1).time},_trustedConfirmationCandles:confirmRows,_trustedHtfCandles:candles('BUY'),_trustedHtfTimeframe:'4H',_trustedEntryCandles:retracement('BUY'),_trustedEntryTimeframe:'1H',reversalEvidence:{confirmed:true}};
 assert.equal(qualifyGeminiPublication({ai}).reason,'HTF_CONTINUATION_CONTRADICTED_BY_REVERSAL_EVIDENCE');
});
test('zone family cannot substitute another Engine category',()=>{
 const z=active('Z','ORDER_BLOCK');
 const ai=confirmed({symbol:'XAUUSD',side:'BUY',entry:100,sl:98,tp1:104,selectedEngineZoneId:'Z',selectedEngineZoneCategory:'ORDER_BLOCK',activeZone:z,setupCategory:'BREAKER_RETEST'});
 assert.equal(qualifyGeminiPublication({ai,engineZones:{ORDER_BLOCK:[z]}}).pass,false);
});
test('zone ownership must be explicit',()=>{
 const z={id:'Z',category:'REACTION',symbol:'XAUUSD',low:98,high:102,lifecycle:'ACTIVE'};
 const ai=confirmed({symbol:'XAUUSD',side:'BUY',entry:100,sl:98,tp1:104,selectedEngineZoneId:'Z',selectedEngineZoneCategory:'REACTION',activeZone:z,setupCategory:'REACTION_ZONE'});
 assert.equal(qualifyGeminiPublication({ai,engineZones:{REACTION:[z]}}).reason,'ENGINE_ZONE_NOT_FOUND_OR_WRONG_CATEGORY');
});
test('zone category and exact boundaries must match authoritative Engine record',()=>{
 const authoritative=active('Z','REACTION',98,102);
 const wrongCategory=confirmed({symbol:'XAUUSD',side:'BUY',entry:100,sl:98,tp1:104,selectedEngineZoneId:'Z',selectedEngineZoneCategory:'FVG',activeZone:{...authoritative,category:'FVG'},setupCategory:'REACTION_ZONE'});
 assert.equal(qualifyGeminiPublication({ai:wrongCategory,engineZones:{REACTION:[authoritative]}}).reason,'ENGINE_ZONE_CATEGORY_MISMATCH');
 const wrongBounds={...wrongCategory,selectedEngineZoneCategory:'REACTION',activeZone:{...authoritative,low:97}};
 assert.equal(qualifyGeminiPublication({ai:wrongBounds,engineZones:{REACTION:[authoritative]}}).reason,'ENGINE_ZONE_BOUNDARIES_MISMATCH');
});
test('invalidated and fully mitigated Engine zones are rejected',()=>{
 for (const z of [{...active('Z','BREAKER_BLOCK'),lifecycle:'INVALIDATED'},{...active('Z','BREAKER_BLOCK'),mitigationStatus:'FULLY_MITIGATED'}]) {
  const ai=confirmed({symbol:'XAUUSD',side:'BUY',entry:100,sl:98,tp1:104,selectedEngineZoneId:'Z',selectedEngineZoneCategory:'BREAKER_BLOCK',activeZone:z,setupCategory:'BREAKER_RETEST'});
  assert.equal(qualifyGeminiPublication({ai,engineZones:{BREAKER_BLOCK:[z]}}).reason,'ENGINE_ZONE_NOT_ACTIVE');
 }
});
