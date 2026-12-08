import { Router } from 'express';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import * as EngineModule from '../engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;
import { calcATR } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini } from '../services/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
import { getTradesToday, getTradesForZone } from '../services/history.js';
import { decimalsFor, fmt } from '../services/telegram.js';
import { calcProbability, buildEntryZone } from '../services/alerts.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { buildMarketLocations } from '../engine/marketLocations.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { buildStaticSR } from '../engine/srLevels.js';
// V5: Gemini evaluates location reactions; SMC patterns are secondary confluence. Only Gemini CONFIRMED sends.
// TELEGRAM: server.js handleStatusChange is the SOLE sender. This file NEVER calls sendTelegram
// directly — it only returns data + broadcasts the full result to the bell.

const router = Router();
// INTEGRATED FIX: was missing USDJPY. Frontend Quick Pick + FALLBACK_SYMBOLS already had it, backend scanner didn't.
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD','USDJPY'];
const ALLOWED_ENTRY_TFS = ['30m', '1H', '4H'];
const SETUP_MAP = { '30m': '1H', '1H': '4H', '4H': '1D' };

// INTEGRATED FIX: PRIOR_CONFIRMED store — in-memory, per symbol:tf. Survives across polls until invalidated/expired.
// This is what gemini.js draws on the chart image. Without this, prior was always null in gemini.js.
const PRIOR_CONFIRMED = new Map();
const priorKey = (symbol, tf) => `${symbol}:${tf}`;
function setPriorConfirmed(symbol, tf, result) {
  if (!symbol || !tf || !result?.entry) return;
  PRIOR_CONFIRMED.set(priorKey(symbol, tf), {
    symbol, side: result.side || result.direction, direction: result.direction,
    entry: result.entry, sl: result.sl, tp1: result.tp1, tp2: result.tp2,
    rr: result.rr, score20: result.score20, entryModel: result.entryModel,
    activeZone: result.activeZone, invalidation: result.invalidation,
    validatedStatus: 'CONFIRMED', status: 'CONFIRMED', confirmedAt: result.confirmedAt || new Date().toISOString(),
  });
}
function clearPriorConfirmed(symbol, tf) {
  if (!symbol || !tf) return;
  PRIOR_CONFIRMED.delete(priorKey(symbol, tf));
}

function toSide(v){
  const s=String(v||'').toLowerCase();
  if(s.includes('buy')||s.includes('bull')||s.includes('long')) return 'BUY';
  if(s.includes('sell')||s.includes('bear')||s.includes('short')) return 'SELL';
  return null;
}
function getOrderTypeFor(side, entry, livePrice) {
  if (!side || entry == null || !livePrice) return 'MARKET';
  const distPct = Math.abs(Number(entry) - livePrice) / livePrice * 100;
  if (distPct <= 0.05) return 'MARKET';
  if (side === 'BUY') return Number(entry) < livePrice ? 'BUY LIMIT' : 'BUY STOP';
  if (side === 'SELL') return Number(entry) > livePrice ? 'SELL LIMIT' : 'SELL STOP';
  return 'MARKET';
}
function entryFarCheck(side, entry, livePrice, symbol) {
  if (entry == null || !livePrice) return { far: false, distPct: null, orderType: 'MARKET', maxPct: null };
  const distPct = +(Math.abs(Number(entry) - livePrice) / livePrice * 100).toFixed(2);
  const orderType = getOrderTypeFor(side, entry, livePrice);
  const isCrypto = ['BTCUSD','ETHUSD'].includes(symbol);
  let maxPct;
  if (orderType === 'MARKET') maxPct = 0.05;
  else if (orderType.includes('LIMIT')) maxPct = isCrypto ? 1.5 : 0.8;
  else if (orderType.includes('STOP')) maxPct = isCrypto ? 3 : 1.5;
  else maxPct = isCrypto ? 5 : 2;
  const hardMax = isCrypto ? 5 : 2;
  const far = distPct > maxPct || distPct > hardMax;
  return { far, distPct, orderType, maxPct };
}
function isHalfSignal(r){
  if (!r) return true;
  if (r.isGeminiPending || r.geminiError) return true;
  const st = String(r.validatedStatus || r.status || '').toUpperCase();
  if (st !== 'CONFIRMED') return false;
  return r.entry == null || r.sl == null || r.tp1 == null || !Number.isFinite(Number(r.entry)) || !Number.isFinite(Number(r.sl)) || !Number.isFinite(Number(r.tp1));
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
  if(v>=18) return 'A+'; if(v>=15) return 'A'; if(v>=12) return 'B'; return 'C';
}
function inZone(price,zone,atr){ const tol=Math.max(atr*0.5,0.0001); return price>=zone.low-tol&&price<=zone.high+tol; }
function broadcastAlert(result,symbol){
  if(!result.alertType||result.alertType==='NO ALERT') return;
  try{
    if(typeof globalThis.__broadcastAlert==='function'){
      globalThis.__broadcastAlert({
        ...result,
        type:'alert',
        symbol,
        prevStatus: result.prevStatus || '—',
        newStatus: result.validatedStatus || result.status,
        validatedStatus: result.validatedStatus || result.status,
        status: result.validatedStatus || result.status,
        time: Date.now(),
      });
    }
  }catch{}
}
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
  const cacheKey=`${symbol}:${entryTf}:setup-${setupTf}:v6-hybrid-gemini-trader`;
  const cached=getCached(cacheKey); if(cached) return res.json({...cached,cached:true});
  try{
    const settings=await getSettings();
    const dec=decimalsFor(symbol);
    const brokerPrice=req.query.brokerPrice?Number(req.query.brokerPrice):null;
    const [setupCandles,candles,h1Candles,h4Candles,dailyCandles,weeklyCandles,m15Candles]=await Promise.all([
      getCandles(symbol,setupTf), getCandles(symbol,entryTf), getCandles(symbol,'1h'), getCandles(symbol,'4h'), getCandles(symbol,'1D'), getCandles(symbol,'1W'), getCandles(symbol,'15m'),
    ]);
    const confirmationTf = entryTf === '4H' ? '1H' : entryTf === '1H' ? '30m' : '15m';
    const m30Candles = entryTf === '1H' ? await getCandles(symbol,'30m') : [];
    const confirmationCandles = confirmationTf === '1H' ? h1Candles : confirmationTf === '30m' ? m30Candles : m15Candles;
    const mtf={'15m':m15Candles,'30m':entryTf==='1H'?m30Candles:await getCandles(symbol,'30m').catch(()=>[]),'1H':h1Candles,'4H':h4Candles,'1h':h1Candles,'4h':h4Candles};
    const prevDay=dailyCandles.length>=2?dailyCandles[dailyCandles.length-2]:null;
    const prevWeek=weeklyCandles.length>=2?weeklyCandles[weeklyCandles.length-2]:null;
    const prev={pdh:prevDay?.high??null,pdl:prevDay?.low??null,pwh:prevWeek?.high??null,pwl:prevWeek?.low??null,prevDayTime:prevDay?.time??null,prevWeekTime:prevWeek?.time??null,prevDay,prevWeek};
    const livePrice=candles[candles.length-1]?.close ?? 0;
    const atr=calcATR(candles,14);
    let ema={emaAligned:false}; try{ ema=getEMAAlignment(candles); }catch{}
    const session=getSession();
    let staticSR=null; try{ staticSR=buildStaticSR({weekly:weeklyCandles,daily:dailyCandles,h1:h1Candles,currentPrice:livePrice}); }catch{}
    const isForex = !['BTCUSD','ETHUSD'].includes(symbol);
    let priceAction=null; try{ priceAction=analyzePriceAction(confirmationCandles,{isForex, timeframe:confirmationTf}); }catch{}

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

    let reactionZone=null, regime=null, breakout=null;
    try{
      reactionZone=runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr});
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

    const marketLocations=buildMarketLocations(candles,{price:livePrice,tf:entryTf,atr});
    const dataFeed={
      marketLocations,
      symbol, tf:entryTf, entryTf, confirmationTf, setupTf, setupLabel:`From ${setupTf} Entry on ${entryTf}`,
      price:livePrice, livePrice, atr,
      candles, setupCandles,
      ema, session, sessionAligned:session.sessionAligned,
      previousLevels:prev, staticSR,
      srDaily:staticSR?.daily||[], srWeekly:staticSR?.weekly||[], srPrevious,
      priceAction, confirmationTf, confirmationCandles, reactionZone, regime, breakout,
      fvg: priceAction?.fvg || null,
      orderBlockPA: priceAction?.orderBlock || null,
      paStructure: priceAction?.structure || null,
      paDisplacement: priceAction?.displacement || null,
      paSweepReversal: priceAction?.sweepReversal || null,
      // V5: pass the engine's numerical confluence assessment and observable evidence to Gemini,
      // but never pass its directional conclusion or proposed entry/SL/TP. Gemini remains the decision-maker.
      engineContext:{
        score:engineContext?.score||{total:0,grade:'C',breakdown:{}},
        score20:Number(engineContext?.score?.total??0), scoreBreakdown:engineContext?.score?.breakdown||engineContext?.scoreBreakdown||{},
        structure:engineContext?.structure||null, liquidity:engineContext?.liquidity||null, displacement:engineContext?.displacement||null,
        orderBlocks:engineContext?.orderBlocks||[], fvgs:engineContext?.fvgs||[], breakers:engineContext?.breakers||[],
        marketLocations:engineContext?.marketLocations||null,
      },
    };

    if(!settings.geminiEnabled){
      const engScore20 = Number(engineContext?.score?.total ?? 0);
      const out={...dataFeed,status:'TESTING',validatedStatus:'TESTING',mtf:{},aiExplanation:'Gemini OFF — market locations remain visible, but no trade is generated without a confirmed reaction assessment.',source:'gemini-off-waiting',reactionZones:marketLocations.reactionZones||[],activeZone:marketLocations.activeZone||null,signalType:null,alertType:'NO ALERT',alertReason:'',geminiMTF:null,geminiSMC:null,geminiSR:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,score20:0,score:{total:0,grade:'C'},engineProposal:null};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    // INTEGRATED FIX: was { settings, candles, livePrice, geminiKeyPurpose } — no priorConfirmed, so gemini.js always got null.
    const priorConfirmed = PRIOR_CONFIRMED.get(priorKey(symbol, entryTf)) || null;
    const geminiOpts = {
      settings,
      candles: { '15m': m15Candles, '30m': mtf['30m'], '1H': h1Candles, '4H': h4Candles, '1D': dailyCandles, '1W': weeklyCandles },
      livePrice,
      geminiKeyPurpose: 'signals',
      priorConfirmed,
    };
    const ai = await interpretWithGemini(dataFeed, geminiOpts);

    if(!ai || ai.geminiError){
      const engScore20 = ai?.engineProposal?.score20 ?? Number(engineContext?.score?.total ?? 0);
      const out={...dataFeed,status:'TESTING',validatedStatus:'TESTING',aiExplanation:`Gemini down: ${ai?.geminiError||'failed'}. No trade generated; waiting for an independent location-reaction assessment.`,source:'gemini-down-waiting',reactionZones:ai?.reactionZones||marketLocations.reactionZones||[],activeZone:ai?.activeZone||marketLocations.activeZone||null,signalType:null,alertType:'NO ALERT',alertReason:'',entry:null,sl:null,tp1:null,tp2:null,rr:null,score20:0,score:{total:0,grade:'C'},geminiError:ai?.geminiError||'failed',engineProposal:null,mtf:summarizeMTF(mtf)};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    let finalStatus=ai.validatedStatus||'TESTING';
    const side=toSide(ai.side||ai.direction);
    const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
    const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
    if(finalStatus==='CONFIRMED' && !hasLocationReaction){
      finalStatus='TESTING';
      ai.missingConditions=[...(ai.missingConditions||[]),'No confirmed rejection or accepted breakout-retest at a mapped reaction/support/resistance location'];
      ai.alertType='NO ALERT';
    }
    const farCheck = entryFarCheck(side, ai.entry, livePrice, symbol);
    let geminiEntryFar=farCheck.far, geminiEntryDistPct=farCheck.distPct;
    const orderType = farCheck.orderType;
    const warnings=[...(ai.missingConditions||[])];
    if(finalStatus==='CONFIRMED'){
      try{
        const tradesToday=await getTradesToday(symbol);
        if(tradesToday.length>=(settings.maxTradesPerDay||2)) warnings.push(`Max ${settings.maxTradesPerDay||2} trades today reached - Gemini CONFIRMED kept, warning only`);
      }catch{}
    }
    let htfSRBlocked=false, htfSRBlockingZone=null, srWarning=null;
    try{
      const srZonesHTF=[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h1||[])];
      if(ai.entry&&ai.tp1&&side){
        for(const z of srZonesHTF){
          const zLow = z.low ?? z.price, zHigh = z.high ?? z.price;
          const blocks = side==='BUY'
            ? z.type==='RESISTANCE' && zLow < ai.tp1 && zHigh > ai.entry
            : z.type==='SUPPORT' && zHigh > ai.tp1 && zLow < ai.entry;
          if(blocks){ htfSRBlockingZone=z; break; }
        }
        htfSRBlocked=!!htfSRBlockingZone;
        if(htfSRBlockingZone) srWarning=`HTF ${htfSRBlockingZone.tf} ${htfSRBlockingZone.type} ${fmt(symbol,htfSRBlockingZone.price)} (${htfSRBlockingZone.touches}x) blocks TP1 - DO NOT TAKE`;
      }
    }catch{}
    if (htfSRBlocked && finalStatus === 'CONFIRMED') {
      finalStatus = 'TESTING';
      warnings.push(srWarning || 'Opposing HTF support/resistance blocks TP1 — wait for a revised target or a clear break.');
    }

    if (finalStatus === 'CONFIRMED' && isHalfSignal({ validatedStatus: finalStatus, entry: ai.entry, sl: ai.sl, tp1: ai.tp1 })) {
      console.log(`[Analysis] Half-signal downgraded ${symbol} CONFIRMED -> TESTING (entry/sl/tp1 missing)`);
      finalStatus = 'TESTING';
    }

    const finalResult={
      ...dataFeed, status:finalStatus, validatedStatus:finalStatus, side, direction:side,
      entry:ai.entry??null, sl:ai.sl??null, tp1:ai.tp1??null, tp2:ai.tp2??null, rr:ai.rr??null,
      invalidation:ai.sl??ai.invalidation??null,
      score20:ai.score20??0, score:{total:ai.score20??0, grade:ai.grade||gradeFromScore20(ai.score20), label:ai.finalDecision||''}, grade:ai.grade||gradeFromScore20(ai.score20),
      scoreBreakdown:ai.scoreBreakdown||null, reasoningFor:ai.reasoningFor||null, reasoningAgainst:ai.reasoningAgainst||null, missingConditions:warnings,
      reactionZones:ai.reactionZones||[], activeZone:ai.activeZone||null, signalType:ai.signalType||null,
      alertType: finalStatus === 'TESTING' && (ai.alertType === 'NO ALERT' || !ai.alertType) ? 'NO ALERT' : (ai.alertType||'NO ALERT'), alertReason:ai.alertReason||'',
      geminiMTF:ai.geminiMTF||null, geminiSMC:ai.geminiSMC||null, geminiSR:ai.geminiSR||null,
      brokerPrice:brokerPrice||null, staticSR, priceAction, reactionZone, regime, breakout,
      aiExplanation:ai.aiExplanation||'', finalDecision:ai.finalDecision||null, entryModel:ai.entryModel||null,
      geminiEntryFar, geminiEntryDistPct, orderType, zoneSource:'GEMINI-TRADER',
      htfBias, setupDirection:htfDirection, setupZone:htfZone, htfZone, setupScore:setupResult?.score||null,
      htfAligned: htfBias==='Neutral'?true:(side? (htfDirection==='Bullish'&&side==='BUY')||(htfDirection==='Bearish'&&side==='SELL') : true),
      htfSRBlocked, htfSRBlockingZone, srWarning,
      probability:calcProbability({livePrice, brokerPrice:brokerPrice||null, side, entry:ai.entry, sl:ai.sl, tp1:ai.tp1}),
      priceGap:brokerPrice?Math.abs(brokerPrice-livePrice):null,
      distanceFromEntryPct:ai.entry?(Math.abs(livePrice-ai.entry)/livePrice*100):null,
      confirmedAt:finalStatus==='CONFIRMED'?new Date().toISOString():null,
      lifecycle:'LIVE',
      source:ai.source||'gemini-trader-hybrid', geminiError:ai.geminiError||null, geminiModel:ai._usedModel||null,
      engineProposal:{score20:Number(engineContext?.score?.total ?? 0),score:engineContext?.score||null,scoreBreakdown:engineContext?.score?.breakdown||{},orderBlocks:engineContext?.orderBlocks||[]},
      mtf:summarizeMTF(mtf),
    };
    finalResult.entryZone=buildEntryZone({...finalResult,entryZone:ai.entryZone||null});
    stripFakeLevels(finalResult);
    // INTEGRATED FIX: keep PRIOR_CONFIRMED in sync — CONFIRMED locks, INVALIDATED/EXPIRED clears.
    if(finalResult.status==='CONFIRMED') setPriorConfirmed(symbol, entryTf, finalResult);
    else if(finalResult.status==='INVALIDATED'||finalResult.status==='EXPIRED') clearPriorConfirmed(symbol, entryTf);
    if(finalResult.status==='CONFIRMED') await addTrade({...finalResult,id:`${symbol}-${finalResult.entry}-${Date.now()}`,rulesSnapshot:settings.rulesFrozen?settings.frozenRules:{minRR:settings.minRR,minScore:settings.minScore},mode:settings.mode});
    broadcastAlert(finalResult,symbol);

    const out={
      ...finalResult,
      geminiMTF: finalResult.geminiMTF, geminiSMC: finalResult.geminiSMC, geminiSR: finalResult.geminiSR,
      aiExplanation: finalResult.aiExplanation, finalDecision: finalResult.finalDecision,
      side, direction: side, source: finalResult.source, status: finalResult.status, validatedStatus: finalResult.status,
      entry: finalResult.entry, sl: finalResult.sl, tp1: finalResult.tp1, tp2: finalResult.tp2, rr: finalResult.rr,
      reactionZones: finalResult.reactionZones, activeZone: finalResult.activeZone, entryZone: finalResult.entryZone,
      probability: finalResult.probability, priceGap: finalResult.priceGap, distanceFromEntryPct: finalResult.distanceFromEntryPct,
      brokerPrice: finalResult.brokerPrice, signalType: finalResult.signalType, alertType: finalResult.alertType, alertReason: finalResult.alertReason,
      score20: finalResult.score20, scoreBreakdown: finalResult.scoreBreakdown, lifecycle: finalResult.lifecycle,
      priceAction, staticSR, tf: entryTf, entryTf, setupTf, setupLabel: dataFeed.setupLabel, selectedTF: entryTf,
      geminiEntryFar, geminiEntryDistPct, orderType, htfSRBlocked, htfSRBlockingZone, srWarning, engineProposal: finalResult.engineProposal,
    };
    if(out.status!=='CONFIRMED'&&out.status!=='TESTING'){ out.entry=null; out.sl=null; out.tp1=null; out.tp2=null; out.entryModel=null; }
    setCached(cacheKey,entryTf,out); res.json(out);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

router.get('/', async (req,res)=>{
  const settings=await getSettings(); const symbols=(settings.symbols||SYMBOLS).map(normalizeSymbol);
  const list=[];
  for (const s of symbols) {
    try{
      const [candles,h1,h4,d1,w1,m30]=await Promise.all([getCandles(s,'1H',120),getCandles(s,'1H',120),getCandles(s,'4H',120),getCandles(s,'1D',80),getCandles(s,'1W',60),getCandles(s,'30m',160)]);
      const livePrice=h1[h1.length-1]?.close ?? 0;
      const atr=calcATR(h1,14);
      let staticSR=null; try{ staticSR=buildStaticSR({weekly:w1,daily:d1,h1:h1,currentPrice:livePrice}); }catch{}
      const isForexList = !['BTCUSD','ETHUSD'].includes(s);
      let priceAction=null; try{ priceAction=analyzePriceAction(m30,{isForex: isForexList, timeframe:'30m'}); }catch{}
      let eng=null, engReaction=null, regime=null, breakout=null;
      try{
        if(typeof runSMCEngine==='function') eng=runSMCEngine(h1,s,'Neutral','1H');
        if(eng) engReaction=runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr});
        regime=runRegimeEngine({candles1H:h1,candles4H:h4,candles1D:d1});
        breakout=runBreakoutEngine({candles:h1,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h1||[])]});
      }catch{}
      const engScore20 = Number(eng?.score?.total ?? 0);
      const marketLocations=buildMarketLocations(h1,{price:livePrice,tf:'1H',atr});
      const engineConfluence={score:eng?.score||{total:0,grade:'C',breakdown:{}},score20:engScore20,scoreBreakdown:eng?.score?.breakdown||{},structure:eng?.structure||null,liquidity:eng?.liquidity||null,displacement:eng?.displacement||null,orderBlocks:eng?.orderBlocks||[],fvgs:eng?.fvgs||[],breakers:eng?.breakers||[]};
      const engineProposal={score20:engScore20,score:eng?.score||null,scoreBreakdown:eng?.score?.breakdown||{},orderBlocks:eng?.orderBlocks||[]};
      if(!settings.geminiEnabled){
        list.push({symbol:s,price:livePrice,status:'WAITING',validatedStatus:'WAITING',lifecycle:'LIVE',engineScore20:engScore20,engineScoreBreakdown:eng?.score?.breakdown||{},score20:0,score:{total:0,grade:'C'},grade:'C',direction:'Neutral',side:null,rr:null,source:'gemini-off-waiting',alertType:'NO ALERT',alertReason:'Gemini OFF — no trade without a confirmed location reaction',reactionZones:marketLocations.reactionZones,activeZone:marketLocations.activeZone,marketLocations,staticSR,priceAction,regime,breakout});
      } else {
        const dataFeed={
          symbol:s,price:livePrice,livePrice,tf:'1H',entryTf:'1H',setupTf:'4H',candles:h1,staticSR,priceAction,
          fvg: priceAction?.fvg || null,
          orderBlockPA: priceAction?.orderBlock || null,
          paStructure: priceAction?.structure || null,
          paDisplacement: priceAction?.displacement || null,
          paSweepReversal: priceAction?.sweepReversal || null,
          engineContext:engineConfluence,
          marketLocations, reactionZone:engReaction||null, regime, breakout,
        };
        // INTEGRATED FIX: scanner also passes priorConfirmed (key s:1H), so its chart image can draw PRIOR_CONFIRMED too.
        const priorConfirmedScanner = PRIOR_CONFIRMED.get(priorKey(s, '1H')) || null;
        const geminiOptsScanner = {
          settings,
          candles: { '15m': [], '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
          livePrice,
          geminiKeyPurpose: 'scanner',
          priorConfirmed: priorConfirmedScanner,
        };
        const ai = await interpretWithGemini(dataFeed, geminiOptsScanner);
        if(!ai || ai.geminiError){
          list.push({symbol:s,price:livePrice,status:'WAITING',validatedStatus:'WAITING',lifecycle:'LIVE',engineScore20:engScore20,engineScoreBreakdown:eng?.score?.breakdown||{},score20:0,score:{total:0,grade:'C'},grade:'C',direction:'Neutral',side:null,rr:null,source:'gemini-down-waiting',alertType:'NO ALERT',alertReason:'Gemini unavailable — no trade generated',reactionZones:ai?.reactionZones||marketLocations.reactionZones,activeZone:ai?.activeZone||marketLocations.activeZone,marketLocations,staticSR,priceAction,regime,breakout,geminiError:ai?.geminiError});
        } else {
          const side=toSide(ai.side||ai.direction);
          const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
          const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
          const aiStatus = (ai.validatedStatus === 'CONFIRMED' && (!hasLocationReaction || isHalfSignal({ validatedStatus: 'CONFIRMED', entry: ai.entry, sl: ai.sl, tp1: ai.tp1 }))) ? 'TESTING' : ai.validatedStatus;
          const farList = entryFarCheck(side, ai.entry, livePrice, s);
          // INTEGRATED FIX: scanner keeps PRIOR_CONFIRMED in sync too.
          if (aiStatus === 'CONFIRMED') setPriorConfirmed(s, '1H', { ...ai, side, direction: side, status: 'CONFIRMED', validatedStatus: 'CONFIRMED' });
          else if (aiStatus === 'INVALIDATED' || aiStatus === 'EXPIRED') clearPriorConfirmed(s, '1H');
          list.push({
            symbol:s,price:livePrice,status:aiStatus,validatedStatus:aiStatus,
            lifecycle:'LIVE',
            engineScore20:engScore20,engineScoreBreakdown:eng?.score?.breakdown||{},score20:ai.score20??0,scoreBreakdown:ai.scoreBreakdown||null,
            score:{total:ai.score20??0,grade:ai.grade||'C',label:ai.finalDecision||''},
            grade:ai.grade||'C',direction:side,side,
            rr:ai.rr??null,
            entryModel:ai.entryModel||null,entry:ai.entry??null,sl:ai.sl??null,tp1:ai.tp1??null,tp2:ai.tp2??null,
            entryZone:buildEntryZone({...ai,entryZone:ai.entryZone||null,activeZone:ai.activeZone||null}),
            probability:calcProbability({livePrice,side,entry:ai.entry,sl:ai.sl,tp1:ai.tp1}),
            reactionZones:ai.reactionZones||[],activeZone:ai.activeZone||null, zoneSource:'GEMINI-TRADER',
            signalType:ai.signalType||null,alertType:ai.alertType||'NO ALERT',alertReason:ai.alertReason||'',
            finalDecision:ai.finalDecision||null,aiExplanation:ai.aiExplanation||'',source:ai.source||'gemini-trader-hybrid',
            geminiMTF:ai.geminiMTF||null,geminiSMC:ai.geminiSMC||null,geminiSR:ai.geminiSR||null,mtf:ai.geminiMTF||null,
            staticSR,priceAction,engineProposal,
            orderType: farList.orderType, geminiEntryFar: farList.far, geminiEntryDistPct: farList.distPct,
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
