import { Router } from 'express';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import * as EngineModule from '../engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;
import { calcATR } from '../engine/zones.js';
import { hasAllowedIndependentTrigger, qualifyGeminiPublication } from '../engine/publicationQualification.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini, friendlyGeminiMessage } from '../services/gemini.js';
import { loadGeminiZones, loadGeminiZoneStatus } from '../services/geminiZones.js';
import { addTrade, getOpenGeminiSetup, getOpenManualSetups, resolveOpenGeminiSetups } from '../services/history.js';
import { reviewTrackedSetup, notifySuppressedSetup } from '../services/openTradeReview.js';
import { getSettings } from '../services/settings.js';
import { getTradesToday, getTradesForZone } from '../services/history.js';
import { decimalsFor, fmt } from '../services/telegram.js';
import { calcProbability, buildEntryZone } from '../services/alerts.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { buildStaticSR } from '../engine/srLevels.js';
import { detectInstitutional4HReactionZones } from '../engine/institutionalReactionZones.js';
import { sendTradeAlert } from '../services/telegram.js';
import { alertTestingSetups, alertableTesting } from '../services/testingAlerts.js';
import { persistGet, persistSet } from '../services/persist.js';
import { rememberTesting } from '../services/analysisTesting.js';
import { getLatestPrice } from '../services/priceWS.js';
import { recordSystemEvaluation } from '../services/evaluations.js';
import { publishQualifiedSignal, retryFailedDeliveries } from '../services/signalPublisher.js';
import { publishConfirmedGeminiSignal, confirmedSetupBlockReason } from './confirmedPublication.js';
import { newsBlackoutReason } from '../services/newsBlackout.js';
import { analyzeStructure } from '../engine/patterns.js';
import { weekendLockReason } from '../services/marketHours.js';
import { normalizeDirection, isDirectionAligned } from '../engine/direction.js';
import { canonicalGeminiScore } from '../engine/scoring.js';
import { saveStaticSR, saveZoneSnapshot, saveZoneRegistry, loadZoneRegistry, saveScanner, loadStaticSR, loadZoneSnapshot, loadScanner, claimSignalPublication, updateSignalPublication, loadRecoverablePublications, claimSignalDelivery, claimPublicationRecovery, stableOpportunityId } from '../services/persist.js';
// Gemini is the sole trade decision-maker and the only signal origin allowed to publish.
// The SMC Engine supplies structural context/zones and independent diagnostics only; its own signals never publish.

const router = Router();
// INTEGRATED FIX: was missing USDJPY. Frontend Quick Pick + FALLBACK_SYMBOLS already had it, backend scanner didn't.
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD','USDJPY'];
const ALLOWED_ENTRY_TFS = ['30m', '1H', '4H'];
const SETUP_MAP = { '30m': '1H', '1H': '4H', '4H': '1D' };

// INTEGRATED FIX: PRIOR_CONFIRMED store — in-memory, per symbol:tf. Survives across polls until invalidated/expired.
// This is what gemini.js draws on the chart image. Without this, prior was always null in gemini.js.
const PRIOR_CONFIRMED = new Map();
const priorKey = (symbol, tf) => `${symbol}:${tf}`;
const broadcastWebsiteAlert = value => {
  if (typeof globalThis.__broadcastAlert !== 'function') throw new Error('Website alert broadcaster is unavailable');
  return globalThis.__broadcastAlert(value);
};

// Persist the exact Static S/R snapshot used by the analysis response. This is
// deliberately independent of Gemini availability: Engine S/R must survive a
// Gemini outage and a Render restart. Persistence errors are logged but must
// never prevent chart analysis from being returned.
function hasSRLevels(sr) {
  return !!sr && ['weekly', 'daily', 'h4', 'h1'].some(k => Array.isArray(sr[k]) && sr[k].length > 0);
}

function mergeSRWithSaved(current, saved) {
  const next = { ...(current || {}) };
  for (const key of ['weekly', 'daily', 'h4', 'h1']) {
    if (!Array.isArray(next[key]) || next[key].length === 0) {
      const fallback = saved?.[key] ?? saved?.[key.toUpperCase()];
      if (Array.isArray(fallback) && fallback.length) next[key] = fallback;
    }
  }
  return hasSRLevels(next) ? next : null;
}

async function restoreAnalysisLocations(symbol, calculatedSR) {
  const complete = ['weekly', 'daily', 'h4', 'h1'].every(k => Array.isArray(calculatedSR?.[k]) && calculatedSR[k].length > 0);
  if (complete) return calculatedSR;
  try {
    const [zoneRecord, latestSR] = await Promise.all([
      loadZoneSnapshot(symbol),
      loadStaticSR(symbol, 'LATEST'),
    ]);
    const savedSR = zoneRecord?.snapshot?.staticSR || latestSR?.snapshot || null;
    const restored = mergeSRWithSaved(calculatedSR, savedSR);
    if (restored) console.info(`[S/R persistence] Restored saved ${String(symbol).toUpperCase()} S/R snapshot`);
    return restored;
  } catch (error) {
    console.error(`[S/R persistence] Restore failed ${String(symbol).toUpperCase()}: ${error.message}`);
    return hasSRLevels(calculatedSR) ? calculatedSR : null;
  }
}

async function persistAnalysisLocations(symbol, staticSR, source = 'analysis') {
  if (!symbol || !hasSRLevels(staticSR)) return false;
  try {
    const capturedAt = new Date().toISOString();
    await Promise.all([
      saveStaticSR(symbol, staticSR),
      saveZoneSnapshot(symbol, { staticSR, capturedAt, source }),
    ]);
    console.info(`[S/R persistence] Saved ${String(symbol).toUpperCase()} S/R snapshot (${source})`);
    return true;
  } catch (error) {
    console.error(`[S/R persistence] Failed ${String(symbol).toUpperCase()} (${source}): ${error.message}`);
    return false;
  }
}

// Independent engine paper-trade ledger/dedupe. Gemini is never consulted here.
const ENGINE_SENT = new Map(); // local fast-path; durable claim below is authoritative
// Keep the Engine publication threshold at the established 15/20 project setting.
const ENGINE_MIN_SCORE = Math.max(15, Math.min(20, Number(process.env.ENGINE_MIN_SCORE || 15)));
function engineCandidate(engine, symbol, tf, livePrice, brokerPrice, staticSR, htfBias, counterTrendEnabled = false) {
  const side = engine?.direction === 'Bullish' ? 'BUY' : engine?.direction === 'Bearish' ? 'SELL' : null;
  const entry = Number(engine?.entry), sl = Number(engine?.sl), tp1 = Number(engine?.tp1);
  const risk = Math.abs(entry - sl), reward = Math.abs(tp1 - entry);
  const rr = risk > 0 ? reward / risk : 0;
  const model = String(engine?.entryModel || '').toUpperCase();
  const locationReactionOK = engine?.reactionConfirmed === true && ['REACTION_CONFIRMED','BREAKOUT_RETEST_CONFIRMED'].includes(engine?.reactionEvent?.status) && !!engine?.activeZone;
  const independentTriggerOK = hasAllowedIndependentTrigger(engine);
  const setupEvidenceOK = locationReactionOK || independentTriggerOK;
  const regimeName = String(engine?.marketRegime?.regime || 'UNKNOWN').toUpperCase();
  const regimeOK = !['RANGING','CONSOLIDATING','UNKNOWN'].includes(regimeName);
  const reversalRegime = regimeName.startsWith('REVERSAL_');
  const continuation = engine?.continuationContext || {};
  const directionalContextOK = !continuation.directionGate && !continuation.higherTimeframeLocationGate && !continuation.pullbackLocationGate && (!continuation.counterTrend || (continuation.reversalEvidence && reversalRegime));
  const normalizedHTF = normalizeDirection(htfBias);
  const aligned = normalizedHTF === 'NEUTRAL' || isDirectionAligned(side, normalizedHTF);
  const counterTrendQualified = counterTrendEnabled === true && normalizedHTF !== 'UNKNOWN' && normalizedHTF !== 'NEUTRAL' && !aligned && Number(engine?.score?.total || 0) >= 17 && (!!engine?.displacement?.isDisplacement || !!engine?.liquidity?.sweepReversal?.isReversal);
  const valid = !!side && setupEvidenceOK && Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(tp1) && risk > 0 && reward > 0 && rr >= 2 && (aligned || counterTrendQualified) && regimeOK && directionalContextOK && Number(engine?.score?.total || 0) >= ENGINE_MIN_SCORE;
  if (!valid) return null;
  // Avoid stale/chasing entries: entry must be within 0.8% of live price for FX/metals, 1.5% crypto.
  const maxDist = ['BTCUSD','ETHUSD'].includes(symbol) ? 1.5 : 0.8;
  const distance = Math.abs(livePrice-entry)/livePrice*100;
  if (!livePrice || distance > maxDist) return null;
  const eventStamp = engine?.triggerEvidence?.candleTime ?? engine?.triggerEvidence?.timestamp ?? engine?.activeZone?.originTime ?? engine?.activeZone?.time ?? null;
  const opportunityEvent = eventStamp == null ? null : String(eventStamp);
  const opportunityId = stableOpportunityId({
    symbol, tf, side, setupCategory: engine?.setupCategory || engine?.entryModel,
    activeZone: engine?.activeZone, triggerEvidence: engine?.triggerEvidence,
    reactionEvent: engine?.reactionEvent,
  });
  const key = `${symbol}:${tf}:${side}:${opportunityId}`;
  return { id:`ENGINE-${key}`, opportunityId, opportunityEvent, source:'ENGINE_INDEPENDENT', signalOrigin:'ENGINE', symbol, tf, entryTf:tf, side, direction:side, bias:engine.direction, status:'CONFIRMED', validatedStatus:'CONFIRMED', entry, sl, tp1, tp2:engine.tp2 ?? null, rr:+rr.toFixed(2), score20:Number(engine.score.total), score:{total:Number(engine.score.total),grade:engine.grade,breakdown:engine.score.breakdown}, marketContextScore:engine.marketContextScore||null, grade:engine.grade, entryModel:engine.entryModel, setupCategory:engine.setupCategory||null, triggerEvidence:engine.triggerEvidence||null, triggerConfirmed:!!engine.triggerConfirmed, activeZone:engine.activeZone, reactionEvent:engine.reactionEvent, reactionZones:engine.reactionZones, marketLocations:engine.marketLocations, orderBlocks:engine.orderBlocks, liquidity:engine.liquidity, structure:engine.structure, displacement:engine.displacement, livePrice, brokerPrice:brokerPrice||null, distanceFromEntryPct:+distance.toFixed(3), probability:null, alertType:`ENGINE ${side} SIGNAL`, reason:`Independent SMC engine: ${engine.reason}`, aiExplanation:`Independent SMC engine: ${engine.reason}`, confirmedAt:new Date().toISOString(), lifecycle:'LIVE', engineMinScore:ENGINE_MIN_SCORE, counterTrendQualified, candidateModels:engine.candidateModels||[], rejectionDiagnostics:engine.rejectionDiagnostics||null, continuationContext:engine.continuationContext||{}, marketRegime:engine.marketRegime||null, staticSR };
}
// Tracks the open setup on an instrument and runs its review. Runs even when Gemini is unavailable,
// because the review falls back to code checks (4H direction and distance to the stop).
async function runOpenTradeChecks(symbol, livePrice, entryTf, htfBias, mtf) {
  try {
    const closed = await resolveOpenGeminiSetups(symbol, livePrice);
    if (closed.length) { clearPriorConfirmed(symbol, entryTf); console.log(`[SETUP TRACKER] ${symbol}: closed ${closed.map(c => `${c.id} ${c.outcome}`).join(', ')}`); }
    const open = await getOpenGeminiSetup(symbol);
    if (open) {
      reviewTrackedSetup(open, { livePrice, htfBias, htfCandles: mtf?.['4H'] || [], entryCandles: mtf?.[entryTf] || [] })
        .catch(e => console.error(`[OPEN TRADE REVIEW] ${symbol}: ${e.message}`));
    }
  } catch (e) {
    console.error(`[OPEN TRADE REVIEW] ${symbol}: open-trade checks failed (${e.message})`);
  }
}
async function publishGeminiSignal(signal) {
  if (!signal?.id) return false;
  // Structural and probability rule applies on every path, including the scanner.
  const blockReason = confirmedSetupBlockReason(signal);
  if (blockReason) {
    console.warn(`[GEMINI CONFIRM BLOCKED] ${String(signal.symbol || '').toUpperCase()} ${signal.side || ''}: ${blockReason}; not published as CONFIRMED`);
    return false;
  }
  const cfg = await getSettings().catch(() => ({}));
  const newsSymbol = String(signal.symbol || '').toUpperCase();
  const newsReason = await newsBlackoutReason(newsSymbol, cfg.blockNewsMinutes);
  if (newsReason) {
    console.warn(`[GEMINI NEWS BLOCK] ${newsSymbol}: ${newsReason}; not published`);
    return false;
  }
  const zoneId = signal.activeZone?.id || signal.zoneId || null;
  const zoneLimit = Number(cfg.maxTradesPerZone);
  if (zoneId && Number.isFinite(zoneLimit) && zoneLimit > 0) {
    let used = null;
    try { used = await getTradesForZone(newsSymbol, zoneId); }
    catch (e) { console.error(`[ZONE LIMIT] ${newsSymbol}: could not read zone trades (${e.message}); not published`); return false; }
    if (used.length >= zoneLimit) {
      console.log(`[ZONE LIMIT] ${newsSymbol}: zone ${zoneId} already has ${used.length} trade(s), limit ${zoneLimit}; not published`);
      return false;
    }
  }
  // Single chokepoint for every Gemini publication (analysis route, scanner, confirmed-publication gate).
  // One published setup per instrument: while one is OPEN, a new confirmation is tracked, not published.
  const sym = String(signal.symbol || '').toUpperCase();
  let open = null;
  try { open = await getOpenGeminiSetup(sym); }
  catch (e) {
    console.error(`[SETUP TRACKER] ${sym}: open-setup check failed (${e.message}); no new setup published`);
    return false;
  }
  if (open) {
    console.log(`[SETUP TRACKER] ${sym}: tracking open setup ${open.id}; new ${signal.side || ''} confirmation not published`);
    notifySuppressedSetup(open, { side: signal.side, entry: signal.entry, sl: signal.sl, tp1: signal.tp1 })
      .catch(e => console.error(`[SETUP TRACKER] ${sym}: suppressed-setup notice failed (${e.message})`));
    return false;
  }
  return publishQualifiedSignal(signal, {
    origin: 'GEMINI',
    claimPublication: claimSignalPublication,
    updatePublication: updateSignalPublication,
    claimDeliveryAttempt: claimSignalDelivery,
    recordTrade: (value, opts) => addTrade(value, opts),
    sendTelegram: sendTradeAlert,
    broadcast: broadcastWebsiteAlert,
  });
}


// Durable recovery worker retries only channels that did not complete before a restart.
let recoveryRunning = false;
const publicationRecoveryTimer = setInterval(async () => {
  if (recoveryRunning) return;
  recoveryRunning = true;
  try {
    const rows = await loadRecoverablePublications(100);
    if (rows.length) await retryFailedDeliveries(rows, {
      sendTelegram: sendTradeAlert,
      broadcast: broadcastWebsiteAlert,
      updatePublication: updateSignalPublication,
      claimDeliveryAttempt: claimSignalDelivery,
      claimPublicationRecovery,
      recordTrade: (value) => addTrade(value, { force: true }),
      logger: console,
    });
  } catch (error) { console.error(`[PUBLICATION RECOVERY] ${error.message}`); }
  finally { recoveryRunning = false; }
}, 30000);
publicationRecoveryTimer.unref?.();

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
/** Promote only an independently audited Gemini alternative that already
 * satisfies the same score, geometry, RR and live-entry-distance publication gates.
 * Engine signals are never consulted. */
function selectPublishableGeminiCandidate(ai, { minRR, minScore, livePrice, symbol } = {}) {
  const candidates = Array.isArray(ai?.setupCandidates) ? ai.setupCandidates : [];
  const eligible = candidates.filter((candidate) => {
    if (String(candidate?.state || '').toUpperCase() !== 'CONFIRMED') return false;
    if (candidate?.triggerConfirmed !== true || candidate?.executionValid !== true) return false;
    if (!String(candidate?.invalidation || '').trim()) return false;
    const gate = qualifyGeminiPublication({ ai: { ...candidate, side: candidate.side }, minRR, minScore });
    if (!gate.pass) return false;
    return !entryFarCheck(gate.side, gate.levels.entry, livePrice, symbol).far;
  });
  eligible.sort((a, b) => (Number(b.score20) - Number(a.score20)) || (Number(b.calculatedRR) - Number(a.calculatedRR)));
  const candidate = eligible[0];
  if (!candidate) return null;
  return {
    ...ai,
    side: candidate.side,
    direction: candidate.side,
    validatedStatus: 'CONFIRMED',
    status: 'CONFIRMED',
    setupCategory: candidate.model,
    entryModel: candidate.model,
    triggerConfirmed: true,
    executionValid: true,
    reactionConfirmed: true,
    entry: candidate.entry,
    sl: candidate.sl,
    tp1: candidate.tp1,
    tp2: candidate.tp2 ?? null,
    entryZone: candidate.entryZone ?? ai.entryZone ?? null,
    invalidation: candidate.invalidation,
    score20: candidate.score20,
    grade: candidate.grade,
    scoreBreakdown: candidate.scoreBreakdown,
    independentEvidence: candidate.evidence || [],
    smcEvidence: [],
    priceActionEvidence: [],
    missingConditions: [],
    promotedCandidateId: candidate.id,
    promotedCandidateModel: candidate.model,
  };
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
  const cacheKey=`${symbol}:${entryTf}:setup-${setupTf}:v8-engine-4h-institutional-zones`; // invalidate older cached responses missing Engine 4H reaction zones 
  const cached=getCached(cacheKey);
  if(cached) {
    // A cache hit is still a response serving these levels. Re-save the
    // snapshot so cached chart requests cannot bypass Supabase persistence.
    await persistAnalysisLocations(symbol, cached.staticSR, 'analysis-cache');
    return res.json({...cached,cached:true});
  }
  try{
    const settings=await getSettings();
    const marketLock = settings.weekendLock !== false ? weekendLockReason(symbol) : null;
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
    const candlePrice=Number(candles[candles.length-1]?.close);
    const wsPrice=getLatestPrice(symbol);
    const livePrice=Number.isFinite(wsPrice?.price) && Date.now()-wsPrice.time < 120000 ? wsPrice.price : (Number.isFinite(candlePrice) && candlePrice > 0 ? candlePrice : 0);
    const atr=calcATR(candles,14);
    let ema={emaAligned:false}; try{ ema=getEMAAlignment(candles); }catch{}
    const session=getSession();
    let staticSR=null; try{ staticSR=buildStaticSR({weekly:weeklyCandles,daily:dailyCandles,h4:h4Candles,h1:h1Candles,currentPrice:livePrice,symbol}); }catch(e){ console.warn(`[S/R calculation] ${symbol}: ${e.message}`); }
    // If fresh candles are unavailable/incomplete, recover the last valid S/R
    // snapshot instead of returning empty levels or overwriting good data.
    staticSR = await restoreAnalysisLocations(symbol, staticSR);
    // Persist valid fresh/merged levels before Gemini is called.
    await persistAnalysisLocations(symbol, staticSR, 'analysis-calculation');
    const isForex = !['BTCUSD','ETHUSD'].includes(symbol);
    let priceAction=null; try{ priceAction=analyzePriceAction(confirmationCandles,{isForex, timeframe:confirmationTf}); }catch{}

    let setupResult=null, htfResult=null, engineContext=null;
    let institutionalZones={ zones: [], atr: 0, diagnostics: { reason: 'NOT_CALCULATED' } };
    try { institutionalZones = detectInstitutional4HReactionZones(h4Candles, livePrice, { symbol }); }
    catch (e) { institutionalZones = { zones: [], atr: 0, diagnostics: { error: e.message, reason: 'DETECTOR_ERROR' } }; console.warn(`[Engine 4H reaction zones] ${symbol}: ${e.message}`); }
    try{
      if(typeof runSMCEngine === 'function'){
        setupResult=runSMCEngine(setupCandles,symbol,'Neutral',setupTf);
        htfResult=runSMCEngine(mtf['4H'],symbol,'Neutral','4H');
        const engineHtfBias = (htfResult?.direction && htfResult.direction !== 'Neutral') ? htfResult.direction : (htfResult?.marketRegime?.directionalBias || htfResult?.trend || 'Neutral');
        engineContext=runSMCEngine(candles,symbol,engineHtfBias,entryTf,{candles4H:h4Candles,candles1D:dailyCandles,previousLevels:prev,institutionalZones});
      }
    }catch(e){ console.log('Engine context fallback:',e.message); }
    const htfZone=setupResult?.orderBlocks?.[0]||null;
    const htfDirection=setupResult?.direction||htfResult?.direction||'Neutral';
    const htfRegimeLabel = String(htfResult?.marketRegime?.regime || '');
    const htfBias=(htfResult?.direction && htfResult.direction !== 'Neutral') ? htfResult.direction : (/^TRENDING_(BULLISH|BEARISH)$/.test(htfRegimeLabel) ? htfRegimeLabel : (htfResult?.marketRegime?.directionalBias || htfResult?.trend || 'Neutral'));
    // Independent engine decision: no Gemini response or confidence is used.
    const engineSignal = engineCandidate(engineContext, symbol, entryTf, livePrice, brokerPrice, staticSR, htfBias, settings.counterTrendEnabled === true);
    // Engine candidate is diagnostic/context only. Engine-originated trades are never published.

    let reactionZone=null, regime=null, breakout=null;
    try{
      reactionZone=runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr,symbol,tf:entryTf});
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
      marketContextScore: engineContext?.marketContextScore || null,
      symbol, tf:entryTf, entryTf, confirmationTf, setupTf, setupLabel:`From ${setupTf} Entry on ${entryTf}`,
      price:livePrice, livePrice, atr, candles, setupCandles, ema, session, sessionAligned:session.sessionAligned,
      previousLevels:prev, staticSR, srDaily:staticSR?.daily||[], srWeekly:staticSR?.weekly||[], srPrevious,
      // Engine-owned 4H institutional zones are computed from the actual H4 feed,
      // independently of entry timeframe and Gemini output. Diagnostics explain absent sides.
      institutionalZones, institutionalReactionZones: institutionalZones.zones || [],
      priceAction, confirmationTf, confirmationCandles,
      // These context modules are computed without the SMC engine's directional output.
      reactionZone:runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr,symbol,tf:entryTf}),
      regime, breakout, fvg:priceAction?.fvg||null, orderBlockPA:priceAction?.orderBlock||null,
      paStructure:priceAction?.structure||null, paDisplacement:priceAction?.displacement||null,
      paSweepReversal:priceAction?.sweepReversal||null,
    };
    const engineSystem = engineSignal || {
      system:'ENGINE', signalOrigin:'ENGINE', symbol, tf:entryTf, entryTf, status:'WAITING', validatedStatus:'WAITING',
      direction:engineContext?.direction||'Neutral', score20:Number(engineContext?.score?.total||0),
      score:engineContext?.score||{total:0}, scoreBreakdown:engineContext?.score?.breakdown||null, marketContextScore:engineContext?.marketContextScore||null, entry:null, sl:null, tp1:null, tp2:null, rr:null,
      reason:engineContext?.reason||'No engine candidate passed its existing validation rules.', candidateModels:engineContext?.candidateModels||[], rejectionDiagnostics:engineContext?.rejectionDiagnostics||null, alertType:'NO ALERT',
    };
    engineSystem.system='ENGINE'; engineSystem.signalOrigin='ENGINE'; engineSystem.marketContextScore = engineContext?.marketContextScore || engineSignal?.marketContextScore || null;
    await recordSystemEvaluation('ENGINE', { ...engineSystem, symbol, tf:entryTf, livePrice });

    // Persist the Engine-owned 4H map before any Gemini call/early return. This
    // keeps Engine zones available even when Gemini is disabled or unavailable.
    try {
      const engineReactionZones = [
        ...(engineContext?.marketLocations?.reactionZones || engineContext?.reactionZones || []),
        ...(institutionalZones?.zones || []),
      ];
      const engineRegistry = await saveZoneRegistry(symbol, { timeframe: '4H', candles: h4Candles, atr: calcATR(h4Candles, 14), categories: {
        SUPPORT_RESISTANCE: (staticSR?.h4 || []).map(z => ({ ...z, owner: 'ENGINE' })),
        REACTION: engineReactionZones.map(z => ({ ...z, owner: 'ENGINE' })),
        ORDER_BLOCK: (engineContext?.orderBlocks || []).map(z => ({ ...z, owner: 'ENGINE' })),
        FVG: (engineContext?.fvgs || []).map(z => ({ ...z, owner: 'ENGINE' })),
      }});
      dataFeed.zoneRegistry = engineRegistry;
      dataFeed.persistentZones = Object.values(engineRegistry).flat();
      dataFeed.institutionalZones = { ...institutionalZones, zones: (engineRegistry.REACTION || []).filter(z => String(z.source || '').includes('4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN') || String(z.id || '').startsWith('ENGINE-4H-')) };
      dataFeed.institutionalReactionZones = dataFeed.institutionalZones.zones;
    } catch (e) { console.warn(`[Engine zone registry] ${symbol}: ${e.message}`); }

    if(!settings.geminiEnabled){
      const geminiSystem={system:'GEMINI',signalOrigin:'GEMINI',symbol,tf:entryTf,status:'OFF',validatedStatus:'OFF',direction:'Neutral',score20:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:'Gemini is disabled in settings.',alertType:'NO ALERT'};
      const out={...dataFeed,geminiZones:await loadGeminiZones(symbol), geminiZoneStatus:await loadGeminiZoneStatus(symbol),systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem},systems:{engine:engineSystem,gemini:geminiSystem},status:'WAITING',validatedStatus:'WAITING',source:'v7-independent-dual',signalOrigin:null,engineSignal,geminiStatus:'OFF',aiExplanation:'The SMC engine and Gemini operate independently. Gemini is currently disabled; the SMC engine continues running.',score20:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,alertType:'NO ALERT'};
      await runOpenTradeChecks(symbol, livePrice, entryTf, htfBias, mtf);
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
      // Gemini consumes the Engine-owned structural map; it does not generate a competing map.
      engineZones: { ...(dataFeed.zoneRegistry || {}), SUPPORT_RESISTANCE: [...(dataFeed.zoneRegistry?.SUPPORT_RESISTANCE || []), ...(staticSR?.weekly || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1W'})), ...(staticSR?.daily || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1D'})), ...(staticSR?.h1 || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1H'}))] },
      engineZoneSource: 'ENGINE_ZONE_REGISTRY',
      strictRules: { requireHTFAlignment: settings.requireHTFAlignment !== false, requireSweep: settings.requireSweep === true, requireDisplacement: settings.requireDisplacement === true, requireFreshZone: settings.requireFreshZone !== false, blockNewsMinutes: settings.blockNewsMinutes ?? 30, requireConfirmationCandle: settings.requireConfirmationCandle !== false, usePatterns: settings.usePatterns !== false, patternBoost: settings.patternBoost !== false, blockPatternConflict: settings.blockPatternConflict === true }, confirmationTfOverrides: settings.confirmationTfOverrides || {}, structure: analyzeStructure(mtf?.[entryTf] || []),
      htfBias,
    };
    const geminiIndependentFeed = { symbol, tf:entryTf, entryTf, setupTf, setupLabel:dataFeed.setupLabel, price:livePrice, livePrice, system:'GEMINI', signalOrigin:'GEMINI' };
    const ai = marketLock ? { validatedStatus: 'WATCHING', status: 'WATCHING', score20: null, direction: 'Neutral', marketClosed: marketLock, geminiError: null } : await interpretWithGemini(geminiIndependentFeed, geminiOpts);
    Object.assign(ai, canonicalGeminiScore(ai)); // headline and breakdown come from the same shared rubric

    if(!ai || ai.geminiError || ai.validatedStatus==='UNAVAILABLE'){
      await runOpenTradeChecks(symbol, livePrice, entryTf, htfBias, mtf);
      const geminiSystem={system:'GEMINI',signalOrigin:'GEMINI',symbol,tf:entryTf,status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',direction:'Neutral',score20:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:ai?.geminiError||'Gemini request failed.',error:ai?.geminiError||'Gemini request failed.',alertType:'NO ALERT'};
      const out={...dataFeed,geminiZones:await loadGeminiZones(symbol), geminiZoneStatus:await loadGeminiZoneStatus(symbol),systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem},systems:{engine:engineSystem,gemini:geminiSystem},status:'WAITING',validatedStatus:'WAITING',aiExplanation:'Gemini is unavailable. The independent SMC engine remains active.',source:'v7-independent-dual',geminiError:ai?.geminiError||'failed',engineSignal,score20:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,alertType:'NO ALERT',mtf:summarizeMTF(mtf)};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    // If Gemini's primary idea is not confirmed, promote its strongest alternative
    // only when that alternative independently passed the candidate audit and all
    // publication geometry / RR / distance checks.
    if (String(ai.validatedStatus || '').toUpperCase() !== 'CONFIRMED') {
      const promoted = selectPublishableGeminiCandidate(ai, { minRR: settings.minRR, minScore: settings.minScore, livePrice, symbol });
      if (promoted) Object.assign(ai, promoted);
    }
    let finalStatus=ai.validatedStatus||'TESTING';
    const side=toSide(ai.side||ai.direction);
    const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
    const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
    const setupCategory=String(ai.setupCategory||ai.entryModel||'').toUpperCase();
    const categoryTriggerOK = ai.promotedCandidateId ? ai.triggerConfirmed === true : setupCategory.includes('OB') ? !!(ai.triggerConfirmed && (ai.orderBlocks||ai.geminiSMC?.orderBlocks||[]).length) :
      setupCategory.includes('FVG') ? !!(ai.triggerConfirmed && (ai.fvgs||ai.geminiSMC?.fvgs||[]).length) :
      setupCategory.includes('SWEEP') ? !!(ai.triggerConfirmed && (ai.liquidity?.sweepReversal?.isReversal || ai.sweepReversal?.confirmed)) : hasLocationReaction;
    if(finalStatus==='CONFIRMED' && !categoryTriggerOK){
      finalStatus='TESTING';
      ai.missingConditions=[...(ai.missingConditions||[]),`No confirmed trigger for setup category ${setupCategory||'UNSPECIFIED'}`];
      ai.alertType='NO ALERT';
    }
    // Gemini's own decision and prices are validated here; the Engine's separate
    // candidate, score, direction and levels cannot approve or veto publication.
    const geminiGate = qualifyGeminiPublication({ ai: { ...ai, side }, minRR: settings.minRR, minScore: settings.minScore });
    const deterministicLevels = geminiGate.levels;
    const geminiDistanceCheck = entryFarCheck(side, deterministicLevels?.entry, livePrice, symbol);
    const geminiDeterministicGate = geminiGate.pass && !!deterministicLevels && !geminiDistanceCheck.far;
    if (finalStatus === 'CONFIRMED' && !geminiDeterministicGate) {
      finalStatus = 'TESTING';
      ai.missingConditions = [...(ai.missingConditions || []), !geminiGate.pass
        ? geminiGate.reason || 'Gemini trade failed independent publication validation.'
        : 'Gemini entry is too far from the live market price.'];
      ai.alertType = 'NO ALERT';
    }
    const farCheck = geminiDistanceCheck;
    let geminiEntryFar=farCheck.far, geminiEntryDistPct=farCheck.distPct;
    const orderType = farCheck.orderType;
    const warnings=[...(ai.missingConditions||[])];
    if(finalStatus==='CONFIRMED'){
      try{
        const tradesToday=await getTradesToday(symbol);
        if(tradesToday.length>=(settings.maxTradesPerDay||2)) warnings.push(`Max ${settings.maxTradesPerDay||2} trades today reached - Gemini signal kept, warning only`);
      }catch{}
    }
    let htfSRBlocked=false, htfSRBlockingZone=null, srWarning=null;
    try{
      const srZonesHTF=Array.isArray(ai.geminiSR)?ai.geminiSR:[];
      if(deterministicLevels?.entry && deterministicLevels?.tp1 && side){
        for(const z of srZonesHTF){
          const zLow = z.low ?? z.price, zHigh = z.high ?? z.price;
          const blocks = side==='BUY'
            ? z.type==='RESISTANCE' && zLow < deterministicLevels.tp1 && zHigh > deterministicLevels.entry
            : z.type==='SUPPORT' && zHigh > deterministicLevels.tp1 && zLow < deterministicLevels.entry;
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

    if (finalStatus === 'CONFIRMED' && isHalfSignal({ validatedStatus: finalStatus, entry: deterministicLevels?.entry, sl: deterministicLevels?.sl, tp1: deterministicLevels?.tp1 })) {
      console.log(`[Analysis] Half-signal downgraded ${symbol} CONFIRMED -> TESTING (entry/sl/tp1 missing)`);
      finalStatus = 'TESTING';
    }

    const finalResult={
      ...dataFeed, marketContextScore: engineContext?.marketContextScore || null, opportunityId:null, signalOrigin:'GEMINI', system:'GEMINI', status:finalStatus, validatedStatus:finalStatus, side, direction:side,
      entry:deterministicLevels?.entry??null, sl:deterministicLevels?.sl??null, tp1:deterministicLevels?.tp1??null, tp2:deterministicLevels?.tp2??null, rr:deterministicLevels?.rr??null,
      invalidation:deterministicLevels?.sl??null,
      score20:Number(ai.score20??0), engineScore20:Number(engineSignal?.score20??0), geminiScore20:ai.score20??null, geminiScoreBreakdown:ai.scoreBreakdown||null, score:{total:Number(ai.score20??0), grade:ai.grade||gradeFromScore20(ai.score20), label:ai.finalDecision||''}, grade:ai.grade||gradeFromScore20(ai.score20),
      scoreBreakdown:ai.scoreBreakdown||null, reasoningFor:ai.reasoningFor||null, reasoningAgainst:ai.reasoningAgainst||null, sideSummary:ai.sideSummary||null, missingConditions:warnings,
      reactionZones:[], activeZone:ai.activeZone||null, signalType:ai.signalType||null,
      alertType: finalStatus === 'TESTING' && (ai.alertType === 'NO ALERT' || !ai.alertType) ? 'NO ALERT' : (ai.alertType||'NO ALERT'), alertReason:ai.alertReason||'',
      geminiMTF:ai.geminiMTF||null, geminiSMC:ai.geminiSMC||null, geminiSR:ai.geminiSR||null,
      brokerPrice:brokerPrice||null, staticSR, priceAction, reactionZone, regime, breakout,
      aiExplanation:ai.aiExplanation||'', finalDecision:ai.finalDecision||null, entryModel:ai.entryModel||null,
      geminiEntryFar, geminiEntryDistPct, orderType, zoneSource:'GEMINI_SAVED_ZONES', geminiZones:ai.geminiZones||[], professionalTake:ai.professionalTake||null,
      htfSRBlocked, htfSRBlockingZone, srWarning,
      probability: ai.probability ?? calcProbability({score20:ai.score20, livePrice, brokerPrice:brokerPrice||null, side, entry:deterministicLevels?.entry, sl:deterministicLevels?.sl, tp1:deterministicLevels?.tp1}),
      priceGap:brokerPrice?Math.abs(brokerPrice-livePrice):null,
      distanceFromEntryPct:deterministicLevels?.entry?(Math.abs(livePrice-deterministicLevels.entry)/livePrice*100):null,
      confirmedAt:finalStatus==='CONFIRMED'?new Date().toISOString():null,
      lifecycle:'LIVE',
      source:ai.source||'gemini-independent-v7', geminiError:ai.geminiError||null, geminiModel:ai._usedModel||null,
      mtf:summarizeMTF(mtf),
    };
    finalResult.setupCategory=ai.setupCategory||ai.entryModel||null;
    finalResult.promotedCandidateId=ai.promotedCandidateId||null;
    finalResult.promotedCandidateModel=ai.promotedCandidateModel||null;
    finalResult.triggerConfirmed=!!ai.triggerConfirmed;
    finalResult.orderBlocks=ai.orderBlocks||[];
    finalResult.fvgs=ai.fvgs||[];
    finalResult.geminiZones=ai.geminiZones||await loadGeminiZones(symbol);
    finalResult.professionalTake=ai.professionalTake||null;
    try {
      const registry = await saveZoneRegistry(symbol, { timeframe: entryTf, candles, atr, categories: {
        SUPPORT_RESISTANCE: [...(staticSR?.weekly||[]), ...(staticSR?.daily||[]), ...(staticSR?.h4||[]), ...(staticSR?.h1||[])].map(z => ({ ...z, owner: 'ENGINE' })),
        REACTION: [...(engineContext?.marketLocations?.reactionZones||[]).map(z => ({ ...z, owner: 'ENGINE' })), ...(institutionalZones?.zones||[]).map(z => ({ ...z, owner: 'ENGINE' }))],
        ORDER_BLOCK: (engineContext?.orderBlocks||[]).map(z => ({ ...z, owner: 'ENGINE' })),
        FVG: (engineContext?.fvgs||[]).map(z => ({ ...z, owner: 'ENGINE' })),
      }});
      finalResult.zoneRegistry=registry;
      finalResult.persistentZones=Object.values(registry).flat();
    } catch (e) { console.warn(`[Zone registry] ${symbol}: ${e.message}`); }
    finalResult.entryZone=buildEntryZone({...finalResult,entryZone:ai.entryZone||null});
    stripFakeLevels(finalResult);
    await recordSystemEvaluation('GEMINI', { ...finalResult, symbol, tf:entryTf, livePrice });
    // INTEGRATED FIX: keep PRIOR_CONFIRMED in sync — CONFIRMED locks, INVALIDATED/EXPIRED clears.
    const {staticSR:_staticSR,priceAction:_priceAction,reactionZone:_reactionZone,regime:_regime,breakout:_breakout,srDaily:_srDaily,srWeekly:_srWeekly,srPrevious:_srPrevious,fvg:_fvg,orderBlockPA:_orderBlockPA,paStructure:_paStructure,paDisplacement:_paDisplacement,paSweepReversal:_paSweepReversal,...geminiOnly}=finalResult;
    // Track the open setup on this instrument before deciding whether a new one may be published.
    let trackedOpen = null;
    try {
      const closed = marketLock ? [] : await resolveOpenGeminiSetups(symbol, livePrice);
      // Manual trades get the same stop and target checks, and a code-only review (no Gemini tokens).
      if (!marketLock) {
        for (const m of await getOpenManualSetups(symbol)) {
          reviewTrackedSetup(m, { livePrice, htfBias, htfCandles: mtf?.['4H'] || [], entryCandles: mtf?.[entryTf] || [] }, { review: async () => null })
            .catch(e => console.error(`[OPEN TRADE REVIEW] manual ${symbol}: ${e.message}`));
        }
      }
      if (closed.length) { clearPriorConfirmed(symbol, entryTf); console.log(`[SETUP TRACKER] ${symbol}: closed ${closed.map(c => `${c.id} ${c.outcome}`).join(', ')}`); }
      trackedOpen = await getOpenGeminiSetup(symbol);
    } catch (e) {
      // Fail closed: if the open-setup check cannot be read, do not publish a second setup on this instrument.
      console.error(`[SETUP TRACKER] ${symbol}: open-setup check failed (${e.message}); no new setup published this run`);
      trackedOpen = { id: 'UNREADABLE' };
    }
    if(finalResult.status==='CONFIRMED') setPriorConfirmed(symbol, entryTf, finalResult);
    else if(finalResult.status==='INVALIDATED'||finalResult.status==='EXPIRED') clearPriorConfirmed(symbol, entryTf);
    // Re-judge the open trade on this instrument (throttled). Runs in the background so the response is not delayed.
    if (trackedOpen && trackedOpen.id !== 'UNREADABLE' && !marketLock) {
      reviewTrackedSetup(trackedOpen, { livePrice, htfBias, htfCandles: mtf?.['4H'] || [], entryCandles: mtf?.[entryTf] || [] })
        .catch(e => console.error(`[OPEN TRADE REVIEW] ${symbol}: ${e.message}`));
    }
    if(finalResult.status==='CONFIRMED' && trackedOpen) {
      console.log(`[SETUP TRACKER] ${symbol}: tracking open setup ${trackedOpen.id}; new ${side} confirmation not published`);
      notifySuppressedSetup(trackedOpen, { side, entry: finalResult.entry, sl: finalResult.sl, tp1: finalResult.tp1 })
        .catch(e => console.error(`[SETUP TRACKER] ${symbol}: suppressed-setup notice failed (${e.message})`));
    }
    if(finalResult.status==='CONFIRMED' && !trackedOpen) {
      await publishConfirmedGeminiSignal({...geminiOnly,id:`GEMINI-${symbol}-${entryTf}-${side}-${Number(finalResult.entry).toFixed(6)}-${Number(finalResult.sl).toFixed(6)}-${String(ai.activeZone?.id || ai.setupCategory || ai.entryModel || 'SETUP').replace(/[^a-zA-Z0-9_-]/g, '_')}`,signalOrigin:'GEMINI',livePrice,rulesSnapshot:settings.rulesFrozen?settings.frozenRules:{minRR:settings.minRR,minScore:settings.minScore},mode:settings.mode}, publishGeminiSignal);
    }
    // Confirmed trade alerts are emitted only by publishGeminiSignal
    // through the shared durable publisher. No secondary direct website broadcast.

    const geminiSystem={...geminiOnly,system:'GEMINI',signalOrigin:'GEMINI',score20:ai.score20??null,score:{total:ai.score20??null,grade:ai.grade||null,breakdown:ai.scoreBreakdown||null},scoreBreakdown:ai.scoreBreakdown||null};
    const out={
      ...finalResult, engineSignal, systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem}, systems:{engine:engineSystem,gemini:geminiSystem},
      geminiZones: finalResult.geminiZones, professionalTake: finalResult.professionalTake,
      geminiMTF: finalResult.geminiMTF, geminiSMC: finalResult.geminiSMC, geminiSR: finalResult.geminiSR,
      aiExplanation: finalResult.aiExplanation, finalDecision: finalResult.finalDecision,
      side, direction: side, source: finalResult.source, status: finalResult.status, validatedStatus: finalResult.status,
      entry: finalResult.entry, sl: finalResult.sl, tp1: finalResult.tp1, tp2: finalResult.tp2, rr: finalResult.rr,
      reactionZones: finalResult.reactionZones, zoneRegistry:finalResult.zoneRegistry||null, persistentZones:finalResult.persistentZones||[], orderBlocks:finalResult.orderBlocks||[], fvgs:finalResult.fvgs||[], activeZone: finalResult.activeZone, entryZone: finalResult.entryZone,
      probability: finalResult.probability, priceGap: finalResult.priceGap, distanceFromEntryPct: finalResult.distanceFromEntryPct,
      brokerPrice: finalResult.brokerPrice, signalType: finalResult.signalType, alertType: finalResult.alertType, alertReason: finalResult.alertReason,
      score20: finalResult.score20, scoreBreakdown: finalResult.scoreBreakdown, marketContextScore: engineContext?.marketContextScore || null, lifecycle: finalResult.lifecycle,
      priceAction, staticSR, tf: entryTf, entryTf, setupTf, setupLabel: dataFeed.setupLabel, selectedTF: entryTf,
      geminiEntryFar, geminiEntryDistPct, orderType, htfSRBlocked, htfSRBlockingZone, srWarning, engineSignal,
    };
    // WATCHING (and anything else not CONFIRMED/TESTING) carries no entry/SL/TP: it is never an executable instruction.
    if(out.status!=='CONFIRMED'&&out.status!=='TESTING'){ out.entry=null; out.sl=null; out.tp1=null; out.tp2=null; out.entryModel=null; }
    try {
      const gem = out.systems?.gemini || {};
      const row = { symbol, systems: { gemini: { ...gem, status: gem.status || gem.validatedStatus, side: gem.side || gem.direction || out.side, entry: gem.entry ?? out.entry, sl: gem.sl ?? out.sl, tp1: gem.tp1 ?? out.tp1, rr: gem.rr ?? out.rr ?? null, score20: gem.score20 ?? out.score20 ?? null } } };
      if (alertableTesting(row)) {
        const tagged = { ...row, origin: 'ANALYSIS PAGE' };
        await rememberTesting(alertableTesting(tagged));
        const cfg = await getSettings().catch(() => ({}));
        await alertTestingSetups([tagged], cfg.testingAlerts !== false);
      }
    } catch (e) { console.warn('[Testing alerts] analysis check failed:', e.message); }
    setCached(cacheKey,entryTf,out); res.json(out);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

let scannerCache = null;
let scannerCacheAt = 0;
let scannerInFlight = null;
let scannerCacheHydrated = false;
const SCANNER_CACHE_TTL = 300000;

async function buildIndependentScannerResults() {
  const settings=await getSettings(); const symbols=(settings.symbols||SYMBOLS).map(normalizeSymbol);
  const list=[];
  for (const s of symbols) {
    try{
      const [h1,h4,d1,w1,m30]=await Promise.all([getCandles(s,'1H',120),getCandles(s,'4H',120),getCandles(s,'1D',80),getCandles(s,'1W',60),getCandles(s,'30m',160)]);
      const candles = h1;
      const candlePrice=Number(h1[h1.length-1]?.close);
      const wsPrice=getLatestPrice(s);
      const livePrice=Number.isFinite(wsPrice?.price) && Date.now()-wsPrice.time < 120000 ? wsPrice.price : (Number.isFinite(candlePrice) && candlePrice > 0 ? candlePrice : null);
      const atr=calcATR(h1,14);
      let staticSR=null; try{ staticSR=buildStaticSR({weekly:w1,daily:d1,h4:h4,h1:h1,currentPrice:livePrice,symbol:s}); }catch{}
      staticSR = await restoreAnalysisLocations(s, staticSR);
      if (hasSRLevels(staticSR)) await persistAnalysisLocations(s, staticSR, 'scanner');
      const isForexList = !['BTCUSD','ETHUSD'].includes(s);
      let priceAction=null; try{ priceAction=analyzePriceAction(m30,{isForex: isForexList, timeframe:'30m'}); }catch{}
      let eng=null, engReaction=null, regime=null, breakout=null, engHtf=null;
      try { engHtf = runSMCEngine(h4, s, 'Neutral', '4H'); } catch {}
      const scannerHtfBias = engHtf?.direction && engHtf.direction !== 'Neutral' ? engHtf.direction : (engHtf?.marketRegime?.directionalBias || 'Neutral');
      const previousLevels = { pdh:d1?.at(-2)?.high??null, pdl:d1?.at(-2)?.low??null, pwh:w1?.at(-2)?.high??null, pwl:w1?.at(-2)?.low??null };
      let scannerInstitutional = { zones: [], diagnostics: { reason: 'NOT_CALCULATED' } };
      try { scannerInstitutional = detectInstitutional4HReactionZones(h4, livePrice, { symbol:s }); } catch (zoneError) { console.warn(`[Engine scanner 4H reaction zones] ${s}: ${zoneError.message}`); }
      try{
        if(typeof runSMCEngine==='function') eng=runSMCEngine(h1,s,scannerHtfBias,'1H',{candles4H:h4,candles1D:d1,previousLevels,institutionalZones:scannerInstitutional});
        if(eng) engReaction=runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr,symbol:s,tf:'1H'});
        regime=runRegimeEngine({candles1H:h1,candles4H:h4,candles1D:d1});
        breakout=runBreakoutEngine({candles:h1,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h1||[])]});
      }catch{}
      const engScore20 = Number(eng?.score?.total ?? 0);
      // Scanner independently evaluates and publishes the engine's own trade candidate.
      try {
        const engSignal = engineCandidate(eng, s, '1H', livePrice, null, staticSR, engHtf?.direction || 'Neutral', settings.counterTrendEnabled === true);
        // Engine scanner candidate remains visible for diagnostics; it is never published.
      } catch (e) { console.warn('[ENGINE SCANNER]', e.message); }
      const scannerEngineSignal=engineCandidate(eng,s,'1H',livePrice,null,staticSR,engHtf?.direction||'Neutral',settings.counterTrendEnabled===true)||{system:'ENGINE',signalOrigin:'ENGINE',symbol:s,status:'WAITING',validatedStatus:'WAITING',direction:eng?.direction||'Neutral',score20:engScore20,marketContextScore:eng?.marketContextScore||null,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:eng?.reason||'No candidate passed the engine rules.',candidateModels:eng?.candidateModels||[],rejectionDiagnostics:eng?.rejectionDiagnostics||null};
      scannerEngineSignal.marketContextScore = eng?.marketContextScore || scannerEngineSignal.marketContextScore || null;
      await recordSystemEvaluation('ENGINE', { ...scannerEngineSignal, symbol:s, tf:'1H', livePrice });
      if(!settings.geminiEnabled){
        const independentEngine=engineCandidate(eng,s,'1H',livePrice,null,staticSR,engHtf?.direction||'Neutral',settings.counterTrendEnabled===true)||{system:'ENGINE',signalOrigin:'ENGINE',symbol:s,status:'WAITING',validatedStatus:'WAITING',direction:eng?.direction||'Neutral',score20:engScore20,marketContextScore:eng?.marketContextScore||null,entry:null,sl:null,tp1:null,tp2:null,rr:null}; list.push({symbol:s,price:livePrice,status:'WAITING',validatedStatus:'WAITING',lifecycle:'LIVE',systems:{engine:independentEngine,gemini:{system:'GEMINI',signalOrigin:'GEMINI',status:'OFF',validatedStatus:'OFF',score20:null}},systemResults:{ENGINE:independentEngine,GEMINI:{system:'GEMINI',signalOrigin:'GEMINI',status:'OFF',validatedStatus:'OFF',score20:null}},engineSignal:independentEngine,marketContextScore:independentEngine.marketContextScore||null,staticSR,priceAction,regime,breakout,source:'v7-independent-dual'});
      } else {
        let scannerZoneRegistry = {};
        try {
          scannerZoneRegistry = await saveZoneRegistry(s, { timeframe:'4H', candles:h4, atr:calcATR(h4,14), categories:{
            SUPPORT_RESISTANCE:(staticSR?.h4||[]).map(z=>({...z,owner:'ENGINE'})),
            REACTION:[...(eng?.marketLocations?.reactionZones||eng?.reactionZones||[]),...(scannerInstitutional?.zones||[])].map(z=>({...z,owner:'ENGINE'})),
            ORDER_BLOCK:(eng?.orderBlocks||[]).map(z=>({...z,owner:'ENGINE'})),
            FVG:(eng?.fvgs||[]).map(z=>({...z,owner:'ENGINE'})),
          }});
        } catch (zoneError) { console.warn(`[Engine scanner zone registry] ${s}: ${zoneError.message}`); }
        const dataFeed={
          symbol:s,price:livePrice,livePrice,tf:'1H',entryTf:'1H',setupTf:'4H',candles:h1,staticSR,priceAction,zoneRegistry:scannerZoneRegistry,
          persistentZones:Object.values(scannerZoneRegistry).flat(),
          fvg: priceAction?.fvg || null,
          orderBlockPA: priceAction?.orderBlock || null,
          paStructure: priceAction?.structure || null,
          paDisplacement: priceAction?.displacement || null,
          paSweepReversal: priceAction?.sweepReversal || null,
          reactionZone:runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr,symbol:s,tf:'1H'}), regime, breakout,
        };
        // INTEGRATED FIX: scanner also passes priorConfirmed (key s:1H), so its chart image can draw PRIOR_CONFIRMED too.
        const priorConfirmedScanner = PRIOR_CONFIRMED.get(priorKey(s, '1H')) || null;
        const geminiOptsScanner = {
          settings,
          candles: { '15m': [], '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
          livePrice,
          geminiKeyPurpose: 'scanner',
          priorConfirmed: priorConfirmedScanner,
          engineZones: { ...scannerZoneRegistry, SUPPORT_RESISTANCE: [...(scannerZoneRegistry.SUPPORT_RESISTANCE || []), ...(staticSR?.weekly || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1W'})), ...(staticSR?.daily || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1D'})), ...(staticSR?.h1 || []).map(z=>({...z,category:'SUPPORT_RESISTANCE',owner:'ENGINE',tf:z.tf||'1H'}))] },
          engineZoneSource: 'ENGINE_ZONE_REGISTRY',
      strictRules: { requireHTFAlignment: settings.requireHTFAlignment !== false, requireSweep: settings.requireSweep === true, requireDisplacement: settings.requireDisplacement === true, requireFreshZone: settings.requireFreshZone !== false, blockNewsMinutes: settings.blockNewsMinutes ?? 30, requireConfirmationCandle: settings.requireConfirmationCandle !== false, usePatterns: settings.usePatterns !== false, patternBoost: settings.patternBoost !== false, blockPatternConflict: settings.blockPatternConflict === true }, confirmationTfOverrides: settings.confirmationTfOverrides || {}, structure: analyzeStructure(h1 || []),
          htfBias: scannerHtfBias,
        };
        const ai = weekendLockReason(s) ? { validatedStatus: 'WATCHING', status: 'WATCHING', score20: null, direction: 'Neutral', marketClosed: true } : await interpretWithGemini({symbol:s,price:livePrice,livePrice,tf:'1H',entryTf:'1H',setupTf:'4H',setupLabel:'From 4H Entry on 1H',system:'GEMINI',signalOrigin:'GEMINI'}, geminiOptsScanner);
        Object.assign(ai, canonicalGeminiScore(ai)); // headline and breakdown come from the same shared rubric
        if(!ai || ai.geminiError || ai.validatedStatus==='UNAVAILABLE'){
          const geminiUnavailable={system:'GEMINI',signalOrigin:'GEMINI',status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',score20:null,reason:ai?.geminiError||'Gemini unavailable'}; await recordSystemEvaluation('GEMINI',{...geminiUnavailable,symbol:s,tf:'1H',livePrice}); list.push({symbol:s,price:livePrice,status:'WAITING',validatedStatus:'WAITING',lifecycle:'LIVE',systems:{engine:scannerEngineSignal,gemini:geminiUnavailable},systemResults:{ENGINE:scannerEngineSignal,GEMINI:geminiUnavailable},engineSignal:scannerEngineSignal,marketContextScore:scannerEngineSignal.marketContextScore||null,staticSR,priceAction,regime,breakout,source:'v7-independent-dual',geminiError:ai?.geminiError});
        } else {
          if (String(ai.validatedStatus || '').toUpperCase() !== 'CONFIRMED') {
            const promoted = selectPublishableGeminiCandidate(ai, { minRR: settings.minRR, minScore: settings.minScore, livePrice, symbol: s });
            if (promoted) Object.assign(ai, promoted);
          }
          const side=toSide(ai.side||ai.direction);
          const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
          const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
          const aiStatus = ai.validatedStatus === 'CONFIRMED' && !hasLocationReaction ? 'TESTING' : ai.validatedStatus;
          const scannerGate = qualifyGeminiPublication({ ai: { ...ai, side }, minRR: settings.minRR, minScore: settings.minScore });
          const scannerLevels = scannerGate.levels;
          const farList = entryFarCheck(side, scannerLevels?.entry, livePrice, s);
          const deterministicGeminiGate = scannerGate.pass && !!scannerLevels && !farList.far;
          const gatedAiStatus = aiStatus === 'CONFIRMED' && !deterministicGeminiGate ? 'TESTING' : aiStatus;
          await recordSystemEvaluation('GEMINI', { ...ai, symbol:s, tf:'1H', livePrice, status:gatedAiStatus, validatedStatus:gatedAiStatus });
          // INTEGRATED FIX: scanner keeps PRIOR_CONFIRMED in sync too.
          if (gatedAiStatus === 'CONFIRMED') setPriorConfirmed(s, '1H', { ...ai, side, direction: side, status: 'CONFIRMED', validatedStatus: 'CONFIRMED' });
          else if (aiStatus === 'INVALIDATED' || aiStatus === 'EXPIRED') clearPriorConfirmed(s, '1H');
          list.push({
            symbol:s,price:livePrice,livePrice,status:gatedAiStatus,validatedStatus:gatedAiStatus,
            lifecycle:'LIVE',
            score20:Number(ai.score20??0),engineScore20:Number(scannerEngineSignal?.score20??0),geminiScore20:ai.score20??null,geminiScoreBreakdown:ai.scoreBreakdown||null,scoreBreakdown:ai.scoreBreakdown||null,
            score:{total:Number(ai.score20??0),grade:ai.grade||'C',label:ai.finalDecision||''},
            grade:ai.grade||'C',direction:side,side,
            rr:scannerLevels?.rr??null,
            entryModel:ai.entryModel||null,entry:scannerLevels?.entry??null,sl:scannerLevels?.sl??null,tp1:scannerLevels?.tp1??null,tp2:scannerLevels?.tp2??null,
            entryZone:buildEntryZone({...ai,entry:scannerLevels?.entry,sl:scannerLevels?.sl,tp1:scannerLevels?.tp1,entryZone:ai.entryZone||null,activeZone:ai.activeZone||null}),
            probability: ai.probability ?? calcProbability({score20:ai.score20,livePrice,side,entry:scannerLevels?.entry,sl:scannerLevels?.sl,tp1:scannerLevels?.tp1}),
            reactionZones:[],activeZone:ai.activeZone||null, zoneRegistry:scannerZoneRegistry, persistentZones:Object.values(scannerZoneRegistry).flat(), zoneSource:'ENGINE-ZONE-REGISTRY',
            signalType:ai.signalType||null,alertType:ai.alertType||'NO ALERT',alertReason:ai.alertReason||'',
            finalDecision:ai.finalDecision||null,aiExplanation:ai.aiExplanation||'',source:ai.source||'gemini-independent-v7',
            geminiMTF:ai.geminiMTF||null,geminiSMC:ai.geminiSMC||null,geminiSR:ai.geminiSR||null,mtf:ai.geminiMTF||null,
            staticSR,priceAction,system:'GEMINI',signalOrigin:'GEMINI',systems:{engine:scannerEngineSignal,gemini:{system:'GEMINI',signalOrigin:'GEMINI',status:gatedAiStatus,validatedStatus:gatedAiStatus,side,entry:scannerLevels?.entry??null,sl:scannerLevels?.sl??null,tp1:scannerLevels?.tp1??null,tp2:scannerLevels?.tp2??null,rr:scannerLevels?.rr??null,score20:ai.score20??null,geminiScore20:ai.score20??null,geminiScoreBreakdown:ai.scoreBreakdown||null,scoreBreakdown:ai.scoreBreakdown||null,reason:ai.aiExplanation||''}},systemResults:{ENGINE:scannerEngineSignal,GEMINI:{system:'GEMINI',signalOrigin:'GEMINI',status:gatedAiStatus,validatedStatus:gatedAiStatus,side,entry:scannerLevels?.entry??null,sl:scannerLevels?.sl??null,tp1:scannerLevels?.tp1??null,tp2:scannerLevels?.tp2??null,rr:scannerLevels?.rr??null,score20:ai.score20??null,geminiScore20:ai.score20??null,geminiScoreBreakdown:ai.scoreBreakdown||null,scoreBreakdown:ai.scoreBreakdown||null,reason:ai.aiExplanation||''}},engineSignal:scannerEngineSignal,marketContextScore:scannerEngineSignal.marketContextScore||null,
            orderType: farList.orderType, geminiEntryFar: farList.far, geminiEntryDistPct: farList.distPct,
          });
          if (gatedAiStatus === 'CONFIRMED') {
            const geminiTrade = { ...ai, ...scannerLevels, opportunityId:null, score20:Number(ai.score20??0), geminiScore20:ai.score20??null, grade:ai.grade||'C', score:{total:Number(ai.score20??0),grade:ai.grade||'C',breakdown:ai.scoreBreakdown||null}, id:`GEMINI-${s}-1H-${side}-${Number(scannerLevels.entry).toFixed(6)}-${Number(scannerLevels.sl).toFixed(6)}-${String(ai.activeZone?.id || ai.setupCategory || ai.entryModel || 'SETUP').replace(/[^a-zA-Z0-9_-]/g, '_')}`, symbol:s, tf:'1H', entryTf:'1H', side, direction:side, status:'CONFIRMED', validatedStatus:'CONFIRMED', signalOrigin:'GEMINI', system:'GEMINI', livePrice, price:livePrice };
            await publishGeminiSignal(geminiTrade);
          }
        }
      }
    }catch(e){
      list.push({symbol:s,price:null,status:'WAITING',validatedStatus:'WAITING',lifecycle:'LIVE',systems:{engine:{system:'ENGINE',signalOrigin:'ENGINE',status:'UNAVAILABLE'},gemini:{system:'GEMINI',signalOrigin:'GEMINI',status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',score20:null,reason:e.message}},source:'v7-independent-dual',geminiError:e.message});
    }
  }
  list.sort((a,b)=>{ const rank={CONFIRMED:0,TESTING:1,WAITING:2,INVALIDATED:3,NO_TRADE:4}; if(rank[a.status]!==rank[b.status]) return rank[a.status]-rank[b.status]; if((b.score20??0)!==(a.score20??0)) return (b.score20??0)-(a.score20??0); return (b.rr||0)-(a.rr||0); });
  const top = list.slice(0,20);
  try { await alertTestingSetups(top, settings.testingAlerts !== false); } catch (e) { console.warn('[Testing alerts] failed:', e.message); }
  return top;
}

router.get('/', async (req,res)=>{
  const force = req.query.force === 'true';
  if (!scannerCacheHydrated) {
    scannerCacheHydrated = true;
    try {
      const saved = await loadScanner();
      if (saved?.data?.length) {
        scannerCache = saved.data;
        scannerCacheAt = Number(saved.timestamp) || Date.now();
        console.info(`[Scanner cache] Restored ${scannerCache.length} symbols from Supabase`);
      }
    } catch (error) { console.warn('[Scanner cache] Restore failed:', error.message); }
  }
  const cacheAge = scannerCache ? Date.now() - scannerCacheAt : Infinity;
  if (!force && scannerCache && cacheAge < 60000 && !scannerInFlight) {
    return res.json({ data: scannerCache, cached: true, stale: false, generatedAt: scannerCacheAt });
  }
  // Stale-while-revalidate: immediately serve the last good scan while a single
  // background refresh runs. Cached signals are explicitly marked and never
  // promoted to new alerts by this route.
  if (scannerCache && (force || cacheAge >= 60000)) {
    if (!scannerInFlight) {
      const job = buildIndependentScannerResults(); scannerInFlight = job;
      job.then(async result => { scannerCache=result; scannerCacheAt=Date.now(); try { await saveScanner({data:result,timestamp:scannerCacheAt}); } catch(e) { console.error('[Scanner persistence]',e.message); } })
        .catch(e => console.error('[V7 SCANNER background refresh]',e.message))
        .finally(() => { if (scannerInFlight === job) scannerInFlight=null; });
    }
    return res.json({ data: scannerCache, cached: true, stale: cacheAge >= 120000, refreshing: true, generatedAt: scannerCacheAt });
  }
  if (scannerInFlight) {
    // No cache exists yet; wait for the first scan, but do not start another one.
    try { const result = await scannerInFlight; return res.json({data:result,cached:false,stale:false,generatedAt:Date.now()}); }
    catch(e) { return res.status(502).json({error:friendlyGeminiMessage(e.message) || 'Scanner refresh failed'}); }
  }
  const job = buildIndependentScannerResults(); scannerInFlight = job;
  try { const result = await job; scannerCache=result; scannerCacheAt=Date.now(); try { await saveScanner({ data: result, timestamp: scannerCacheAt }); } catch (persistError) { console.error('[Scanner persistence]', persistError.message); } return res.json({data:result,cached:false,stale:false,generatedAt:scannerCacheAt}); }
  catch(e) { console.error('[V7 SCANNER]',e); return res.status(502).json({error:friendlyGeminiMessage(e.message)}); }
  finally { if (scannerInFlight === job) scannerInFlight=null; }
});
export default router;
