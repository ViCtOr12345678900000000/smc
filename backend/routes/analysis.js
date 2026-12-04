import { Router } from 'express';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
// FIX: tolerant import - engine/index.js export name varies, never crash Render
import * as EngineModule from '../engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;
import { calcATR } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini } from '../services/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
import { getTradesToday, getTradesForZone } from '../services/history.js';
import { decimalsFor, fmt, sendTelegram, formatSignalAlert } from '../services/telegram.js';
import { calcProbability, buildEntryZone, stillValidCheck } from '../services/alerts.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { buildStaticSR } from '../engine/srLevels.js';
// GEMINI BOSS - Gemini analyzes + supplies zones + sends setups. Engine = data feed only.
// server.js calls this via /api/analysis + /api/scanner. Engine never decides.

const router = Router();
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'];
const ALLOWED_ENTRY_TFS = ['30m', '1H', '4H'];
const SETUP_MAP = { '30m': '1H', '1H': '4H', '4H': '1D' };

function toSide(v){
  const s=String(v||'').toLowerCase();
  if(s.includes('buy')||s.includes('bull')||s.includes('long')) return 'BUY';
  if(s.includes('sell')||s.includes('bear')||s.includes('short')) return 'SELL';
  return null;
}
function stripFakeLevels(r){
  if(r.status!=='CONFIRMED'&&r.status!=='TESTING'){
    r.entry=null; r.sl=null; r.tp1=null; r.tp2=null; r.invalidation=null;
    r.srWarning=null; r.htfSRBlocked=false; r.htfSRBlockingZone=null; r.entryModel=null;
    if(r.srConfluence) r.srConfluence={...r.srConfluence,atSR:false};
  }
  return r;
}
function gradeFromScore20(s){
  const v=Number(s||0);
  if(v>=18) return 'A+'; if(v>=15) return 'A+'; if(v>=12) return 'A'; if(v>=8) return 'B'; return 'C';
}
function inZone(price,zone,atr){ const tol=Math.max(atr*0.5,0.0001); return price>=zone.low-tol&&price<=zone.high+tol; }

const sentSignals=new Set();
function telegramKey(symbol,entry){ return `${symbol}-${entry}`; }
function shouldSendAlert(settings,result){
  if(settings.alertsEnabled===false) return false;
  if(settings.alertTelegram===false) return false;
  if(result.status==='CONFIRMED') return settings.alertOnConfirmed!==false;
  if(result.status==='TESTING') return settings.alertOnTesting===true;
  if(result.status==='INVALIDATED') return settings.alertOnInvalidated===true;
  return false;
}
function maybeSendTelegram(settings,result,symbol){
  if(!shouldSendAlert(settings,result)) return;
  const grade=result.score?.grade||'';
  if(result.status==='CONFIRMED'&&grade!=='A'&&grade!=='A+') return;
  if(result.status==='CONFIRMED'&&result._isReconfirm){
    const chk=stillValidCheck(result,result.price);
    if(!chk.valid) return;
  }
  const key=telegramKey(symbol,`${result.status}-${result.alertType||''}-${result.activeZone?.id||result.entry||result.reason||''}`);
  if(sentSignals.has(key)) return;
  sentSignals.add(key); if(sentSignals.size>100) sentSignals.delete([...sentSignals][0]);
  sendTelegram(formatSignalAlert(result,symbol)).catch(e=>console.log('[Telegram] Failed:',e.message));
}
function broadcastAlert(result,symbol){
  if(!result.alertType||result.alertType==='NO ALERT') return;
  try{ if(typeof globalThis.__broadcastAlert==='function'){ globalThis.__broadcastAlert({type:'alert',symbol,validatedStatus:result.status,alertType:result.alertType,alertReason:result.alertReason,activeZone:result.activeZone,entryZone:result.entryZone,probability:result.probability,signalType:result.signalType,score20:result.score20,time:Date.now()}); } }catch{}
}
// Engine context only - for MTF summary passed to Gemini, never for final decision
function summarizeMTF(mtf){
  const out={};
  for(const [tf,candles] of Object.entries(mtf)){
    if(!candles?.length){ out[tf]={direction:'Unknown'}; continue; }
    try{
      if(typeof runSMCEngine !== 'function'){ out[tf]={direction:'Unknown'}; continue; }
      const r=runSMCEngine(candles,'MTF','Neutral',tf);
      out[tf]={direction:r.direction,trend:r.trend,structure:r.structure?.type,score:r.score?.total};
    }catch{ out[tf]={direction:'Unknown'}; }
  }
  return out;
}

router.get('/:symbol', async (req,res)=>{
  const symbol=normalizeSymbol(req.params.symbol);
  let entryTf=req.query.tf||'1H';
  if(!ALLOWED_ENTRY_TFS.includes(entryTf)) entryTf='30m';
  const setupTf=SETUP_MAP[entryTf]||'4H';
  const cacheKey=`${symbol}:${entryTf}:setup-${setupTf}:v5-gemini-boss`;
  const cached=getCached(cacheKey); if(cached) return res.json({...cached,cached:true});
  try{
    const settings=await getSettings();
    const dec=decimalsFor(symbol);
    const brokerPrice=req.query.brokerPrice?Number(req.query.brokerPrice):null;
    const [setupCandles,candles,h1Candles,h4Candles,dailyCandles,weeklyCandles]=await Promise.all([
      getCandles(symbol,setupTf), getCandles(symbol,entryTf), getCandles(symbol,'1h'), getCandles(symbol,'4h'), getCandles(symbol,'1D'), getCandles(symbol,'1W'),
    ]);
    const mtf={'30m':entryTf==='30m'?candles:await getCandles(symbol,'30m').catch(()=>[]),'1H':h1Candles,'4H':h4Candles,'1h':h1Candles,'4h':h4Candles};
    const prevDay=dailyCandles.length>=2?dailyCandles[dailyCandles.length-2]:null;
    const prevWeek=weeklyCandles.length>=2?weeklyCandles[weeklyCandles.length-2]:null;
    const prev={pdh:prevDay?.high??null,pdl:prevDay?.low??null,pwh:prevWeek?.high??null,pwl:prevWeek?.low??null,prevDayTime:prevDay?.time??null,prevWeekTime:prevWeek?.time??null,prevDay,prevWeek};
    const livePrice=candles[candles.length-1]?.close ?? 0;
    const atr=calcATR(candles,14);
    let ema={emaAligned:false}; try{ ema=getEMAAlignment(candles); }catch{}
    const session=getSession();
    let staticSR=null; try{ staticSR=buildStaticSR({weekly:weeklyCandles,daily:dailyCandles,h1:h1Candles,currentPrice:livePrice}); }catch{}
    let priceAction=null; try{ priceAction=analyzePriceAction(h1Candles,{symbol}); }catch{}

    // ===== ENGINE DATA FEED ONLY - context for Gemini, never decision =====
    let setupResult=null, htfResult=null, engineContext=null;
    try{
      if(typeof runSMCEngine === 'function'){
        setupResult=runSMCEngine(setupCandles,symbol,'Neutral',setupTf);
        htfResult=runSMCEngine(mtf['4H'],symbol,'Neutral','4H');
        engineContext=runSMCEngine(candles,symbol,htfResult?.direction||'Neutral',entryTf);
      }
    }catch(e){ console.log('Engine context fallback:',e.message); }
    const htfZone=setupResult?.orderBlocks?.[0]||null;
    const htfDirection=setupResult?.direction||htfResult?.direction||'Neutral';
    const htfBias=htfResult?.direction||'Neutral';

    // Reaction / Regime / Breakout = context for Gemini, not decision
    let reactionZone=null, regime=null, breakout=null;
    try{
      reactionZone=runReactionZoneEngine({price:livePrice,zones:[...(engineContext?.orderBlocks||[]),...(staticSR?.daily||[]),...(staticSR?.weekly||[])],atr});
      regime=runRegimeEngine({candles1H:h1Candles,candles4H:h4Candles,candles1D:dailyCandles});
      breakout=runBreakoutEngine({candles:h1Candles,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[])]});
    }catch{}

    let srPrevious=[];
    try{
      if(prev.pdh) srPrevious.push({price:prev.pdh,type:prev.pdh>livePrice?'RESISTANCE':'SUPPORT',touches:1,strength:'Medium',tf:'PDH',source:'PDH'});
      if(prev.pdl) srPrevious.push({price:prev.pdl,type:prev.pdl>livePrice?'RESISTANCE':'SUPPORT',touches:1,strength:'Medium',tf:'PDL',source:'PDL'});
      if(prev.pwh) srPrevious.push({price:prev.pwh,type:prev.pwh>livePrice?'RESISTANCE':'SUPPORT',touches:1,strength:'Strong',tf:'PWH',source:'PWH'});
      if(prev.pwl) srPrevious.push({price:prev.pwl,type:prev.pwl>livePrice?'RESISTANCE':'SUPPORT',touches:1,strength:'Strong',tf:'PWL',source:'PWL'});
    }catch{}

    const dataFeed={
      symbol, tf:entryTf, entryTf, setupTf, setupLabel:`From ${setupTf} Entry on ${entryTf}`,
      price:livePrice, livePrice, atr,
      candles, setupCandles,
      ema, session, sessionAligned:session.sessionAligned,
      previousLevels:prev, staticSR,
      srDaily:staticSR?.daily||[], srWeekly:staticSR?.weekly||[], srPrevious,
      priceAction, reactionZone, regime, breakout,
      // Engine context - Gemini reads this, but supplies final zones itself
      engineContext:{ direction:engineContext?.direction||null, trend:engineContext?.trend||null, structure:engineContext?.structure||null, liquidity:engineContext?.liquidity||null, orderBlocks:engineContext?.orderBlocks||[], htfZone, htfDirection, htfBias, htfScore:setupResult?.score||null },
      direction:null, score:null, orderBlocks:[], structure:null, liquidity:null,
    };

    if(!settings.geminiEnabled){
      const out={...dataFeed,status:'TESTING',validatedStatus:'TESTING',mtf:{},aiExplanation:'Gemini OFF - Gemini runs the show, no setup without Gemini.',source:'gemini-off-waiting',reactionZones:[],activeZone:null,signalType:null,alertType:'NO ALERT',alertReason:'',geminiMTF:null,geminiSMC:null,geminiSR:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,score20:0,score:{total:0,grade:'C'}};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    // ===== GEMINI DECIDES - supplies zones, entry/SL/TP, score, status =====
    const ai=await interpretWithGemini(dataFeed,{settings,candles:{'30m':mtf['30m'],'1H':h1Candles,'4H':h4Candles,'1D':dailyCandles,'1W':weeklyCandles},livePrice,geminiKeyPurpose:'signals'});

    if(!ai || ai.source==='gemini-failed-hold' || ai.geminiError){
      const out={...dataFeed,status:'TESTING',validatedStatus:'TESTING',aiExplanation:`Gemini down: ${ai?.geminiError||'failed'}. Waiting for Gemini - engine does not send setups.`,source:'gemini-down-waiting',reactionZones:[],activeZone:null,signalType:null,alertType:'NO ALERT',alertReason:'',entry:null,sl:null,tp1:null,tp2:null,rr:null,score20:0,score:{total:0,grade:'C'},geminiError:ai?.geminiError||'failed',mtf:summarizeMTF(mtf)};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    const finalStatus=ai.validatedStatus||'TESTING';
    const side=toSide(ai.side||ai.direction);
    let geminiEntryFar=false, geminiEntryDistPct=null;
    if(ai.entry!=null && livePrice){
      const d=Math.abs(Number(ai.entry)-livePrice)/livePrice; geminiEntryDistPct=+(d*100).toFixed(2);
      const maxPct=['BTCUSD','ETHUSD'].includes(symbol)?0.05:0.02;
      if(d>maxPct) geminiEntryFar=true;
    }
    const warnings=[...(ai.missingConditions||[])];
    if(finalStatus==='CONFIRMED'){
      try{
        const tradesToday=await getTradesToday(symbol);
        if(tradesToday.length>=(settings.maxTradesPerDay||2)) warnings.push(`Max ${settings.maxTradesPerDay||2} trades today reached - Gemini CONFIRMED kept, warning only`);
      }catch{}
    }

    // HTF SR block check - warning only, Gemini still runs show
    let htfSRBlocked=false, htfSRBlockingZone=null, srWarning=null;
    try{
      const srZonesHTF=[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h1||[])];
      if(ai.entry&&ai.tp1&&side){
        for(const z of srZonesHTF){
          if(side==='BUY'&&z.type==='RESISTANCE'&&z.price>ai.entry&&z.price<ai.tp1){ htfSRBlockingZone=z; break; }
          if(side==='SELL'&&z.type==='SUPPORT'&&z.price<ai.entry&&z.price>ai.tp1){ htfSRBlockingZone=z; break; }
        }
        htfSRBlocked=!!htfSRBlockingZone;
        if(htfSRBlockingZone) srWarning=`HTF ${htfSRBlockingZone.tf} ${htfSRBlockingZone.type} ${fmt(symbol,htfSRBlockingZone.price)} (${htfSRBlockingZone.touches}x) blocks TP1 - DO NOT TAKE`;
      }
    }catch{}

    const finalResult={
      ...dataFeed, status:finalStatus, validatedStatus:finalStatus, side, direction:side,
      entry:ai.entry??null, sl:ai.sl??null, tp1:ai.tp1??null, tp2:ai.tp2??null, rr:ai.rr??null,
      invalidation:ai.sl??ai.invalidation??null,
      score20:ai.score20??0, score:{total:ai.score20??0, grade:ai.grade||gradeFromScore20(ai.score20), label:ai.finalDecision||''}, grade:ai.grade||gradeFromScore20(ai.score20),
      scoreBreakdown:ai.scoreBreakdown||null, reasoningFor:ai.reasoningFor||null, reasoningAgainst:ai.reasoningAgainst||null, missingConditions:warnings,
      reactionZones:ai.reactionZones||[], activeZone:ai.activeZone||null, signalType:ai.signalType||null,
      alertType:ai.alertType||'NO ALERT', alertReason:ai.alertReason||'',
      geminiMTF:ai.geminiMTF||null, geminiSMC:ai.geminiSMC||null, geminiSR:ai.geminiSR||null,
      brokerPrice:brokerPrice||null, staticSR, priceAction, reactionZone, regime, breakout,
      aiExplanation:ai.aiExplanation||'', finalDecision:ai.finalDecision||null, entryModel:ai.entryModel||null,
      geminiEntryFar, geminiEntryDistPct, zoneSource:'GEMINI',
      htfBias, setupDirection:htfDirection, setupZone:htfZone, htfZone, setupScore:setupResult?.score||null,
      htfAligned: htfBias==='Neutral'?true:(side? (htfDirection==='Bullish'&&side==='BUY')||(htfDirection==='Bearish'&&side==='SELL') : true),
      htfSRBlocked, htfSRBlockingZone, srWarning,
      probability:calcProbability({livePrice, brokerPrice:brokerPrice||null, side, entry:ai.entry, sl:ai.sl, tp1:ai.tp1}),
      priceGap:brokerPrice?Math.abs(brokerPrice-livePrice):null,
      distanceFromEntryPct:ai.entry?(Math.abs(livePrice-ai.entry)/livePrice*100):null,
      confirmedAt:finalStatus==='CONFIRMED'?new Date().toISOString():null,
      lifecycle:finalStatus==='CONFIRMED'?'PREVIOUSLY_CONFIRMED':'LIVE',
      source:ai.source||'gemini-decider', geminiError:ai.geminiError||null, geminiModel:ai._usedModel||null,
      mtf:summarizeMTF(mtf),
    };
    finalResult.entryZone=buildEntryZone({...finalResult,entryZone:ai.entryZone||null});
    stripFakeLevels(finalResult);
    if(finalResult.status==='CONFIRMED') await addTrade({...finalResult,id:`${symbol}-${finalResult.entry}-${Date.now()}`,rulesSnapshot:settings.rulesFrozen?settings.frozenRules:{minRR:settings.minRR,minScore:settings.minScore},mode:settings.mode});
    maybeSendTelegram(settings,finalResult,symbol);
    broadcastAlert(finalResult,symbol);

    const out={...finalResult, ...ai, side, direction:side, source:finalResult.source, status:finalResult.status, validatedStatus:finalResult.status, entry:finalResult.entry, sl:finalResult.sl, tp1:finalResult.tp1, tp2:finalResult.tp2, rr:finalResult.rr, reactionZones:finalResult.reactionZones, activeZone:finalResult.activeZone, entryZone:finalResult.entryZone, probability:finalResult.probability, priceGap:finalResult.priceGap, distanceFromEntryPct:finalResult.distanceFromEntryPct, brokerPrice:finalResult.brokerPrice, signalType:finalResult.signalType, alertType:finalResult.alertType, alertReason:finalResult.alertReason, score20:finalResult.score20, scoreBreakdown:finalResult.scoreBreakdown, lifecycle:finalResult.lifecycle, priceAction, staticSR, tf:entryTf, entryTf, setupTf, setupLabel:dataFeed.setupLabel, selectedTF:entryTf, geminiEntryFar, geminiEntryDistPct, htfSRBlocked, htfSRBlockingZone, srWarning };
    if(out.status!=='CONFIRMED'&&out.status!=='TESTING'){ out.entry=null; out.sl=null; out.tp1=null; out.tp2=null; out.entryModel=null; }
    setCached(cacheKey,entryTf,out); res.json(out);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

router.get('/', async (req,res)=>{
  const settings=await getSettings(); const symbols=(settings.symbols||SYMBOLS).map(normalizeSymbol);
  const list=[];
  for (const s of symbols) {
    try{
      const [candles,h1,h4,d1,w1]=await Promise.all([getCandles(s,'1H',120),getCandles(s,'1H',120),getCandles(s,'4H',120),getCandles(s,'1D',80),getCandles(s,'1W',60)]);
      const livePrice=h1[h1.length-1]?.close ?? 0;
      let staticSR=null; try{ staticSR=buildStaticSR({weekly:w1,daily:d1,h1:h1,currentPrice:livePrice}); }catch{}
      let priceAction=null; try{ priceAction=analyzePriceAction(h1,{symbol:s}); }catch{}
      if(!settings.geminiEnabled){
        list.push({symbol:s,price:livePrice,status:'TESTING',validatedStatus:'TESTING',lifecycle:'LIVE',score20:0,score:{total:0,grade:'C'},grade:'C',direction:null,side:null,rr:null,source:'gemini-off-waiting',alertType:'NO ALERT',alertReason:'Gemini OFF - waiting',reactionZones:[],activeZone:null,staticSR,priceAction});
      } else {
        const dataFeed={symbol:s,price:livePrice,livePrice,tf:'1H',entryTf:'1H',setupTf:'4H',candles:h1,staticSR,priceAction,direction:null,score:null,orderBlocks:[]};
        const ai=await interpretWithGemini(dataFeed,{settings,candles:{'30m':[],'1H':h1,'4H':h4,'1D':d1,'1W':w1},livePrice,geminiKeyPurpose:'scanner'});
        if(!ai || ai.geminiError){
          list.push({symbol:s,price:livePrice,status:'TESTING',validatedStatus:'TESTING',lifecycle:'LIVE',score20:0,score:{total:0,grade:'C'},grade:'C',direction:null,side:null,rr:null,source:'gemini-down-waiting',alertType:'NO ALERT',alertReason:'Gemini down - waiting',reactionZones:[],activeZone:null,staticSR,priceAction,geminiError:ai?.geminiError});
        } else {
          const side=toSide(ai.side||ai.direction);
          list.push({
            symbol:s,price:livePrice,status:ai.validatedStatus,validatedStatus:ai.validatedStatus,
            lifecycle:ai.validatedStatus==='CONFIRMED'?'PREVIOUSLY_CONFIRMED':'LIVE',
            score20:ai.score20??0,scoreBreakdown:ai.scoreBreakdown||null,
            score:{total:ai.score20??0,grade:ai.grade||'C',label:ai.finalDecision||''},
            grade:ai.grade||'C',direction:side,side,
            rr:ai.rr??null,
            entryModel:ai.entryModel||null,entry:ai.entry??null,sl:ai.sl??null,tp1:ai.tp1??null,tp2:ai.tp2??null,
            entryZone:buildEntryZone({...ai,entryZone:ai.entryZone||null,activeZone:ai.activeZone||null}),
            probability:calcProbability({livePrice,side,entry:ai.entry,sl:ai.sl,tp1:ai.tp1}),
            reactionZones:ai.reactionZones||[],activeZone:ai.activeZone||null, zoneSource:'GEMINI',
            signalType:ai.signalType||null,alertType:ai.alertType||'NO ALERT',alertReason:ai.alertReason||'',
            finalDecision:ai.finalDecision||null,aiExplanation:ai.aiExplanation||'',source:ai.source||'gemini-decider',
            geminiMTF:ai.geminiMTF||null,geminiSMC:ai.geminiSMC||null,geminiSR:ai.geminiSR||null,mtf:ai.geminiMTF||null,
            staticSR,priceAction,
          });
        }
      }
    }catch(e){
      list.push({symbol:s,price:null,status:'TESTING',validatedStatus:'TESTING',lifecycle:'LIVE',score20:0,score:{total:0,grade:'C'},grade:'C',direction:null,side:null,rr:null,source:'gemini-failed-waiting',geminiError:e.message});
    }
    await new Promise(r=>setTimeout(r,8000));
  }
  list.sort((a,b)=>{ const rank={CONFIRMED:0,TESTING:1,WAITING:2,INVALIDATED:3,NO_TRADE:4}; if(rank[a.status]!==rank[b.status]) return rank[a.status]-rank[b.status]; if((b.score20??0)!==(a.score20??0)) return (b.score20??0)-(a.score20??0); return (b.rr||0)-(a.rr||0); });
  res.json(list.slice(0,20));
});
export default router;
