import { Router } from 'express';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import { runSMCEngine } from '../engine/index.js';
import { calcATR } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { decimalsFor, fmt, sendTelegram, formatSignalAlert } from '../services/telegram.js';
import { calcProbability, buildEntryZone, stillValidCheck } from '../services/alerts.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { buildStaticSR } from '../engine/srLevels.js';
// NO Gemini, NO Supabase, NO history.js - engine only + localStorage on frontend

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
function clampScore(score){
  if(!score||typeof score.total!=='number') return score;
  if(score.total<=16) return score;
  return {...score,total:16,grade:'A+',label:'High-quality setup'};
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
  const key=telegramKey(symbol,`${result.status}-${result.alertType||''}-${result.activeZone?.id||result.entry||result.reason||''}`);
  if(sentSignals.has(key)) return;
  sentSignals.add(key); if(sentSignals.size>100) sentSignals.delete([...sentSignals][0]);
  sendTelegram(formatSignalAlert(result,symbol)).catch(e=>console.log('[Telegram] Failed:',e.message));
}
function broadcastAlert(result,symbol){
  if(!result.alertType||result.alertType==='NO ALERT') return;
  try{ if(typeof globalThis.__broadcastAlert==='function'){ globalThis.__broadcastAlert({type:'alert',symbol,validatedStatus:result.status,alertType:result.alertType,alertReason:result.alertReason,activeZone:result.activeZone,entryZone:result.entryZone,probability:result.probability,signalType:result.signalType,score20:result.score20,time:Date.now()}); } }catch{}
}
function summarizeMTF(mtf){ const out={}; for(const [tf,candles] of Object.entries(mtf)){ if(!candles?.length){ out[tf]={direction:'Unknown'}; continue; } const r=runSMCEngine(candles,'MTF','Neutral',tf); out[tf]={direction:r.direction,trend:r.trend,structure:r.structure?.type,score:r.score?.total}; } return out; }

router.get('/:symbol', async (req,res)=>{
  const symbol=normalizeSymbol(req.params.symbol);
  let entryTf=req.query.tf||'1H';
  if(!ALLOWED_ENTRY_TFS.includes(entryTf)) entryTf='30m';
  const setupTf=SETUP_MAP[entryTf]||'4H';
  const cacheKey=`${symbol}:${entryTf}:setup-${setupTf}:v4-engine-only`;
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
    const setupResult=runSMCEngine(setupCandles,symbol,'Neutral',setupTf);
    const htfZone=setupResult.orderBlocks?.[0]||null;
    const htfDirection=setupResult.direction;
    const htfScore=setupResult.score;
    const htfResult=runSMCEngine(mtf['4H'],symbol,'Neutral','4H');
    const htfBias=htfResult.direction||'Neutral';
    const engineResult=runSMCEngine(candles,symbol,htfDirection||htfBias,entryTf);
    engineResult.tf=entryTf; engineResult.entryTf=entryTf; engineResult.setupTf=setupTf;
    engineResult.setupLabel=`From ${setupTf} Entry on ${entryTf}`;
    engineResult.htfBias=htfBias; engineResult.setupDirection=htfDirection; engineResult.setupZone=htfZone;
    engineResult.setupScore=htfScore; engineResult.htfAligned=htfBias==='Neutral'?true:(htfDirection===htfBias);
    engineResult.candles=candles; engineResult.setupCandles=setupCandles;
    if(htfZone&&htfDirection){
      const atrForZone=calcATR(candles,14);
      const inHtfZone=inZone(engineResult.price,htfZone,atrForZone);
      engineResult.inSetupZone=inHtfZone; engineResult.inHtfZone=inHtfZone;
      if(engineResult.direction!==htfDirection){ engineResult.reason=`${entryTf} ${engineResult.direction} conflicts with ${setupTf} ${htfDirection}`; engineResult.direction=htfDirection; }
      if(!inHtfZone){ engineResult.reason=`Waiting for price to reach ${setupTf} ${htfZone.type} ${fmt(symbol,htfZone.low)} - ${fmt(symbol,htfZone.high)}`; }
      else{
        const ltfZone=engineResult.orderBlocks?.[0]||null;
        if(ltfZone){
          const atr=calcATR(candles,14); const slBuffer=atr*0.35; const entry=ltfZone.midpoint;
          const sl=htfDirection==='Bullish'?htfZone.low-slBuffer:htfZone.high+slBuffer;
          const risk=Math.abs(entry-sl); const targetRR=settings.minRR||2.5;
          engineResult.entry=+entry.toFixed(dec); engineResult.sl=+sl.toFixed(dec); engineResult.invalidation=sl;
          engineResult.tp1=+(htfDirection==='Bullish'?entry+risk*targetRR:entry-risk*targetRR).toFixed(dec);
          engineResult.tp2=+(htfDirection==='Bullish'?entry+risk*(targetRR+1):entry-risk*(targetRR+1)).toFixed(dec);
          engineResult.rr=targetRR; engineResult.zoneSource=`${setupTf} ${htfZone.type} + ${entryTf} ${ltfZone.type}`;
          engineResult.htfZone=htfZone; engineResult.ltfZone=ltfZone; engineResult.setupZoneUsed=true;
        }
      }
      engineResult.gates={bos:!!(engineResult.structure?.type&&engineResult.structure.type!=='NONE'),atZone:inHtfZone,displacement:!!engineResult.displacement?.isDisplacement,sweepReversal:!!(engineResult.liquidity?.sweepReversal?.isReversal||engineResult.liquidity?.liquiditySwept),htfSRBlocked:!!engineResult.htfSRBlocked,entryModel:engineResult.entryModel||null};
    }
    if(engineResult.srZones) engineResult.srZones=engineResult.srZones.map(z=>({...z,tf:entryTf}));
    if(engineResult.score) engineResult.score=clampScore(engineResult.score);
    engineResult.selectedTF=entryTf;
    try{ const ema=getEMAAlignment(candles); engineResult.ema=ema; engineResult.emaAligned=ema.emaAligned; }catch{ engineResult.ema={emaAligned:false}; engineResult.emaAligned=false; }
    const session=getSession(); engineResult.session=session; engineResult.sessionAligned=session.sessionAligned;
    try{
      let pdhZones=[]; const cur=candles[candles.length-1]?.close??engineResult.price;
      if(prev.pdh) pdhZones.push({price:prev.pdh,type:prev.pdh>cur?'RESISTANCE':'SUPPORT',touches:1,strength:'Medium',tf:'PDH',source:'PDH'});
      if(prev.pdl) pdhZones.push({price:prev.pdl,type:prev.pdl>cur?'RESISTANCE':'SUPPORT',touches:1,strength:'Medium',tf:'PDL',source:'PDL'});
      if(prev.pwh) pdhZones.push({price:prev.pwh,type:prev.pwh>cur?'RESISTANCE':'SUPPORT',touches:1,strength:'Strong',tf:'PWH',source:'PWH'});
      if(prev.pwl) pdhZones.push({price:prev.pwl,type:prev.pwl>cur?'RESISTANCE':'SUPPORT',touches:1,strength:'Strong',tf:'PWL',source:'PWL'});
      engineResult.previousLevels=prev; engineResult.srPrevious=pdhZones;
    }catch{ engineResult.srPrevious=[]; }
    try{
      engineResult.priceAction=analyzePriceAction(h1Candles,{symbol});
      engineResult.reactionZone=runReactionZoneEngine({price:engineResult.price,zones:[...(engineResult.orderBlocks||[]),...(engineResult.srZonesHTF||[])],atr:calcATR(candles,14)});
      engineResult.regime=runRegimeEngine({candles1H:h1Candles,candles4H:h4Candles,candles1D:dailyCandles});
      engineResult.breakout=runBreakoutEngine({candles:h1Candles,srZonesHTF:engineResult.srZonesHTF});
    }catch(e){ engineResult.priceAction=null; engineResult.reactionZone=null; engineResult.regime=null; engineResult.breakout=null; }
    try{
      engineResult.staticSR=buildStaticSR({weekly:weeklyCandles,daily:dailyCandles,h1:h1Candles,currentPrice:engineResult.price});
      engineResult.srDaily=engineResult.staticSR.daily||[];
      engineResult.srWeekly=engineResult.staticSR.weekly||[];
      engineResult.srZonesHTF=[...(engineResult.staticSR.weekly||[]),...(engineResult.staticSR.daily||[]),...(engineResult.staticSR.h1||[])];
      if(engineResult.entry&&engineResult.tp1&&engineResult.direction){
        let blocking=null;
        for(const z of engineResult.srZonesHTF){
          if(engineResult.direction==='Bullish'&&z.type==='RESISTANCE'&&z.price>engineResult.entry&&z.price<engineResult.tp1){ blocking=z; break; }
          if(engineResult.direction==='Bearish'&&z.type==='SUPPORT'&&z.price<engineResult.entry&&z.price>engineResult.tp1){ blocking=z; break; }
        }
        engineResult.htfSRBlocked=!!blocking; engineResult.htfSRBlockingZone=blocking||null;
        if(blocking) engineResult.srWarning=`HTF ${blocking.tf} ${blocking.type} ${fmt(symbol,blocking.price)} (${blocking.touches}x) blocks TP1 - DO NOT TAKE`;
      }
    }catch{ engineResult.staticSR=null; engineResult.srDaily=[]; engineResult.srWeekly=[]; engineResult.srZonesHTF=[]; }

    // ===== ENGINE IS THE DECIDER - NO GEMINI =====
    const side=toSide(engineResult.direction);
    const score20=Math.round((engineResult.score?.total||0)/5);
    const finalResult={
      ...engineResult,
      status:engineResult.status, validatedStatus:engineResult.status,
      side, direction:side,
      score20, score:engineResult.score, grade:gradeFromScore20(score20),
      alertType:engineResult.status==='CONFIRMED'?(side==='BUY'?'BUY SIGNAL':'SELL SIGNAL'):'NO ALERT',
      alertReason:engineResult.reason||engineResult.explanation||'',
      aiExplanation:engineResult.explanation||engineResult.reason||'',
      entryZone:buildEntryZone({...engineResult,entryZone:engineResult.activeZone||null}),
      brokerPrice:brokerPrice||null,
      confirmedAt:engineResult.status==='CONFIRMED'?new Date().toISOString():null,
      lifecycle:engineResult.status==='CONFIRMED'?'PREVIOUSLY_CONFIRMED':'LIVE',
      source:'engine-only',
      mtf:summarizeMTF(mtf),
    };
    finalResult.probability=calcProbability({...finalResult,livePrice:finalResult.price,brokerPrice:finalResult.brokerPrice,htfAligned:finalResult.htfAligned,displacement:finalResult.displacement});
    finalResult.priceGap=brokerPrice?Math.abs(brokerPrice-finalResult.price):null;
    finalResult.distanceFromEntryPct=finalResult.entry?(Math.abs(finalResult.price-finalResult.entry)/finalResult.price*100):null;
    stripFakeLevels(finalResult);
    maybeSendTelegram(settings,finalResult,symbol);
    broadcastAlert(finalResult,symbol);
    setCached(cacheKey,entryTf,finalResult);
    res.json(finalResult);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

router.get('/', async (req,res)=>{
  const settings=await getSettings(); const symbols=(settings.symbols||SYMBOLS).map(normalizeSymbol);
  const list=[];
  for (const s of symbols) {
    try{
      const [candles,h1,h4,d1,w1]=await Promise.all([getCandles(s,'1H',120),getCandles(s,'1H',120),getCandles(s,'4H',120),getCandles(s,'1D',80),getCandles(s,'1W',60)]);
      const engine=runSMCEngine(candles,s,'Neutral','1H');
      engine.tf='1H'; engine.entryTf='1H'; engine.setupTf='4H'; engine.setupLabel='From 4H Entry on 1H';
      try{ engine.staticSR=buildStaticSR({weekly:w1,daily:d1,h1:h1,currentPrice:engine.price}); }catch{ engine.staticSR=null; }
      try{ engine.priceAction=analyzePriceAction(h1,{symbol:s}); }catch{ engine.priceAction=null; }
      const score20=Math.round((engine.score?.total||0)/5);
      const side=toSide(engine.direction);
      list.push({
        symbol:s,price:engine.price,status:engine.status,validatedStatus:engine.status,
        lifecycle:engine.status==='CONFIRMED'?'PREVIOUSLY_CONFIRMED':'LIVE',
        score20,scoreBreakdown:null,
        score:{total:engine.score?.total||0,grade:gradeFromScore20(score20),label:engine.score?.label||''},
        grade:gradeFromScore20(score20),direction:side,side,bias4H:engine.trend,
        rr:engine.status==='CONFIRMED'?engine.rr??null:null,
        setupType:engine.structure?.type,zoneType:engine.orderBlocks?.[0]?.type,
        entryModel:engine.entryModel||null,entry:engine.entry??null,sl:engine.sl??null,tp1:engine.tp1??null,tp2:engine.tp2??null,
        entryZone:buildEntryZone({...engine,entryZone:engine.activeZone||null}),
        probability:calcProbability({...engine,symbol:s,side,livePrice:engine.price}),
        hasSweep:engine.liquidity?.liquiditySwept,trend:engine.trend,structure:engine.structure,liquidity:engine.liquidity,
        reactionZones:[],activeZone:engine.activeZone||null,
        signalType:null,alertType:engine.status==='CONFIRMED'?(side==='BUY'?'BUY SIGNAL':'SELL SIGNAL'):'NO ALERT',alertReason:engine.reason||'',
        finalDecision:engine.explanation||engine.reason||'',aiExplanation:engine.explanation||engine.reason||'',source:'engine-only',
        staticSR:engine.staticSR||null,priceAction:engine.priceAction||null,
      });
    }catch(e){
      list.push({symbol:s,price:null,status:'TESTING',validatedStatus:'TESTING',lifecycle:'LIVE',score20:0,score:{total:0,grade:'C'},grade:'C',direction:null,side:null,rr:null,source:'engine-failed-hold'});
    }
    // Engine is local - no 8s Gemini delay needed
    await new Promise(r=>setTimeout(r,200));
  }
  list.sort((a,b)=>{ const rank={CONFIRMED:0,TESTING:1,WAITING:2,INVALIDATED:3,NO_TRADE:4}; if(rank[a.status]!==rank[b.status]) return rank[a.status]-rank[b.status]; if((b.score20??0)!==(a.score20??0)) return (b.score20??0)-(a.score20??0); return (b.rr||0)-(a.rr||0); });
  res.json(list.slice(0,20));
});
export default router;
