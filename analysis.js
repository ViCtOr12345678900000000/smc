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
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { buildStaticSR } from '../engine/srLevels.js';
import { sendTradeAlert } from '../services/telegram.js';
import { getLatestPrice } from '../services/priceWS.js';
import { recordSystemEvaluation } from '../services/evaluations.js';
import { buildEngineFramework, buildGeminiFramework, buildConfluence } from '../services/analysisFramework.js';
import { verifySetupWithCandles } from '../services/candleVerification.js';
import { saveStaticSR, saveZoneSnapshot, saveZoneRegistry, loadZoneRegistry, saveScanner, loadStaticSR, loadZoneSnapshot, loadScanner } from '../services/persist.js';
import { updateGeminiZonePair } from '../services/geminiZonePair.js';
import { buildEngineIntelligence, evaluateHybridTrade } from '../services/hybridTrader.js';
import { saveDailyGeminiMarketMap, loadDailyGeminiMarketMap, restoreDailyGeminiMarketMap, detectDailyMapBreak } from '../services/dailyGeminiMarketMap.js';
import { registerGeminiZoneSnapshot } from '../services/contextualMonitor.js';
import { validateReactionZoneEvidence } from '../services/reactionZoneEvidence.js';
import { reserveGeminiPublication, releaseGeminiPublication } from '../services/geminiPublicationGuard.js';
import { deriveEngineScannerStatus, deriveScannerStatus } from '../services/scannerLifecycle.js';
// V7: SMC ENGINE and GEMINI are independent traders. Each owns its own signal, lifecycle and ledger.
// TELEGRAM: confirmed system signals are tagged with their origin before publication.

const router = Router();
// INTEGRATED FIX: was missing USDJPY. Frontend Quick Pick + FALLBACK_SYMBOLS already had it, backend scanner didn't.
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD','USDJPY'];
const ALLOWED_ENTRY_TFS = ['15m', '30m', '1H', '2H', '4H'];
const SETUP_MAP = { '15m': '30m', '30m': '1H', '1H': '4H', '2H': '4H', '4H': '1D' };

// INTEGRATED FIX: PRIOR_CONFIRMED store — in-memory, per symbol:tf. Survives across polls until invalidated/expired.
// This is what gemini.js draws on the chart image. Without this, prior was always null in gemini.js.
const PRIOR_CONFIRMED = new Map();
const LATEST_GEMINI_BY_SYMBOL = new Map();
// A scanner response is reused briefly when a symbol has no completed daily
// map yet. The broad scanner itself refreshes every 5 minutes; repeating the
// same large Gemini prompt on every refresh is wasteful and rarely adds value.
const GEMINI_SCANNER_REUSE_MS = Math.max(60000, Number(process.env.GEMINI_SCANNER_REUSE_MS || 600000));
const GEMINI_SCANNER_RESULTS = new Map();
// Coalesce simultaneous scanner requests for the exact same symbol + closed-candle state.
// This only prevents duplicate in-flight API calls; it does not suppress new market states.
const GEMINI_SCANNER_INFLIGHT = new Map();
const scannerMarketFingerprint = (...series) => series.map(candles => {
  const c = Array.isArray(candles) && candles.length ? candles[candles.length - 1] : null;
  if (!c) return '-';
  return Array.isArray(c) ? `${c[0] ?? ''}:${c[4] ?? ''}` : `${c.time ?? c.timestamp ?? ''}:${c.close ?? c.c ?? ''}`;
}).join('|');
const priorKey = (symbol, tf) => `${symbol}:${tf}`;

// Persist the exact Static S/R snapshot used by the analysis response. This is
// deliberately independent of Gemini availability: Engine S/R must survive a
// Gemini outage and a Render restart. Persistence errors are logged but must
// never prevent chart analysis from being returned.
function hasSRLevels(sr) {
  return !!sr && ['weekly', 'daily', 'h1'].some(k => Array.isArray(sr[k]) && sr[k].length > 0);
}

function mergeSRWithSaved(current, saved) {
  const next = { ...(current || {}) };
  for (const key of ['weekly', 'daily', 'h1']) {
    if (!Array.isArray(next[key]) || next[key].length === 0) {
      const fallback = saved?.[key] ?? saved?.[key.toUpperCase()];
      if (Array.isArray(fallback) && fallback.length) next[key] = fallback;
    }
  }
  return hasSRLevels(next) ? next : null;
}

async function restoreAnalysisLocations(symbol, calculatedSR) {
  const complete = ['weekly', 'daily', 'h1'].every(k => Array.isArray(calculatedSR?.[k]) && calculatedSR[k].length > 0);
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
const ENGINE_SENT = new Map();
// One consistent score threshold across Engine confirmation and publication.
// Canonical Engine score contract: /100 with a 75-point release threshold.
const ENGINE_MIN_SCORE = Math.max(75, Math.min(100, Number(process.env.ENGINE_MIN_SCORE || 75)));
// Hard release threshold shared by Engine, Gemini and Telegram. This is the app's
// model-estimated setup probability, not a statistically calibrated win probability.
// A score-derived percentage is not a calibrated win probability; do not use it as a release gate.
const MIN_SIGNAL_PROBABILITY = null;
function buildEngineConfirmationDiagnostics(engine, htfBias, livePrice, verificationCandles = [], brokerPrice = null) {
  const side = engine?.direction === 'Bullish' ? 'BUY' : engine?.direction === 'Bearish' ? 'SELL' : null;
  const hasNumber = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const entry = hasNumber(engine?.entry) ? Number(engine.entry) : null;
  const sl = hasNumber(engine?.sl) ? Number(engine.sl) : null;
  const tp1 = hasNumber(engine?.tp1) ? Number(engine.tp1) : null;
  const geometryAvailable = entry !== null && sl !== null && tp1 !== null;
  const risk = geometryAvailable ? Math.abs(entry - sl) : 0, reward = geometryAvailable ? Math.abs(tp1 - entry) : 0;
  const rr = risk > 0 && reward > 0 ? reward / risk : null;
  const aligned = htfBias === 'Neutral' || (side === 'BUY' && htfBias === 'Bullish') || (side === 'SELL' && htfBias === 'Bearish');
  const counterTrendQualified = !aligned && Number(engine?.score?.total || 0) >= 17 && (!!engine?.displacement?.isDisplacement || !!engine?.liquidity?.sweepReversal?.isReversal);
  const locationReactionOK = engine?.reactionConfirmed === true && ['REACTION_CONFIRMED','BREAKOUT_RETEST_CONFIRMED'].includes(engine?.reactionEvent?.status) && !!engine?.activeZone;
  const independentTriggerOK = !!engine?.triggerConfirmed && ['OB_REACTION','FVG_RETRACEMENT','LIQUIDITY_SWEEP_REVERSAL','BREAKOUT_RETEST','FAILED_BREAKOUT_REVERSAL'].includes(String(engine?.setupCategory || '').toUpperCase());
  const candleVerification = verifySetupWithCandles({ analysis: { side, entry, sl, tp1, activeZone: engine?.activeZone }, candles: verificationCandles, livePrice, symbol: engine?.symbol });
  const probability = geometryAvailable ? calcProbability({ symbol: engine?.symbol, brokerPrice, score100: Number(engine?.score?.total || 0), livePrice, side, entry, sl, tp1, rr: rr || 0, activeZone: engine?.activeZone, displacement: engine?.displacement, htfAligned: aligned }) : null;
  const checks = [
    ['Directional setup', !!side, side ? `${side} candidate` : 'Direction is neutral'],
    ['Reaction location', locationReactionOK || independentTriggerOK, locationReactionOK ? 'Reaction zone confirmed' : independentTriggerOK ? 'Independent setup trigger confirmed' : 'No confirmed reaction/entry location'],
    ['Completed-candle verification', !!candleVerification?.passed, (candleVerification?.reasons || []).join(' ') || 'Candle verification did not pass'],
    ['Entry model', !!engine?.entryModel, engine?.entryModel || 'No entry model'],
    ['Risk/reward', rr !== null && Number.isFinite(rr) && rr > 1, rr === null ? 'Entry/SL/TP1 geometry unavailable' : `${rr.toFixed(2)}R (must be > 1R)`],
    ['Score threshold', Number(engine?.score?.total || 0) >= ENGINE_MIN_SCORE, `${Number(engine?.score?.total || 0)}/100 (minimum ${ENGINE_MIN_SCORE})`],
    ['HTF alignment', aligned || counterTrendQualified, aligned ? 'Aligned or neutral HTF' : counterTrendQualified ? 'Countertrend exception qualified' : 'Countertrend exception requires 17+ and displacement or sweep reversal'],
  ].map(([name, passed, detail]) => ({ name, passed, detail, ...(String(detail).startsWith('UNAVAILABLE') ? { state: 'UNAVAILABLE' } : {}) }));
  const maxDist = ['BTCUSD','ETHUSD'].includes(String(engine?.symbol || '').toUpperCase()) ? 1.5 : 0.8;
  const distancePct = livePrice && entry !== null ? Math.abs(livePrice-entry)/livePrice*100 : null;
  checks.push({ name: 'Entry distance', passed: distancePct !== null && distancePct <= maxDist, available: distancePct !== null, state: distancePct === null ? 'UNAVAILABLE' : distancePct <= maxDist ? 'PASS' : 'WAIT', detail: distancePct === null ? 'UNAVAILABLE — entry geometry has not been generated; distance is not calculated.' : `${distancePct.toFixed(2)}% (maximum ${maxDist}%)` });
  return { status: checks.every(x => x.passed) ? 'CONFIRMED' : 'TESTING', probabilityStatus: 'NOT_CALIBRATED', checks, missingConditions: checks.filter(x => !x.passed).map(x => `${x.name}: ${x.detail}`), scoreBreakdown: engine?.score?.breakdown || engine?.scoreBreakdown || {}, rr: rr === null ? null : +rr.toFixed(2), evidence: [engine?.triggerEvidence?.category, engine?.reactionEvent?.status].filter(Boolean) };
}

function engineCandidate(engine, symbol, tf, livePrice, brokerPrice, staticSR, htfBias, verificationCandles = []) {
  const side = engine?.direction === 'Bullish' ? 'BUY' : engine?.direction === 'Bearish' ? 'SELL' : null;
  const hasNumber = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const entry = hasNumber(engine?.entry) ? Number(engine.entry) : null;
  const sl = hasNumber(engine?.sl) ? Number(engine.sl) : null;
  const tp1 = hasNumber(engine?.tp1) ? Number(engine.tp1) : null;
  const geometryAvailable = entry !== null && sl !== null && tp1 !== null;
  const risk = geometryAvailable ? Math.abs(entry - sl) : 0, reward = geometryAvailable ? Math.abs(tp1 - entry) : 0;
  const rr = risk > 0 ? reward / risk : 0;
  const model = String(engine?.entryModel || '').toUpperCase();
  const locationReactionOK = engine?.reactionConfirmed === true && ['REACTION_CONFIRMED','BREAKOUT_RETEST_CONFIRMED'].includes(engine?.reactionEvent?.status) && !!engine?.activeZone;
  const independentTriggerOK = !!engine?.triggerConfirmed && ['OB_REACTION','FVG_RETRACEMENT','LIQUIDITY_SWEEP_REVERSAL','BREAKOUT_RETEST','FAILED_BREAKOUT_REVERSAL'].includes(String(engine?.setupCategory || '').toUpperCase());
  const setupEvidenceOK = locationReactionOK || independentTriggerOK;
  const aligned = htfBias === 'Neutral' || (side === 'BUY' && htfBias === 'Bullish') || (side === 'SELL' && htfBias === 'Bearish');
  const counterTrendQualified = !aligned && Number(engine?.score?.total || 0) >= 17 && (!!engine?.displacement?.isDisplacement || !!engine?.liquidity?.sweepReversal?.isReversal);
  const probability = geometryAvailable ? calcProbability({ symbol, score100: Number(engine?.score?.total || 0), livePrice, brokerPrice, side, entry, sl, tp1, rr, activeZone: engine?.activeZone, displacement: engine?.displacement, htfAligned: aligned }) : null;
  const candleVerification = verifySetupWithCandles({ analysis: { side, entry, sl, tp1, activeZone: engine?.activeZone }, candles: verificationCandles, livePrice, symbol });
  const valid = candleVerification.passed && !!side && setupEvidenceOK && Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(tp1) && risk > 0 && reward > 0 && rr > 1 && (aligned || counterTrendQualified) && Number(engine?.score?.total || 0) >= ENGINE_MIN_SCORE;
  if (!valid) return null;
  // Avoid stale/chasing entries: entry must be within 0.8% of live price for FX/metals, 1.5% crypto.
  const maxDist = ['BTCUSD','ETHUSD'].includes(symbol) ? 1.5 : 0.8;
  const distance = Math.abs(livePrice-entry)/livePrice*100;
  if (!livePrice || distance > maxDist) return null;
  const key = `${symbol}:${tf}:${side}:${entry.toFixed(5)}:${sl.toFixed(5)}`;
  return { id:`ENGINE-${key}`, candleVerification, source:'ENGINE_INDEPENDENT', signalOrigin:'ENGINE', symbol, tf, entryTf:tf, side, direction:side, bias:engine.direction, status:'CONFIRMED', validatedStatus:'CONFIRMED', entry, sl, tp1, tp2:engine.tp2 ?? null, rr:Number(rr.toFixed(4)), score100:Number(engine.score.total), score:{total:Number(engine.score.total),grade:engine.grade,breakdown:engine.score.breakdown}, grade:engine.grade, entryModel:engine.entryModel, setupCategory:engine.setupCategory||null, triggerEvidence:engine.triggerEvidence||null, triggerConfirmed:!!engine.triggerConfirmed, activeZone:engine.activeZone, reactionEvent:engine.reactionEvent, reactionZones:engine.reactionZones, engine4HReactionZones:engine.htfMarketMap?.reactionZones||[], marketLocations:engine.marketLocations, orderBlocks:engine.orderBlocks, fvgs:engine.fvgs, breakers:engine.breakers, liquidity:engine.liquidity, structure:engine.structure, displacement:engine.displacement, livePrice, brokerPrice:brokerPrice||null, distanceFromEntryPct:+distance.toFixed(3), probability, minSignalProbability:MIN_SIGNAL_PROBABILITY, alertType:`ENGINE ${side} SIGNAL`, reason:`Independent SMC engine: ${engine.reason}`, aiExplanation:`Independent SMC engine: ${engine.reason}`, confirmedAt:new Date().toISOString(), lifecycle:'LIVE', engineMinScore:ENGINE_MIN_SCORE, counterTrendQualified, candidateModels:engine.candidateModels||[], rejectionDiagnostics:engine.rejectionDiagnostics||null, regime:engine.regime||null, breakout:engine.breakout||null, htfMarketMap:engine.htfMarketMap||null, lifecycleState:engine.lifecycleState||'SCANNING', staticSR };
}
async function publishEngineSignal(signal) {
  if (!signal) return;
  const key=signal.id; if (ENGINE_SENT.has(key)) return;
  ENGINE_SENT.set(key,Date.now()); if(ENGINE_SENT.size>1000) ENGINE_SENT.delete(ENGINE_SENT.keys().next().value);
  try { await addTrade(signal,{force:true}); } catch(e) { console.warn('[ENGINE HISTORY]',e.message); }
  try { await sendTradeAlert(signal); } catch(e) { console.warn('[ENGINE TELEGRAM]',e.message); }
  try { globalThis.__broadcastAlert?.({...signal,type:'alert',newStatus:'CONFIRMED',prevStatus:'FIRST_SEEN',time:Date.now()}); } catch {}
}
function setPriorConfirmed(symbol, tf, result) {
  if (!symbol || !tf || !result?.entry) return;
  PRIOR_CONFIRMED.set(priorKey(symbol, tf), {
    symbol, side: result.side || result.direction, direction: result.direction,
    entry: result.entry, sl: result.sl, tp1: result.tp1, tp2: result.tp2,
    rr: result.rr, score100: result.score100, entryModel: result.entryModel,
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
function gradeFromScore100(s){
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
  let entryTf=req.query.tf||'4H';
  if(!ALLOWED_ENTRY_TFS.includes(entryTf)) entryTf='4H';
  const zoneConfirmationOnly = String(req.query.zoneConfirmationOnly || '') === '1';
  const zonePreparationMode = String(req.query.zoneEvent || '') === 'approach';
  const requestedZoneConfirmTf = String(req.query.zoneConfirmationTf || '30M').toUpperCase();
  const zoneConfirmationTf = ['30M','1H','2H'].includes(requestedZoneConfirmTf) ? requestedZoneConfirmTf : '30M';
  if (zoneConfirmationOnly) entryTf = '1H'; // keep the 4H map as context; the explicit confirmation TF is supplied separately.
  const setupTf=SETUP_MAP[entryTf]||'4H';
  const cacheKey=`${symbol}:${entryTf}:setup-${setupTf}:v7-independent-dual${zoneConfirmationOnly ? `:zone-confirmation-${zoneConfirmationTf}` : ''}`; 
  // Chart clients pass refresh=1 on their five-minute timer. This deliberately
  // bypasses the normal response cache so Gemini receives a fresh chart-analysis
  // request instead of returning the previous timeframe snapshot. Scanner caching
  // remains unchanged because its endpoint uses a separate cache.
  const forceRefresh = String(req.query.refresh || '') === '1';
  const cached=forceRefresh ? null : getCached(cacheKey);
  if(cached) {
    // A cache hit is still a response serving these levels. Re-save the
    // snapshot so cached chart requests cannot bypass Supabase persistence.
    await persistAnalysisLocations(symbol, cached.staticSR, 'analysis-cache');
    return res.json({...cached,cached:true});
  }
  try{
    const settings=await getSettings();
    if (req.query.contextualMonitor === '1' && (settings.contextualAlertsEnabled !== true || settings.alertsEnabled === false)) {
      return res.status(204).end();
    }
    const dec=decimalsFor(symbol);
    const brokerPrice=req.query.brokerPrice?Number(req.query.brokerPrice):null;
    const [setupCandles,candles,h1Candles,h2Candles,h4Candles,dailyCandles,weeklyCandles,m15Candles]=await Promise.all([
      getCandles(symbol,setupTf), getCandles(symbol,entryTf), getCandles(symbol,'1h'), getCandles(symbol,'2h'), getCandles(symbol,'4h'), getCandles(symbol,'1D'), getCandles(symbol,'1W'), getCandles(symbol,'15m'),
    ]);
    const confirmationTf = zoneConfirmationOnly ? zoneConfirmationTf : entryTf === '4H' ? '1H' : entryTf === '1H' ? '30m' : '15m';
    const m30Candles = await getCandles(symbol,'30m').catch(() => []);
    const confirmationCandles = confirmationTf === '2H' ? h2Candles : confirmationTf === '1H' ? h1Candles : confirmationTf === '30M' ? m30Candles : m15Candles;
    const mtf={'15m':m15Candles,'30m':entryTf==='1H'?m30Candles:await getCandles(symbol,'30m').catch(()=>[]),'1H':h1Candles,'2H':h2Candles,'4H':h4Candles,'1h':h1Candles,'2h':h2Candles,'4h':h4Candles};
    const prevDay=dailyCandles.length>=2?dailyCandles[dailyCandles.length-2]:null;
    const prevWeek=weeklyCandles.length>=2?weeklyCandles[weeklyCandles.length-2]:null;
    const prev={pdh:prevDay?.high??null,pdl:prevDay?.low??null,pwh:prevWeek?.high??null,pwl:prevWeek?.low??null,prevDayTime:prevDay?.time??null,prevWeekTime:prevWeek?.time??null,prevDay,prevWeek};
    const candlePrice=Number(candles[candles.length-1]?.close);
    const wsPrice=getLatestPrice(symbol);
    const livePrice=Number.isFinite(wsPrice?.price) && Date.now()-wsPrice.time < 120000 ? wsPrice.price : (Number.isFinite(candlePrice) && candlePrice > 0 ? candlePrice : 0);
    const atr=calcATR(candles,14);
    let ema={emaAligned:false}; try{ ema=getEMAAlignment(candles); }catch{}
    const session=getSession();
    let staticSR=null; try{ staticSR=buildStaticSR({weekly:weeklyCandles,daily:dailyCandles,h4:h4Candles,h1:h1Candles,currentPrice:livePrice}); }catch(e){ console.warn(`[S/R calculation] ${symbol}: ${e.message}`); }
    // If fresh candles are unavailable/incomplete, recover the last valid S/R
    // snapshot instead of returning empty levels or overwriting good data.
    staticSR = await restoreAnalysisLocations(symbol, staticSR);
    // Persist valid fresh/merged levels before Gemini is called.
    await persistAnalysisLocations(symbol, staticSR, 'analysis-calculation');
    const isForex = !['BTCUSD','ETHUSD'].includes(symbol);
    let priceAction=null; try{ priceAction=analyzePriceAction(confirmationCandles,{isForex, timeframe:confirmationTf}); }catch{}

    let setupResult=null, htfResult=null, engineContext=null;
    try{
      if(typeof runSMCEngine === 'function'){
        const engineMtfContext={livePrice,candles1H:h1Candles,candles4H:mtf['4H'],candles1D:dailyCandles,candles1W:weeklyCandles,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[])]};
        setupResult=runSMCEngine(setupCandles,symbol,'Neutral',setupTf,engineMtfContext);
        htfResult=runSMCEngine(mtf['4H'],symbol,'Neutral','4H',engineMtfContext);
        engineContext=runSMCEngine(candles,symbol,htfResult?.direction||'Neutral',entryTf,engineMtfContext);
      }
    }catch(e){ console.log('Engine context fallback:',e.message); }
    const htfZone=setupResult?.orderBlocks?.[0]||null;
    const htfDirection=setupResult?.direction||htfResult?.direction||'Neutral';
    const htfBias=htfResult?.direction||'Neutral';
    // Independent engine decision: no Gemini response or confidence is used.
    const engineConfirmationDiagnostics = buildEngineConfirmationDiagnostics(engineContext, htfBias, livePrice, confirmationCandles, brokerPrice);
    const engineSignal = engineCandidate(engineContext, symbol, entryTf, livePrice, brokerPrice, staticSR, htfBias, confirmationCandles);
    if (engineSignal && !zoneConfirmationOnly) { engineSignal.analyticalReport = buildEngineFramework(engineContext, { symbol, tf: entryTf, livePrice, status: engineSignal ? 'CONFIRMED_CANDIDATE' : 'WAITING' }); engineSignal.tradeAuthority = false; engineSignal.role = 'MARKET_INTELLIGENCE_ONLY'; }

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

    const engineIntelligence = buildEngineIntelligence({ engineContext, htfMap: htfResult?.htfMarketMap || engineContext?.htfMarketMap, livePrice, symbol, timeframe: '4H' });
    const dataFeed={
      symbol, tf:entryTf, entryTf, confirmationTf, setupTf, setupLabel:`From ${setupTf} Entry on ${entryTf}`,
      price:livePrice, livePrice, atr, candles, setupCandles, ema, session, sessionAligned:session.sessionAligned,
      engineIntelligence, engineReactionZones:[...engineIntelligence.bullishReactionZones,...engineIntelligence.bearishReactionZones],
      previousLevels:prev, staticSR, srDaily:staticSR?.daily||[], srWeekly:staticSR?.weekly||[], srPrevious,
      priceAction, confirmationTf, confirmationCandles,
      // These context modules are computed without the SMC engine's directional output.
      reactionZone:runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr}),
      regime, breakout, fvg:priceAction?.fvg||null, orderBlockPA:priceAction?.orderBlock||null,
      paStructure:priceAction?.structure||null, paDisplacement:priceAction?.displacement||null,
      paSweepReversal:priceAction?.sweepReversal||null,
    };
    const engineCandidateEvidence = engineSignal ? { status: engineSignal.status, side: engineSignal.side, entry: engineSignal.entry, sl: engineSignal.sl, tp1: engineSignal.tp1, tp2: engineSignal.tp2, rr: engineSignal.rr, reason: engineSignal.reason } : null;
    const engineSystem = engineSignal ? { ...engineSignal, candidateEvidence: engineCandidateEvidence, entry: null, sl: null, tp1: null, tp2: null, rr: null, status: 'INTELLIGENCE_READY', validatedStatus: 'INTELLIGENCE_READY', tradeAuthority: false, role: 'MARKET_INTELLIGENCE_ONLY' } : {
      system:'ENGINE', signalOrigin:'ENGINE', symbol, tf:entryTf, entryTf, status:'WAITING', validatedStatus:'WAITING',
      direction:engineContext?.direction||'Neutral', score100:Number(engineContext?.score?.total||0),
      score:engineContext?.score||{total:0}, entry:null, sl:null, tp1:null, tp2:null, rr:null,
      reason:engineContext?.reason||'No engine candidate passed its existing validation rules.', candidateModels:engineContext?.candidateModels||[], rejectionDiagnostics:engineContext?.rejectionDiagnostics||null, regime:engineContext?.regime||regime, breakout:engineContext?.breakout||breakout, htfMarketMap:engineContext?.htfMarketMap||null, lifecycleState:engineContext?.lifecycleState||'SCANNING', alertType:'NO ALERT',
      smcEvidence: engineContext ? {
        structure: engineContext.structure || null, liquidity: engineContext.liquidity || null,
        orderBlocks: engineContext.orderBlocks || [], fvgs: engineContext.fvgs || [],
        displacement: engineContext.displacement || null, activeZone: engineContext.activeZone || null,
        reactionEvent: engineContext.reactionEvent || null, reactionConfirmed: !!engineContext.reactionConfirmed,
        marketLocations: engineContext.marketLocations || null, htfMarketMap: engineContext.htfMarketMap || null,
        scoreBreakdown: engineContext.scoreBreakdown || engineContext.score?.breakdown || {},
        candidateModels: engineContext.candidateModels || [], regime: engineContext.regime || regime,
        breakout: engineContext.breakout || breakout, htfBias,
      } : null,
    };
    engineSystem.analysisPrice = livePrice;
    engineSystem.analysisAt = new Date().toISOString();
    engineSystem.confirmationDiagnostics = engineConfirmationDiagnostics;
    engineSystem.scoreBreakdown = engineContext?.score?.breakdown || engineContext?.scoreBreakdown || engineSystem.scoreBreakdown || {};
    engineSystem.missingConditions = engineConfirmationDiagnostics.missingConditions;
    if (engineSignal && engineContext) { engineSignal.smcEvidence = engineSystem.smcEvidence; engineSignal.confirmationDiagnostics = engineConfirmationDiagnostics; engineSignal.missingConditions = []; engineSignal.scoreBreakdown = engineSystem.scoreBreakdown; }
    engineSystem.system='ENGINE'; engineSystem.signalOrigin='ENGINE';
    engineSystem.analyticalReport = buildEngineFramework(engineContext || engineSystem, { symbol, tf: entryTf, livePrice, status: engineSystem.validatedStatus || engineSystem.status });
    await recordSystemEvaluation('ENGINE', { ...engineSystem, symbol, tf:entryTf, livePrice });

    if(!settings.geminiEnabled){
      const geminiSystem={system:'GEMINI',signalOrigin:'GEMINI',symbol,tf:entryTf,status:'OFF',validatedStatus:'OFF',direction:'Neutral',score100:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:'Gemini is disabled in settings.',alertType:'NO ALERT'};
      const out={...dataFeed,hybridDecision:evaluateHybridTrade({gemini:geminiSystem,engineIntelligence,livePrice,minRR:settings.minRR??1}),systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem},systems:{engine:engineSystem,gemini:geminiSystem},confluence:buildConfluence(engineSystem,geminiSystem),status:'WAITING',validatedStatus:'WAITING',source:'v7-hybrid',signalOrigin:null,engineSignal:null,engineCandidateEvidence,geminiStatus:'OFF',aiExplanation:'Gemini is the lead trader and is disabled. The SMC Engine continues supplying independent market intelligence only.',score100:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,alertType:'NO ALERT'};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    // INTEGRATED FIX: was { settings, candles, livePrice, geminiKeyPurpose } — no priorConfirmed, so gemini.js always got null.
    const priorConfirmed = PRIOR_CONFIRMED.get(priorKey(symbol, entryTf)) || null;
    // A validated 4H Gemini zone map is discovered once per UTC day and then
    // supplied to subsequent analyses as locked context. Gemini still analyses
    // current candles/setups, but is instructed not to rediscover/rewrite zones.
    let dailyMarketMap = null;
    try { dailyMarketMap = await loadDailyGeminiMarketMap(symbol); }
    catch (e) { console.warn(`[Gemini daily map] load ${symbol}: ${e.message}`); }
    const lockedDailyZones = dailyMarketMap?.pair ? [dailyMarketMap.pair.bullish, dailyMarketMap.pair.bearish]
      .filter(zone => zone && !['BROKEN','INVALIDATED','EXPIRED'].includes(String(zone.lifecycle || zone.status || '').toUpperCase())) : [];
    const zoneEvent = String(req.query.zoneEvent || '');
    const targetedZoneSide = zoneEvent.startsWith('invalidation:') ? zoneEvent.split(':')[1] : '';
    const geminiOpts = {
      engineIntelligence,
      settings,
      candles: { '15m': m15Candles, '30m': mtf['30m'], '1H': h1Candles, '2H': h2Candles, '4H': h4Candles, '1D': dailyCandles, '1W': weeklyCandles },
      livePrice,
      geminiKeyPurpose: 'signals',
      priorConfirmed,
      zoneConfirmationMode: zoneConfirmationOnly,
      zoneConfirmationTf,
      lockedDailyZones,
      dailyZoneMapExists: !!dailyMarketMap,
      targetedZoneSide: ['bullish','bearish'].includes(targetedZoneSide) ? targetedZoneSide : null,
      zonePreparationMode: zoneEvent === 'approach',
      zoneEvent,
      geminiTriggerReason: zoneEvent.startsWith('invalidation:') ? 'ZONE_INVALIDATION_REDISCOVERY' : zoneEvent === 'approach' ? 'ZONE_APPROACH' : zoneConfirmationOnly ? 'ZONE_CONFIRMATION' : 'USER_OR_CHART_ANALYSIS',
    };
    const geminiIndependentFeed = { symbol, tf:entryTf, entryTf, setupTf, setupLabel:dataFeed.setupLabel, price:livePrice, livePrice, system:'GEMINI', signalOrigin:'GEMINI' };
    const ai = await interpretWithGemini(geminiIndependentFeed, geminiOpts);

    if(!ai || ai.geminiError || ai.validatedStatus==='UNAVAILABLE'){
      const geminiSystem={system:'GEMINI',signalOrigin:'GEMINI',symbol,tf:entryTf,status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',direction:'Neutral',score100:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:ai?.geminiError||'Gemini request failed.',error:ai?.geminiError||'Gemini request failed.',alertType:'NO ALERT'};
      const persistedPair = dailyMarketMap?.pair ? { pair: dailyMarketMap.pair, locked: true, lockedForDay: true, status: 'RESTORED DAILY MAP — GEMINI TEMPORARILY UNAVAILABLE', position: 'PERSISTED', updatedAt: dailyMarketMap.lastUpdatedAt } : null;
      const out={...dataFeed,hybridDecision:evaluateHybridTrade({gemini:geminiSystem,engineIntelligence,livePrice,minRR:settings.minRR??1}),systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem},systems:{engine:engineSystem,gemini:geminiSystem},confluence:buildConfluence(engineSystem,geminiSystem),status:'WAITING',validatedStatus:'WAITING',aiExplanation:'Gemini is temporarily unavailable. The SMC Engine remains available as market intelligence only; no autonomous trade decision is made.',source:'v7-hybrid',geminiError:ai?.geminiError||'failed',engineSignal:null,engineCandidateEvidence,geminiZonePair:persistedPair,dailyGeminiMarketMap:dailyMarketMap,reactionZones:persistedPair ? [persistedPair.pair.bullish,persistedPair.pair.bearish].filter(Boolean) : [],score100:null,entry:null,sl:null,tp1:null,tp2:null,rr:null,alertType:'NO ALERT',mtf:summarizeMTF(mtf)};
      setCached(cacheKey,entryTf,out); return res.json(out);
    }

    // A Gemini-labelled reaction zone is not promoted to the primary map until its
    // exact boundaries overlap a real 4H swing-origin candle followed by displacement.
    const rawReactionZones = Array.isArray(ai.reactionZones) ? ai.reactionZones : [];
    const zoneEvidence = validateReactionZoneEvidence(rawReactionZones.filter(z => String(z.timeframe || z.tf || '').toUpperCase() === '4H'), h4Candles, '4H');
    const present4hSides = new Set(zoneEvidence.zones.map(z => z.side));
    const missing4hSide = !present4hSides.has('BULLISH') ? 'BULLISH' : !present4hSides.has('BEARISH') ? 'BEARISH' : null;
    const fallbackCandidates = missing4hSide ? rawReactionZones.filter(z => String(z.timeframe || z.tf || '').toUpperCase() === '2H' && (String(z.side || z.direction || z.type || '').toUpperCase().includes(missing4hSide))) : [];
    const fallbackEvidence = missing4hSide ? validateReactionZoneEvidence(fallbackCandidates, h2Candles, '2H') : { zones: [], rejected: [] };
    ai.reactionZones = [...zoneEvidence.zones, ...fallbackEvidence.zones];
    // If Gemini still cannot validate a reaction origin on one side, expose its
    // own 4H S/R structural reference as a clearly-labelled developing candidate.
    // It is not promoted into the locked/validated reaction-zone pair.
    const availableSides = new Set(ai.reactionZones.map(z => String(z.side || z.direction || '').toUpperCase()));
    const geminiSRRows = Array.isArray(ai.geminiSR) ? ai.geminiSR : Array.isArray(ai.geminiSMC?.geminiSR) ? ai.geminiSMC.geminiSR : [];
    ai.reactionZoneCandidates = ['BULLISH','BEARISH'].filter(side => !availableSides.has(side)).map(side => {
      const sr = geminiSRRows.filter(z => String(z.tf || z.timeframe || '').toUpperCase() === '4H' && String(z.type || z.side || '').toUpperCase().includes(side === 'BULLISH' ? 'SUPPORT' : 'RESISTANCE'))
        .sort((a,b) => Number(b.touches || 0) - Number(a.touches || 0))[0];
      if (!sr) return null;
      let low = Number(sr.low ?? sr.bottom ?? sr.price), high = Number(sr.high ?? sr.top ?? sr.price);
      if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
      if (high <= low) { const halfBand = Math.max(Number(atr || 0) * 0.12, Math.abs(low) * 0.00005); low -= halfBand; high += halfBand; }
      return { ...sr, id:`GEMINI-${side}-STRUCTURAL-CANDIDATE`, type:side === 'BULLISH' ? 'BULLISH_REACTION' : 'BEARISH_REACTION', side, direction:side === 'BULLISH' ? 'Bullish' : 'Bearish', low, high, tf:'4H', timeframe:'4H', source:'GEMINI_4H_SR_STRUCTURAL_FALLBACK', quality:'DEVELOPING', status:'DEVELOPING_CANDIDATE', lifecycle:'DEVELOPING_CANDIDATE', candidateOnly:true, isTradeSignal:false };
    }).filter(Boolean);
    ai.reactionZoneValidation = { rejected: [...zoneEvidence.rejected, ...fallbackEvidence.rejected], accepted: ai.reactionZones.length, primary4H: zoneEvidence.zones.length, secondary2HFallback: fallbackEvidence.zones.length, developingStructuralCandidates: ai.reactionZoneCandidates.length, missing4hSide: missing4hSide };
    let finalStatus=ai.validatedStatus||'TESTING';
    const side=toSide(ai.side||ai.direction);
    const geminiProbability = calcProbability({ symbol, score100: ai.score100, livePrice, brokerPrice: brokerPrice || null, side, entry: ai.entry, sl: ai.sl, tp1: ai.tp1, rr: ai.rr, activeZone: ai.activeZone, entryZone: ai.entryZone, displacement: ai.displacement, htfAligned: ai.htfAligned });
    // Statistical probability is intentionally unavailable until outcomes are calibrated from resolved trades.
    // Keep the independent structural, candle, location, RR and execution checks as publication gates.
    const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
    const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
    const setupCategory=String(ai.setupCategory||ai.entryModel||'').toUpperCase();
    const categoryTriggerOK = setupCategory.includes('OB') ? !!(ai.triggerConfirmed && (ai.orderBlocks||ai.geminiSMC?.orderBlocks||[]).length) :
      setupCategory.includes('FVG') ? !!(ai.triggerConfirmed && (ai.fvgs||ai.geminiSMC?.fvgs||[]).length) :
      setupCategory.includes('SWEEP') ? !!(ai.triggerConfirmed && (ai.liquidity?.sweepReversal?.isReversal || ai.sweepReversal?.confirmed)) : hasLocationReaction;
    if(finalStatus==='CONFIRMED' && !categoryTriggerOK){
      finalStatus='TESTING';
      ai.missingConditions=[...(ai.missingConditions||[]),`No confirmed trigger for setup category ${setupCategory||'UNSPECIFIED'}`];
      ai.alertType='NO ALERT';
    }
    const farCheck = entryFarCheck(side, ai.entry, livePrice, symbol);
    let geminiEntryFar=farCheck.far, geminiEntryDistPct=farCheck.distPct;
    const orderType = farCheck.orderType;
    const warnings=[...(ai.missingConditions||[])];
    const geminiCandleVerification = verifySetupWithCandles({ analysis: { ...ai, side }, candles: confirmationCandles, livePrice, symbol });
    if (finalStatus === 'CONFIRMED' && !geminiCandleVerification.passed) {
      finalStatus = 'TESTING'; ai.alertType = 'NO ALERT';
      warnings.push('Independent candle verification failed: ' + geminiCandleVerification.reasons.join(' '));
    }
    if(finalStatus==='CONFIRMED'){
      try{
        const tradesToday=await getTradesToday(symbol);
        if(tradesToday.length>=(settings.maxTradesPerDay||2)) warnings.push(`Max ${settings.maxTradesPerDay||2} trades today reached - Gemini signal kept, warning only`);
      }catch{}
    }
    let htfSRBlocked=false, htfSRBlockingZone=null, srWarning=null;
    try{
      const srZonesHTF=Array.isArray(ai.geminiSR)?ai.geminiSR:[];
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
      ...dataFeed, signalOrigin:'GEMINI', system:'GEMINI', status:finalStatus, validatedStatus:finalStatus, side, direction:side,
      entry:ai.entry??null, sl:ai.sl??null, tp1:ai.tp1??null, tp2:ai.tp2??null, rr:ai.rr??null,
      invalidation:ai.sl??ai.invalidation??null,
      score100:ai.score100??0, score:{total:ai.score100??0, grade:ai.grade||gradeFromScore100(ai.score100), label:ai.finalDecision||''}, grade:ai.grade||gradeFromScore100(ai.score100),
      scoreBreakdown:ai.scoreBreakdown||null, reasoningFor:ai.reasoningFor||null, reasoningAgainst:ai.reasoningAgainst||null, missingConditions:warnings,
      reactionZones:ai.reactionZones||[], reactionZoneCandidates:ai.reactionZoneCandidates||[], activeZone:ai.activeZone||null, signalType:ai.signalType||null,
      alertType: finalStatus === 'TESTING' && (ai.alertType === 'NO ALERT' || !ai.alertType) ? 'NO ALERT' : (ai.alertType||'NO ALERT'), alertReason:ai.alertReason||'',
      geminiMTF:ai.geminiMTF||null, geminiSMC:ai.geminiSMC||null, geminiSR:ai.geminiSR||null,
      brokerPrice:brokerPrice||null, staticSR, priceAction, reactionZone, regime, breakout,
      aiExplanation:ai.aiExplanation||'', finalDecision:ai.finalDecision||null, entryModel:ai.entryModel||null, contextualPlan:ai.contextualPlan||null,
      geminiEntryFar, geminiEntryDistPct, orderType, zoneSource:'GEMINI-TRADER',
      htfSRBlocked, htfSRBlockingZone, srWarning,
      probability:geminiProbability, minSignalProbability:MIN_SIGNAL_PROBABILITY, candleVerification:geminiCandleVerification,
      priceGap:brokerPrice?Math.abs(brokerPrice-livePrice):null,
      distanceFromEntryPct:ai.entry?(Math.abs(livePrice-ai.entry)/livePrice*100):null,
      confirmedAt:finalStatus==='CONFIRMED'?new Date().toISOString():null,
      lifecycle:'LIVE',
      source:ai.source||'gemini-independent-v7', geminiError:ai.geminiError||null, geminiModel:ai._usedModel||null,
      mtf:summarizeMTF(mtf),
    };
    finalResult.setupCategory=ai.setupCategory||ai.setup||ai.entryModel||null;
    finalResult.tp3 = ai.tp3 ?? ai.analyticalReport?.tp3 ?? null;
    finalResult.triggerConfirmed=!!ai.triggerConfirmed;
    finalResult.orderBlocks=ai.orderBlocks||ai.geminiSMC?.orderBlocks||[];
    finalResult.fvgs=ai.fvgs||ai.geminiSMC?.fvgs||[];
    try {
      const registry = await saveZoneRegistry(symbol, { timeframe: entryTf, candles, atr, categories: {
        SUPPORT_RESISTANCE: [...(staticSR?.weekly||[]), ...(staticSR?.daily||[]), ...(staticSR?.h1||[])],
        REACTION: [...(engineContext?.marketLocations?.reactionZones||[]), ...(ai.reactionZones||[])],
        ORDER_BLOCK: [...(engineContext?.orderBlocks||[]), ...finalResult.orderBlocks],
        FVG: [...(engineContext?.fvgs||[]), ...finalResult.fvgs],
      }});
      finalResult.zoneRegistry=registry;
      finalResult.persistentZones=Object.values(registry).flat();
    } catch (e) { console.warn(`[Zone registry] ${symbol}: ${e.message}`); }
    try {
      // Gemini's own 4H/1H zones are paired and locked independently of the SMC Engine.
      // No new Gemini request is made; this is a deterministic lifecycle update on the existing response.
      finalResult.geminiZonePair = await updateGeminiZonePair(symbol, { price: livePrice, zones: zoneEvidence.zones || [], candles: h4Candles });
      if (finalResult.geminiZonePair?.pair && fallbackEvidence.zones.length && missing4hSide) {
        const fallback = fallbackEvidence.zones.find(z => z.side === missing4hSide) || fallbackEvidence.zones[0];
        const slot = missing4hSide === 'BULLISH' ? 'bullish' : 'bearish';
        if (!finalResult.geminiZonePair.pair[slot]) finalResult.geminiZonePair = { ...finalResult.geminiZonePair, pair: { ...finalResult.geminiZonePair.pair, [slot]: { ...fallback, timeframe:'2H', tf:'2H', source:'2H_MISSING_SIDE_FALLBACK', dailyLocked:true } } };
      }
      // Persist a day-scoped copy of Gemini's independently validated 4H zone pair.
      // A browser refresh/restart restores this map instead of rediscovering levels.
      try {
        const dailyRecord = await saveDailyGeminiMarketMap(symbol, finalResult.geminiZonePair, {
          timeframe: '4H', source: 'analysis', zoneEvidenceAccepted: zoneEvidence.zones.length,
          zoneEvidenceRejected: zoneEvidence.rejected.length,
        });
        if (dailyRecord?.pair) finalResult.geminiZonePair = { ...finalResult.geminiZonePair, ...dailyRecord, pair: dailyRecord.pair, lockedForDay: true };
        finalResult.dailyGeminiMarketMap = dailyRecord;
      } catch (dailyMapError) { console.warn(`[Gemini daily map] ${symbol}: ${dailyMapError.message}`); }
      registerGeminiZoneSnapshot(symbol, finalResult.geminiZonePair, finalResult);
      // The pair may contain a previously validated, still-active locked side even
      // when this response did not propose a replacement. Keep the plan and chart
      // on the same authoritative pair rather than showing a zone while saying it
      // is unavailable. Never create a zone: only use the validated pair record.
      if (finalResult.contextualPlan && Array.isArray(finalResult.contextualPlan.scenarios)) {
        const locked = finalResult.geminiZonePair?.pair || {};
        finalResult.contextualPlan.scenarios = finalResult.contextualPlan.scenarios.map(sc => {
          const side = String(sc.side || '').toUpperCase();
          const zone = side === 'BUY' ? locked.bullish : side === 'SELL' ? locked.bearish : null;
          if (!zone || ['BROKEN','INVALIDATED','EXPIRED'].includes(String(zone.lifecycle || zone.status || '').toUpperCase())) return sc;
          const thesis = String(sc.thesis || '').replace(/No validated 4H (bullish demand|bearish supply) reaction zone is available\.?/ig, '').trim();
          return { ...sc, state: sc.state === 'UNAVAILABLE' ? 'CONDITIONAL' : sc.state, thesis,
            zone: { id: zone.id, type: side === 'BUY' ? 'BULLISH_REACTION' : 'BEARISH_REACTION', low: zone.low, high: zone.high, timeframe: '4H' },
            activationConditions: Array.isArray(sc.activationConditions) && sc.activationConditions.length ? sc.activationConditions : ['Price returns to this locked 4H reaction zone.', 'Wait for a completed lower-timeframe reaction and Gemini’s existing confirmation gates.'],
            zoneTimeframe: '4H', executionTimeframeNote: 'Lower-timeframe candles may refine confirmation only after price reaches this locked 4H reaction zone.' };
        });
      }
      finalResult.reactionZoneValidation = ai.reactionZoneValidation;
    } catch (e) { console.warn(`[Gemini zone pair] ${symbol}: ${e.message}`); }
    finalResult.analysisPrice = livePrice;
    finalResult.analysisAt = new Date().toISOString();
    finalResult.entryZone=buildEntryZone({...finalResult,entryZone:ai.entryZone||null});
    stripFakeLevels(finalResult);
    const hybridDecision = evaluateHybridTrade({ gemini: { ...finalResult, side }, engineIntelligence, livePrice, minRR: settings.minRR ?? 1 });
    if (finalResult.status === 'CONFIRMED' && !hybridDecision.technicalValidation.passed) {
      finalResult.status = 'TESTING';
      finalResult.validatedStatus = 'TESTING';
      hybridDecision.trader.status = 'TESTING';
      finalResult.alertType = 'NO ALERT';
      finalResult.missingConditions = [...(finalResult.missingConditions || []), ...hybridDecision.technicalValidation.issues];
    }
    hybridDecision.tradeManagement = ai.tradeManagement || { action: priorConfirmed ? 'HOLD' : 'NO_OPEN_TRADE', rationale: priorConfirmed ? 'No explicit Gemini management recommendation was returned; preserve the existing stop and do not increase risk.' : 'No open Gemini trade to manage.', brokerActionSubmitted: false };
    finalResult.tradeManagement = hybridDecision.tradeManagement;
    finalResult.hybridDecision = hybridDecision;
    finalResult.analyticalReport = buildGeminiFramework({ ...ai, ...finalResult, status: finalResult.status, validatedStatus: finalResult.validatedStatus }, { symbol, tf: entryTf, livePrice });
    await recordSystemEvaluation('GEMINI', { ...finalResult, symbol, tf:entryTf, livePrice });
    // INTEGRATED FIX: keep PRIOR_CONFIRMED in sync — CONFIRMED locks, INVALIDATED/EXPIRED clears.
    const {staticSR:_staticSR,priceAction:_priceAction,reactionZone:_reactionZone,regime:_regime,breakout:_breakout,srDaily:_srDaily,srWeekly:_srWeekly,srPrevious:_srPrevious,fvg:_fvg,orderBlockPA:_orderBlockPA,paStructure:_paStructure,paDisplacement:_paDisplacement,paSweepReversal:_paSweepReversal,...geminiOnly}=finalResult;
    if (!zoneConfirmationOnly && !zonePreparationMode) {
      if(finalResult.status==='CONFIRMED') setPriorConfirmed(symbol, entryTf, finalResult);
      else if(finalResult.status==='INVALIDATED'||finalResult.status==='EXPIRED') clearPriorConfirmed(symbol, entryTf);
    }
    if(finalResult.status==='CONFIRMED' && !zoneConfirmationOnly && !zonePreparationMode && reserveGeminiPublication(symbol, entryTf, finalResult, 'trade-ledger')) {
      try { await addTrade({...geminiOnly,id:`GEMINI-${symbol}-${finalResult.entry}-${Date.now()}`,signalOrigin:'GEMINI',rulesSnapshot:settings.rulesFrozen?settings.frozenRules:{minRR:settings.minRR,minScore:settings.minScore},mode:settings.mode}); }
      catch (error) { releaseGeminiPublication(symbol, entryTf, finalResult, 'trade-ledger'); throw error; }
    }
    // Publish lifecycle alerts from chart Gemini as well as confirmed trades.
    if(!zoneConfirmationOnly && !zonePreparationMode && ['CONFIRMED','TESTING','INVALIDATED'].includes(String(finalResult.status||'').toUpperCase())) {
      const telegramToggle = finalResult.status === 'CONFIRMED' ? 'alertOnConfirmed' : finalResult.status === 'TESTING' ? 'alertOnTesting' : 'alertOnInvalidated';
      if (settings.alertsEnabled !== false && settings[telegramToggle] !== false && reserveGeminiPublication(symbol, entryTf, finalResult, 'trade-telegram')) {
        try { await sendTradeAlert({...geminiOnly, status:finalResult.status, validatedStatus:finalResult.status, signalOrigin:'GEMINI', system:'GEMINI', livePrice}); }
        catch(e) { releaseGeminiPublication(symbol, entryTf, finalResult, 'trade-telegram'); console.warn('[GEMINI TELEGRAM]',e.message); }
      }
    }
    if (!zoneConfirmationOnly && !zonePreparationMode && reserveGeminiPublication(symbol, entryTf, finalResult, 'websocket-lifecycle')) broadcastAlert(finalResult,symbol);

    const geminiSystem={...geminiOnly,system:'GEMINI',signalOrigin:'GEMINI',tradeAuthority:true,role:'LEAD_TRADER'};
    if (!zoneConfirmationOnly) LATEST_GEMINI_BY_SYMBOL.set(symbol, { ...geminiSystem, updatedAt: Date.now() });
    const confluence = buildConfluence(engineSystem, geminiSystem);
    const out={
      ...finalResult, engineIntelligence, hybridDecision, engineReactionZones: [...engineIntelligence.bullishReactionZones, ...engineIntelligence.bearishReactionZones], zoneConfirmationOnly, zonePreparationMode, confirmationTf: zoneConfirmationOnly ? zoneConfirmationTf : confirmationTf, engineSignal: null, engineCandidateEvidence: zoneConfirmationOnly ? null : engineCandidateEvidence, confluence, systemResults:{ENGINE:engineSystem,GEMINI:geminiSystem}, systems:{engine:engineSystem,gemini:geminiSystem},
      geminiMTF: finalResult.geminiMTF, geminiSMC: finalResult.geminiSMC, geminiSR: finalResult.geminiSR,
      aiExplanation: finalResult.aiExplanation, finalDecision: finalResult.finalDecision,
      side, direction: side, source: finalResult.source, status: finalResult.status, validatedStatus: finalResult.status,
      entry: finalResult.entry, sl: finalResult.sl, tp1: finalResult.tp1, tp2: finalResult.tp2, rr: finalResult.rr,
      reactionZones: finalResult.reactionZones, geminiZonePair: finalResult.geminiZonePair || null, zoneRegistry:finalResult.zoneRegistry||null, persistentZones:finalResult.persistentZones||[], orderBlocks:finalResult.orderBlocks||[], fvgs:finalResult.fvgs||[], activeZone: finalResult.activeZone, entryZone: finalResult.entryZone,
      probability: finalResult.probability, priceGap: finalResult.priceGap, distanceFromEntryPct: finalResult.distanceFromEntryPct,
      brokerPrice: finalResult.brokerPrice, signalType: finalResult.signalType, alertType: finalResult.alertType, alertReason: finalResult.alertReason,
      score100: finalResult.score100, scoreBreakdown: finalResult.scoreBreakdown, lifecycle: finalResult.lifecycle,
      priceAction, staticSR, tf: entryTf, entryTf, setupTf, setupLabel: dataFeed.setupLabel, selectedTF: entryTf,
      geminiEntryFar, geminiEntryDistPct, orderType, htfSRBlocked, htfSRBlockingZone, srWarning, engineSignal,
    };
    if(out.status!=='CONFIRMED'&&out.status!=='TESTING'){ out.entry=null; out.sl=null; out.tp1=null; out.tp2=null; out.entryModel=null; }
    setCached(cacheKey,entryTf,out); res.json(out);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

let scannerCache = null;
let scannerCacheAt = 0;
let scannerInFlight = null;
let scannerCacheHydrated = false;
// Weekend crypto-only mode has its own cache and in-flight lock so requests
// cannot trigger duplicate Gemini analyses outside the normal six-symbol scan.
let weekendScannerCache = null;
let weekendScannerCacheAt = 0;
let weekendScannerInFlight = null;
const SCANNER_CACHE_TTL = 300000;
let backgroundScannerInFlight = null;

async function buildIndependentScannerResults({ cryptoOnly = false, includeGemini = true } = {}) {
  const settings=await getSettings(); const configured=(settings.symbols||SYMBOLS).map(normalizeSymbol); const symbols=cryptoOnly ? ['BTCUSD','ETHUSD'] : configured;
  const list=[];
  const diagnostics={symbolsScanned:0,bullishCandidates:0,bearishCandidates:0,geminiBullishCandidates:0,geminiBearishCandidates:0,geminiBuyConfirmed:0,geminiSellConfirmed:0,engineSubmitted:0,geminiSubmitted:0,engineRejected:0,geminiRejected:0,rejections:{}};
  const reject=(system,reason)=>{diagnostics[system==='ENGINE'?'engineRejected':'geminiRejected']++;const k=String(reason||'Unspecified').slice(0,110);diagnostics.rejections[k]=(diagnostics.rejections[k]||0)+1;};
  for (const s of symbols) {
    diagnostics.symbolsScanned++;
    // Preserve the independent Engine result if the later Gemini request fails.
    let engineFallbackSnapshot = null;
    try{
      const [h1,h4,d1,w1,m30]=await Promise.all([getCandles(s,'1H',120),getCandles(s,'4H',120),getCandles(s,'1D',80),getCandles(s,'1W',60),getCandles(s,'30m',160)]);
      const candles = h1;
      const candlePrice=Number(h1[h1.length-1]?.close);
      const wsPrice=getLatestPrice(s);
      const livePrice=Number.isFinite(wsPrice?.price) && Date.now()-wsPrice.time < 120000 ? wsPrice.price : (Number.isFinite(candlePrice) && candlePrice > 0 ? candlePrice : null);
      // Capture the price/time snapshot used for this scanner's independent Engine evaluation.
      const engineAnalysisPrice = livePrice;
      const engineAnalysisAt = new Date().toISOString();
      const atr=calcATR(h1,14);
      let staticSR=null; try{ staticSR=buildStaticSR({weekly:w1,daily:d1,h4:h4,h1:h1,currentPrice:livePrice}); }catch{}
      staticSR = await restoreAnalysisLocations(s, staticSR);
      if (hasSRLevels(staticSR)) await persistAnalysisLocations(s, staticSR, 'scanner');
      const isForexList = !['BTCUSD','ETHUSD'].includes(s);
      let priceAction=null; try{ priceAction=analyzePriceAction(m30,{isForex: isForexList, timeframe:'30m'}); }catch{}
      let eng=null, engHtf=null, engReaction=null, regime=null, breakout=null;
      const engineContext={livePrice,candles1H:h1,candles4H:h4,candles1D:d1,candles1W:w1,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[])]};
      try {
        // Match the independent-analysis evaluation order: derive the Engine's 4H
        // direction first, then pass that direction into its 1H scanner evaluation.
        if(typeof runSMCEngine==='function') {
          engHtf=runSMCEngine(h4,s,'Neutral','4H',engineContext);
          eng=runSMCEngine(h1,s,engHtf?.direction||'Neutral','1H',engineContext);
        }
        if(engHtf) engReaction=runReactionZoneEngine({price:livePrice,zones:engHtf?.marketLocations?.reactionZones || [],atr:engHtf?.atr || atr});
        regime=runRegimeEngine({candles1H:h1,candles4H:h4,candles1D:d1});
        breakout=runBreakoutEngine({candles:h1,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h1||[])]});
      } catch {}
      const engScore100 = Number(eng?.score?.total ?? 0);
      if (eng?.direction === 'Bullish') diagnostics.bullishCandidates++; else if (eng?.direction === 'Bearish') diagnostics.bearishCandidates++;
      // Scanner independently evaluates and publishes the engine's own trade candidate.
      try {
        const engSignal = engineCandidate(eng, s, '1H', livePrice, null, staticSR, engHtf?.direction || 'Neutral', m30);
        if (engSignal) { engSignal.analyticalReport = buildEngineFramework(eng, { symbol:s, tf:'1H', livePrice, status: engSignal ? 'CONFIRMED' : 'WAITING' }); diagnostics.engineSubmitted++; engSignal.tradeAuthority = false; engSignal.role = 'MARKET_INTELLIGENCE_ONLY'; } else reject('ENGINE', eng?.rejectionDiagnostics?.reason || eng?.reason || 'Candidate failed Engine validation gates');
      } catch (e) { console.warn('[ENGINE SCANNER]', e.message); }
      const confirmedEngineCandidate=engineCandidate(eng,s,'1H',livePrice,null,staticSR,engHtf?.direction||'Neutral',m30);
      const engineLifecycleStatus=deriveEngineScannerStatus(eng, confirmedEngineCandidate);
      const scannerEngineCandidateEvidence = confirmedEngineCandidate ? { status: confirmedEngineCandidate.status, side: confirmedEngineCandidate.side, entry: confirmedEngineCandidate.entry, sl: confirmedEngineCandidate.sl, tp1: confirmedEngineCandidate.tp1, tp2: confirmedEngineCandidate.tp2, rr: confirmedEngineCandidate.rr } : null;
      const scannerEngineSignal=confirmedEngineCandidate||{system:'ENGINE',signalOrigin:'ENGINE',symbol:s,status:engineLifecycleStatus,validatedStatus:engineLifecycleStatus,direction:eng?.direction||'Neutral',score100:engScore100,entry:null,sl:null,tp1:null,tp2:null,rr:null,reason:eng?.reason||'No candidate passed the Engine release gates; structural candidates remain under observation.',candidateModels:eng?.candidateModels||[],rejectionDiagnostics:eng?.rejectionDiagnostics||null,regime:eng?.regime||regime,breakout:eng?.breakout||breakout,htfMarketMap:eng?.htfMarketMap||null,lifecycleState:eng?.lifecycleState||'SCANNING',preparationState:eng?.preparationState||'WAITING',preparationDirection:eng?.preparationDirection||null,activeZone:eng?.activeZone||eng?.htfActiveZone||null,htfMarketMap:eng?.htfMarketMap||null};
      scannerEngineSignal.candidateEvidence = scannerEngineCandidateEvidence; scannerEngineSignal.tradeAuthority = false; scannerEngineSignal.role = 'MARKET_INTELLIGENCE_ONLY'; scannerEngineSignal.status = 'INTELLIGENCE_READY'; scannerEngineSignal.validatedStatus = 'INTELLIGENCE_READY'; scannerEngineSignal.entry = null; scannerEngineSignal.sl = null; scannerEngineSignal.tp1 = null; scannerEngineSignal.tp2 = null; scannerEngineSignal.rr = null;
      // Keep the independent Engine's 4H reaction map attached to its own result.
      // This map is informational; it never changes the Engine score or trade gates.
      scannerEngineSignal.analysisPrice = engineAnalysisPrice;
      scannerEngineSignal.analysisAt = engineAnalysisAt;
      scannerEngineSignal.smcEvidence = eng;
        const scannerEngineIntelligence = buildEngineIntelligence({ engineContext: eng, htfMap: engHtf?.htfMarketMap || eng?.htfMarketMap, livePrice, symbol:s, timeframe:'4H' });
      scannerEngineSignal.reactionZone = engReaction;
      scannerEngineSignal.reactionZones = engHtf?.marketLocations?.reactionZones || [];
      scannerEngineSignal.marketLocations = engHtf?.marketLocations || null;
      scannerEngineSignal.staticSR = { h4: engHtf?.marketLocations?.supportResistance || [] };
      scannerEngineSignal.engineAnalysisStatus = eng ? 'ANALYZED' : 'UNAVAILABLE';
      scannerEngineSignal.engineAnalysisTimeframe = '1H + 4H';
      scannerEngineSignal.analyticalReport = buildEngineFramework(eng || scannerEngineSignal, { symbol:s, tf:'1H', livePrice, status: scannerEngineSignal.validatedStatus || scannerEngineSignal.status });
      await recordSystemEvaluation('ENGINE', { ...scannerEngineSignal, symbol:s, tf:'1H', livePrice });
      engineFallbackSnapshot = scannerEngineSignal;
      if(!includeGemini || !settings.geminiEnabled){
        const independentConfirmed=engineCandidate(eng,s,'1H',livePrice,null,staticSR,engHtf?.direction||'Neutral',m30); const independentStatus=deriveEngineScannerStatus(eng,independentConfirmed); const independentEngine=independentConfirmed||{system:'ENGINE',signalOrigin:'ENGINE',symbol:s,status:independentStatus,validatedStatus:independentStatus,direction:eng?.direction||'Neutral',score100:engScore100,entry:null,sl:null,tp1:null,tp2:null,rr:null,candidateModels:eng?.candidateModels||[],rejectionDiagnostics:eng?.rejectionDiagnostics||null,regime:eng?.regime||regime,breakout:eng?.breakout||breakout,htfMarketMap:eng?.htfMarketMap||null,lifecycleState:eng?.lifecycleState||'SCANNING',preparationState:eng?.preparationState||'WAITING',preparationDirection:eng?.preparationDirection||null,activeZone:eng?.activeZone||eng?.htfActiveZone||null,htfMarketMap:eng?.htfMarketMap||null}; independentEngine.candidateEvidence=independentConfirmed?{status:independentConfirmed.status,side:independentConfirmed.side,entry:independentConfirmed.entry,sl:independentConfirmed.sl,tp1:independentConfirmed.tp1,tp2:independentConfirmed.tp2,rr:independentConfirmed.rr}:null; independentEngine.tradeAuthority=false; independentEngine.role='MARKET_INTELLIGENCE_ONLY'; independentEngine.status='INTELLIGENCE_READY'; independentEngine.validatedStatus='INTELLIGENCE_READY'; independentEngine.entry=null; independentEngine.sl=null; independentEngine.tp1=null; independentEngine.tp2=null; independentEngine.rr=null; independentEngine.analysisPrice=engineAnalysisPrice; independentEngine.analysisAt=engineAnalysisAt; independentEngine.smcEvidence=eng; independentEngine.reactionZone=engReaction; independentEngine.reactionZones=engHtf?.marketLocations?.reactionZones||[]; independentEngine.marketLocations=engHtf?.marketLocations||null; independentEngine.staticSR={h4:engHtf?.marketLocations?.supportResistance||[]}; independentEngine.engineAnalysisStatus=eng?'ANALYZED':'UNAVAILABLE'; independentEngine.engineAnalysisTimeframe='1H + 4H'; independentEngine.analyticalReport=buildEngineFramework(eng||independentEngine,{symbol:s,tf:'1H',livePrice,status:independentEngine.validatedStatus||independentEngine.status}); const cachedGemini = settings.geminiEnabled ? (LATEST_GEMINI_BY_SYMBOL.get(s) || null) : null; const offGemini = cachedGemini ? { ...cachedGemini, cacheAgeMs: Date.now() - Number(cachedGemini.updatedAt || Date.now()), analysisSource: 'LATEST_CHART_ANALYSIS' } : {system:'GEMINI',signalOrigin:'GEMINI',status:settings.geminiEnabled ? 'MONITORING' : 'OFF',validatedStatus:settings.geminiEnabled ? 'MONITORING' : 'OFF',score100:null,reason:settings.geminiEnabled ? 'Gemini runs independently from the Engine scanner.' : 'Gemini is disabled in settings.'}; list.push({symbol:s,price:livePrice,status:offGemini.status==='OFF'?'WAITING':offGemini.status,validatedStatus:offGemini.validatedStatus==='OFF'?'WAITING':offGemini.validatedStatus,lifecycle:'LIVE',systems:{engine:independentEngine,gemini:offGemini},systemResults:{ENGINE:independentEngine,GEMINI:offGemini},engineSignal:null,engineIntelligence:scannerEngineIntelligence,engineReactionZones:[...scannerEngineIntelligence.bullishReactionZones,...scannerEngineIntelligence.bearishReactionZones],hybridDecision:evaluateHybridTrade({gemini:offGemini,engineIntelligence:scannerEngineIntelligence,livePrice,minRR:settings.minRR??1}),confluence:buildConfluence(independentEngine,offGemini),staticSR,priceAction,regime,breakout,source:'v7-hybrid'});
      } else {
        // Daily market-map gate: once this instrument has a saved map for the
        // current UTC day, the multi-instrument scanner must not spend another
        // Gemini request rediscovering it. Live prices and Engine results above
        // continue updating normally; selected-chart analysis remains available.
        let existingDailyMap = null;
        try {
          existingDailyMap = await loadDailyGeminiMarketMap(s);
          if (existingDailyMap?.scanStatus === 'COMPLETE') {
            const breakCheck = await detectDailyMapBreak(s, h4, calcATR(h4, 14));
            existingDailyMap = breakCheck.map || existingDailyMap;
            if (breakCheck.invalidatedSides.length) console.info(`[Daily map] ${s} targeted reassessment: ${breakCheck.invalidatedSides.join(', ')} zone broken`);
          }
        } catch (e) { console.warn(`[Daily map gate] ${s}: ${e.message}`); }
        const hasBrokenSide = ['bullish','bearish'].some(side => ['BROKEN','INVALIDATED','EXPIRED'].includes(String(existingDailyMap?.pair?.[side]?.lifecycle || existingDailyMap?.pair?.[side]?.status || '').toUpperCase()));
        if (existingDailyMap?.scanStatus === 'COMPLETE' && !hasBrokenSide) {
          const cachedGemini = LATEST_GEMINI_BY_SYMBOL.get(s) || null;
          const mapOnlyGemini = cachedGemini
            ? { ...cachedGemini, cacheAgeMs: Date.now() - Number(cachedGemini.updatedAt || Date.now()), analysisSource: 'DAILY_MARKET_MAP_REUSE', dailyGeminiMarketMap: existingDailyMap }
            : { system:'GEMINI', signalOrigin:'GEMINI', status:'MONITORING', validatedStatus:'MONITORING', score100:null,
                reactionZones:[existingDailyMap.pair?.bullish, existingDailyMap.pair?.bearish].filter(Boolean),
                dailyGeminiMarketMap:existingDailyMap, reason:'Daily Gemini reaction zones restored; full multi-instrument rediscovery is suppressed for today.' };
          list.push({ symbol:s, price:livePrice, livePrice, status:deriveScannerStatus(scannerEngineSignal.status,mapOnlyGemini.status), validatedStatus:deriveScannerStatus(scannerEngineSignal.validatedStatus,mapOnlyGemini.validatedStatus), lifecycle:'LIVE',
            systems:{ENGINE:scannerEngineSignal,GEMINI:mapOnlyGemini}, systemResults:{ENGINE:scannerEngineSignal,GEMINI:mapOnlyGemini},
            engineSignal:null, engineIntelligence:scannerEngineIntelligence, engineReactionZones:[...scannerEngineIntelligence.bullishReactionZones,...scannerEngineIntelligence.bearishReactionZones], reactionZones:[existingDailyMap.pair?.bullish, existingDailyMap.pair?.bearish].filter(Boolean),
            geminiZonePair:existingDailyMap, dailyGeminiMarketMap:existingDailyMap, staticSR, priceAction, regime, breakout,
            source:'daily-gemini-market-map-reuse', geminiScanSkipped:true });
          continue;
        }
          const dataFeed={
          symbol:s,price:livePrice,livePrice,tf:'1H',entryTf:'1H',setupTf:'4H',candles:h1,staticSR,priceAction,engineIntelligence:scannerEngineIntelligence,
          fvg: priceAction?.fvg || null,
          orderBlockPA: priceAction?.orderBlock || null,
          paStructure: priceAction?.structure || null,
          paDisplacement: priceAction?.displacement || null,
          paSweepReversal: priceAction?.sweepReversal || null,
          reactionZone:runReactionZoneEngine({price:livePrice,zones:[...(staticSR?.daily||[]),...(staticSR?.weekly||[]),...(staticSR?.h1||[])],atr}), regime, breakout,
        };
        // INTEGRATED FIX: scanner also passes priorConfirmed (key s:1H), so its chart image can draw PRIOR_CONFIRMED too.
        const priorConfirmedScanner = PRIOR_CONFIRMED.get(priorKey(s, '1H')) || null;
        const geminiOptsScanner = {
          engineIntelligence: scannerEngineIntelligence,
          settings,
          candles: { '15m': [], '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
          livePrice,
          geminiKeyPurpose: 'scanner',
          priorConfirmed: priorConfirmedScanner,
          lockedDailyZones: existingDailyMap?.pair ? [existingDailyMap.pair.bullish, existingDailyMap.pair.bearish].filter(zone => zone && !['BROKEN','INVALIDATED','EXPIRED'].includes(String(zone.lifecycle || zone.status || '').toUpperCase())) : [],
          dailyZoneMapExists: !!existingDailyMap,
          geminiTriggerReason: 'MULTI_INSTRUMENT_SCANNER_REFRESH',
          targetedZoneSide: ['bullish','bearish'].find(side => ['BROKEN','INVALIDATED','EXPIRED'].includes(String(existingDailyMap?.pair?.[side]?.lifecycle || existingDailyMap?.pair?.[side]?.status || '').toUpperCase())) || null,
        };
        const brokenSignature = ['bullish','bearish'].filter(side => ['BROKEN','INVALIDATED','EXPIRED'].includes(String(existingDailyMap?.pair?.[side]?.lifecycle || existingDailyMap?.pair?.[side]?.status || '').toUpperCase())).join(',');
        const cachedScanner = GEMINI_SCANNER_RESULTS.get(s);
        const marketFingerprint = scannerMarketFingerprint(m30, h1, h4);
        const scannerCacheKey = `${s}|${brokenSignature}|${marketFingerprint}`;
        const cacheIsUsable = cachedScanner
          && cachedScanner.brokenSignature === brokenSignature
          && cachedScanner.marketFingerprint === marketFingerprint
          && Date.now() - cachedScanner.cachedAt < GEMINI_SCANNER_REUSE_MS;
        const geminiAnalysisPrice = livePrice;
        const geminiAnalysisAt = new Date().toISOString();
        let ai;
        if (cacheIsUsable) {
          ai = { ...cachedScanner.result, scannerCacheReuse: true, scannerCacheAgeMs: Date.now() - cachedScanner.cachedAt };
          console.info(`[Gemini scanner reuse] ${s}: reused same closed-candle state from ${Math.round(ai.scannerCacheAgeMs / 1000)}s ago; brokenSide=${brokenSignature || 'none'}`);
        } else if (GEMINI_SCANNER_INFLIGHT.has(scannerCacheKey)) {
          ai = { ...(await GEMINI_SCANNER_INFLIGHT.get(scannerCacheKey)), scannerInflightReuse: true };
          console.info(`[Gemini scanner inflight reuse] ${s}: joined existing request; trigger=MULTI_INSTRUMENT_SCANNER_REFRESH`);
        } else {
          diagnostics.geminiSubmitted++;
          const scannerPromise = interpretWithGemini({...dataFeed,system:'GEMINI',signalOrigin:'GEMINI'}, geminiOptsScanner);
          GEMINI_SCANNER_INFLIGHT.set(scannerCacheKey, scannerPromise);
          try {
            ai = await scannerPromise;
            if (ai && typeof ai === 'object' && !ai.geminiError && ai.validatedStatus !== 'UNAVAILABLE') {
              GEMINI_SCANNER_RESULTS.set(s, { result: { ...ai }, cachedAt: Date.now(), brokenSignature, marketFingerprint });
            }
          } finally {
            if (GEMINI_SCANNER_INFLIGHT.get(scannerCacheKey) === scannerPromise) GEMINI_SCANNER_INFLIGHT.delete(scannerCacheKey);
          }
          if (ai && typeof ai === 'object') {
            ai.analysisPrice = geminiAnalysisPrice;
            ai.analysisAt = geminiAnalysisAt;
          }
        }
        if (ai && typeof ai === 'object' && !ai.analysisAt) {
          ai.analysisPrice = geminiAnalysisPrice;
          ai.analysisAt = geminiAnalysisAt;
        }
        if(!ai || ai.geminiError || ai.validatedStatus==='UNAVAILABLE'){
          const restoredMap = existingDailyMap?.pair ? existingDailyMap : await loadDailyGeminiMarketMap(s).catch(()=>null);
          const geminiUnavailable={system:'GEMINI',signalOrigin:'GEMINI',analysisPrice:geminiAnalysisPrice,analysisAt:geminiAnalysisAt,status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',score100:null,reason:ai?.geminiError||'Gemini unavailable',geminiZonePair:restoredMap?.pair ? {pair:restoredMap.pair,locked:true,lockedForDay:true,status:'RESTORED DAILY MAP — GEMINI TEMPORARILY UNAVAILABLE'} : null,reactionZones:restoredMap?.pair ? [restoredMap.pair.bullish,restoredMap.pair.bearish].filter(Boolean) : []};
          await recordSystemEvaluation('GEMINI',{...geminiUnavailable,symbol:s,tf:'1H',livePrice});
          list.push({symbol:s,price:livePrice,status:deriveScannerStatus(scannerEngineSignal.status,geminiUnavailable.status),validatedStatus:deriveScannerStatus(scannerEngineSignal.validatedStatus,geminiUnavailable.validatedStatus),lifecycle:'LIVE',systems:{engine:scannerEngineSignal,gemini:geminiUnavailable},systemResults:{ENGINE:scannerEngineSignal,GEMINI:geminiUnavailable},engineSignal:null,engineIntelligence:scannerEngineIntelligence,engineReactionZones:[...scannerEngineIntelligence.bullishReactionZones,...scannerEngineIntelligence.bearishReactionZones],geminiZonePair:geminiUnavailable.geminiZonePair,reactionZones:geminiUnavailable.reactionZones,staticSR,priceAction,regime,breakout,source:'v7-hybrid',geminiError:ai?.geminiError});
        } else {
          // Persist the first validated 4H zone pair discovered by the daily
          // instrument scan. Existing maps are never overwritten by this path.
          try {
            const evidence = validateReactionZoneEvidence(ai.reactionZones || [], h4);
            const discoveredPair = await updateGeminiZonePair(s, { price:livePrice, zones:evidence.zones, candles:h4 });
            if (discoveredPair?.pair) {
              const dailyRecord = await saveDailyGeminiMarketMap(s, discoveredPair, {
                timeframe:'4H', source:'daily-multi-instrument-scan',
                zoneEvidenceAccepted:evidence.zones.length, zoneEvidenceRejected:evidence.rejected.length,
              });
              ai.geminiZonePair = dailyRecord || discoveredPair;
              ai.reactionZoneValidation = { accepted:evidence.zones.length, rejected:evidence.rejected.length };
            }
          } catch (dailySaveError) { console.warn(`[Daily Gemini scan save] ${s}: ${dailySaveError.message}`); }
          const side=toSide(ai.side||ai.direction);
          const setupCandidates = Array.isArray(ai.setupCandidates) ? ai.setupCandidates : [];
          const hasBuyCandidate = side === 'BUY' || setupCandidates.some(c => toSide(c.side) === 'BUY' && !['NO_TRADE','INVALIDATED'].includes(String(c.state || '').toUpperCase()));
          const hasSellCandidate = side === 'SELL' || setupCandidates.some(c => toSide(c.side) === 'SELL' && !['NO_TRADE','INVALIDATED'].includes(String(c.state || '').toUpperCase()));
          if (hasBuyCandidate) diagnostics.geminiBullishCandidates++;
          if (hasSellCandidate) diagnostics.geminiBearishCandidates++;
          if (side === 'BUY' || side === 'SELL') { /* directional AI candidate received */ } else reject('GEMINI', 'Gemini returned no valid primary direction');
          const activeStatus=String(ai.activeZone?.status||'').toUpperCase();
          const hasLocationReaction=ai.reactionConfirmed===true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeStatus);
          const scannerProbability = calcProbability({ symbol:s, score100:ai.score100, livePrice, side, entry:ai.entry, sl:ai.sl, tp1:ai.tp1, rr:ai.rr, activeZone:ai.activeZone, entryZone:ai.entryZone, displacement:ai.displacement, htfAligned:ai.htfAligned });
          let aiStatus = (ai.validatedStatus === 'CONFIRMED' && (!hasLocationReaction || isHalfSignal({ validatedStatus: 'CONFIRMED', entry: ai.entry, sl: ai.sl, tp1: ai.tp1 }))) ? 'TESTING' : ai.validatedStatus;
          // Do not gate scanner publication on an uncalibrated score-derived probability.
          const scannerCandleVerification = verifySetupWithCandles({ analysis: { ...ai, side }, candles: m30, livePrice, symbol: s });
          if (aiStatus === 'CONFIRMED' && !scannerCandleVerification.passed) aiStatus = 'TESTING';
          const scannerHybridDecision = evaluateHybridTrade({ gemini: { ...ai, side, status: aiStatus, validatedStatus: aiStatus }, engineIntelligence: scannerEngineIntelligence, livePrice, minRR: settings.minRR ?? 1 });
          if (aiStatus === 'CONFIRMED' && !scannerHybridDecision.technicalValidation.passed) { aiStatus = 'TESTING'; scannerHybridDecision.trader.status = 'TESTING'; ai.missingConditions = [...(ai.missingConditions || []), ...scannerHybridDecision.technicalValidation.issues]; }
          scannerHybridDecision.tradeManagement = ai.tradeManagement || { action: priorConfirmedScanner ? 'HOLD' : 'NO_OPEN_TRADE', rationale: priorConfirmedScanner ? 'No explicit management instruction returned; preserve current stop and risk.' : 'No open Gemini trade to manage.', brokerActionSubmitted: false };
          if (aiStatus !== 'CONFIRMED') reject('GEMINI', ai.rejectionReason || ai.reason || `Gemini status: ${aiStatus}`);
          await recordSystemEvaluation('GEMINI', { ...ai, probability:scannerProbability, minSignalProbability:MIN_SIGNAL_PROBABILITY, symbol:s, tf:'1H', livePrice, status:aiStatus, validatedStatus:aiStatus });
          const farList = entryFarCheck(side, ai.entry, livePrice, s);
          const geminiReport = buildGeminiFramework({ ...ai, status: aiStatus, validatedStatus: aiStatus }, { symbol:s, tf:'1H', livePrice });
          const confluence = buildConfluence(scannerEngineSignal, { ...ai, status:aiStatus, validatedStatus:aiStatus });
          // INTEGRATED FIX: scanner keeps PRIOR_CONFIRMED in sync too.
          if (aiStatus === 'CONFIRMED') setPriorConfirmed(s, '1H', { ...ai, side, direction: side, status: 'CONFIRMED', validatedStatus: 'CONFIRMED' });
          else if (aiStatus === 'INVALIDATED' || aiStatus === 'EXPIRED') clearPriorConfirmed(s, '1H');
          list.push({
            symbol:s,price:livePrice,livePrice,status:aiStatus,validatedStatus:aiStatus,
            lifecycle:'LIVE',
            analysisPrice:geminiAnalysisPrice,analysisAt:geminiAnalysisAt,
            score100:ai.score100??0,scoreBreakdown:ai.scoreBreakdown||null,
            score:{total:ai.score100??0,grade:ai.grade||'C',label:ai.finalDecision||''},
            grade:ai.grade||'C',direction:side,side,
            rr:ai.rr??null,
            entryModel:ai.entryModel||null,entry:ai.entry??null,sl:ai.sl??null,tp1:ai.tp1??null,tp2:ai.tp2??null,
            entryZone:buildEntryZone({...ai,entryZone:ai.entryZone||null,activeZone:ai.activeZone||null}),
            probability:scannerProbability,minSignalProbability:MIN_SIGNAL_PROBABILITY,candleVerification:scannerCandleVerification,
            directionalAudit: ai.directionalAudit || null, setupCandidates, marketLocationAnalysis:ai.marketLocationAnalysis||null, missingConditions:ai.missingConditions||[], structuralFailures:ai.structuralFailures||[], independentEvidence:ai.independentEvidence||[], priceActionEvidence:ai.priceActionEvidence||[],
            reactionZones:ai.reactionZones||[],activeZone:ai.activeZone||null, zoneSource:'GEMINI-TRADER', engineIntelligence:scannerEngineIntelligence, engineReactionZones:[...scannerEngineIntelligence.bullishReactionZones,...scannerEngineIntelligence.bearishReactionZones], hybridDecision:scannerHybridDecision, tradeManagement:scannerHybridDecision.tradeManagement,
            signalType:ai.signalType||null,alertType:ai.alertType||'NO ALERT',alertReason:ai.alertReason||'',
            finalDecision:ai.finalDecision||null,aiExplanation:ai.aiExplanation||'',source:ai.source||'gemini-independent-v7',
            geminiMTF:ai.geminiMTF||null,geminiSMC:ai.geminiSMC||null,geminiSR:ai.geminiSR||null,mtf:ai.geminiMTF||null,
            staticSR,priceAction,system:'GEMINI',signalOrigin:'GEMINI',systems:{engine:scannerEngineSignal,gemini:{system:'GEMINI',tradeAuthority:true,role:'LEAD_TRADER',signalOrigin:'GEMINI',analysisPrice:geminiAnalysisPrice,analysisAt:geminiAnalysisAt,status:aiStatus,validatedStatus:aiStatus,side,entry:ai.entry??null,sl:ai.sl??null,tp1:ai.tp1??null,tp2:ai.tp2??null,rr:ai.rr??null,score100:ai.score100??0,reason:ai.aiExplanation||'',directionalAudit:ai.directionalAudit||null,setupCandidates,contextualPlan:ai.contextualPlan||null,scoreBreakdown:ai.scoreBreakdown||{},missingConditions:ai.missingConditions||[],independentEvidence:ai.independentEvidence||[],priceActionEvidence:ai.priceActionEvidence||[],structuralFailures:ai.structuralFailures||[],analyticalReport:geminiReport,marketLocationAnalysis:ai.marketLocationAnalysis||null}},systemResults:{ENGINE:scannerEngineSignal,GEMINI:{system:'GEMINI',signalOrigin:'GEMINI',analysisPrice:geminiAnalysisPrice,analysisAt:geminiAnalysisAt,status:aiStatus,validatedStatus:aiStatus,side,entry:ai.entry??null,sl:ai.sl??null,tp1:ai.tp1??null,tp2:ai.tp2??null,rr:ai.rr??null,score100:ai.score100??0,reason:ai.aiExplanation||'',directionalAudit:ai.directionalAudit||null,setupCandidates,contextualPlan:ai.contextualPlan||null,scoreBreakdown:ai.scoreBreakdown||{},missingConditions:ai.missingConditions||[],independentEvidence:ai.independentEvidence||[],priceActionEvidence:ai.priceActionEvidence||[],structuralFailures:ai.structuralFailures||[],analyticalReport:geminiReport,marketLocationAnalysis:ai.marketLocationAnalysis||null}},engineSignal:null,engineCandidateEvidence:scannerEngineCandidateEvidence,confluence,analyticalReport:geminiReport,hybridDecision:scannerHybridDecision,
            orderType: farList.orderType, geminiEntryFar: farList.far, geminiEntryDistPct: farList.distPct,
          });
          if (aiStatus === 'CONFIRMED') {
            if (side === 'BUY') diagnostics.geminiBuyConfirmed++;
            if (side === 'SELL') diagnostics.geminiSellConfirmed++;
            const geminiTrade = { ...ai, probability:scannerProbability, minSignalProbability:MIN_SIGNAL_PROBABILITY, id:`GEMINI-${s}-${ai.entry}-${Date.now()}`,  symbol:s, tf:'1H', entryTf:'1H', side, direction:side, status:'CONFIRMED', validatedStatus:'CONFIRMED', signalOrigin:'GEMINI', system:'GEMINI', livePrice, price:livePrice };
            try { await addTrade(geminiTrade); } catch(e) { console.warn('[GEMINI SCANNER HISTORY]',e.message); }
            try { await sendTradeAlert(geminiTrade); } catch(e) { console.warn('[GEMINI SCANNER TELEGRAM]',e.message); }
            try { globalThis.__broadcastAlert?.({...geminiTrade,type:'alert',newStatus:'CONFIRMED',prevStatus:'FIRST_SEEN',time:Date.now()}); } catch {}
          } else if (aiStatus === 'TESTING' || aiStatus === 'INVALIDATED') {
            const lifecycleAlert = { ...ai, probability:scannerProbability, minSignalProbability:MIN_SIGNAL_PROBABILITY, symbol:s, tf:'1H', entryTf:'1H', side, direction:side, status:aiStatus, validatedStatus:aiStatus, signalOrigin:'GEMINI', system:'GEMINI', livePrice, price:livePrice };
            const telegramToggle = aiStatus === 'TESTING' ? 'alertOnTesting' : 'alertOnInvalidated';
            if (settings.alertsEnabled !== false && settings[telegramToggle] !== false && reserveGeminiPublication(s, '1H', lifecycleAlert, 'trade-telegram')) {
              try { await sendTradeAlert(lifecycleAlert); } catch(e) { releaseGeminiPublication(s, '1H', lifecycleAlert, 'trade-telegram'); console.warn(`[GEMINI SCANNER TELEGRAM] ${aiStatus}`,e.message); }
            }
            try { globalThis.__broadcastAlert?.({...lifecycleAlert,type:'alert',newStatus:aiStatus,prevStatus:'FIRST_SEEN',time:Date.now()}); } catch {}
          }
        }
      }
    }catch(e){
      const engineResult = engineFallbackSnapshot || {system:'ENGINE',signalOrigin:'ENGINE',symbol:s,status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',score100:null,reason:'Engine market-data or calculation stage failed before an independent result was produced.',engineAnalysisStatus:'UNAVAILABLE'};
      const restoredMap = await loadDailyGeminiMarketMap(s).catch(()=>null);
      const geminiResult = {system:'GEMINI',signalOrigin:'GEMINI',symbol:s,status:'UNAVAILABLE',validatedStatus:'UNAVAILABLE',score100:null,reason:e.message || 'Gemini analysis failed.',geminiZonePair:restoredMap?.pair ? {pair:restoredMap.pair,locked:true,lockedForDay:true,status:'RESTORED DAILY MAP — GEMINI TEMPORARILY UNAVAILABLE'} : null,reactionZones:restoredMap?.pair ? [restoredMap.pair.bullish,restoredMap.pair.bearish].filter(Boolean) : []};
      // A Gemini quota/API failure must never overwrite an Engine result that
      // has already completed. Keep the two systems independently observable.
      const preservedEngineStatus=engineFallbackSnapshot?.status||'WAITING'; list.push({symbol:s,price:engineFallbackSnapshot?.livePrice ?? null,status:deriveScannerStatus(preservedEngineStatus,'UNAVAILABLE'),validatedStatus:deriveScannerStatus(engineFallbackSnapshot?.validatedStatus||preservedEngineStatus,'UNAVAILABLE'),lifecycle:'LIVE',systems:{engine:engineResult,gemini:geminiResult},systemResults:{ENGINE:engineResult,GEMINI:geminiResult},engineSignal:engineResult,geminiZonePair:geminiResult.geminiZonePair,reactionZones:geminiResult.reactionZones,source:'v7-hybrid',geminiError:e.message});
    }
  }
  list.sort((a,b)=>{ const rank={CONFIRMED:0,TESTING:1,WAITING:2,INVALIDATED:3,NO_TRADE:4}; if(rank[a.status]!==rank[b.status]) return rank[a.status]-rank[b.status]; if((b.score100??0)!==(a.score100??0)) return (b.score100??0)-(a.score100??0); return (b.rr||0)-(a.rr||0); });
  const output=list.slice(0,20);
  return output.map(row=>({...row,scannerDiagnostics:diagnostics}));
}

// Backend-owned SMC Engine-only scheduled scan. Gemini runs on its own chart/event
// cadence and is never invoked by this slower Engine scheduler.
export async function runBackgroundScannerTick({ getLockdownState } = {}) {
  if (backgroundScannerInFlight) return backgroundScannerInFlight;
  let state = { locked: true };
  try { state = typeof getLockdownState === 'function' ? await getLockdownState() : { locked: false }; }
  catch (error) { console.error('[Background scanner] Lockdown check failed; restricting tick to BTC/ETH:', error.message); }
  const cryptoOnly = !!state.locked;
  const existing = cryptoOnly ? weekendScannerInFlight : scannerInFlight;
  if (existing) return existing;
  const job = (async () => {
    console.info(`[Background scanner] Starting ${cryptoOnly ? 'BTCUSD, ETHUSD only (lockdown)' : 'configured markets'} scan`);
    const result = await buildIndependentScannerResults({ cryptoOnly, includeGemini: false });
    const stampedAt = Date.now();
    if (cryptoOnly) {
      weekendScannerCache = result;
      weekendScannerCacheAt = stampedAt;
    } else {
      scannerCache = result;
      scannerCacheAt = stampedAt;
      try { await saveScanner({ data: result, timestamp: stampedAt }); }
      catch (error) { console.error('[Background scanner] Cache persistence failed:', error.message); }
    }
    console.info(`[Background scanner] Completed ${result.length} market rows`);
    return result;
  })();
  backgroundScannerInFlight = job;
  if (cryptoOnly) weekendScannerInFlight = job; else scannerInFlight = job;
  try { return await job; }
  finally {
    if (backgroundScannerInFlight === job) backgroundScannerInFlight = null;
    if (cryptoOnly && weekendScannerInFlight === job) weekendScannerInFlight = null;
    if (!cryptoOnly && scannerInFlight === job) scannerInFlight = null;
  }
}

router.get('/', async (req,res)=>{
  const force = req.query.force === 'true';
  if (req.weekendCryptoOnly) {
    if (!force && weekendScannerCache && Date.now() - weekendScannerCacheAt < SCANNER_CACHE_TTL) {
      return res.json(weekendScannerCache);
    }
    if (weekendScannerInFlight) {
      try { return res.json(await weekendScannerInFlight); }
      catch (e) { console.error('[WEEKEND CRYPTO SCANNER IN-FLIGHT]', e); }
    }
    const weekendJob = buildIndependentScannerResults({ cryptoOnly: true });
    weekendScannerInFlight = weekendJob;
    try {
      const cryptoResults = await weekendJob;
      weekendScannerCache = cryptoResults;
      weekendScannerCacheAt = Date.now();
      return res.json(cryptoResults);
    } catch (e) {
      console.error('[WEEKEND CRYPTO SCANNER]', e);
      return res.status(500).json({ error: e.message });
    } finally {
      if (weekendScannerInFlight === weekendJob) weekendScannerInFlight = null;
    }
  }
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
  if (!force && scannerCache && Date.now()-scannerCacheAt < SCANNER_CACHE_TTL) return res.json(scannerCache);
  if (scannerInFlight) { try { return res.json(await scannerInFlight); } catch {} }
  const job = buildIndependentScannerResults();
  scannerInFlight = job;
  try { const result = await job; scannerCache=result; scannerCacheAt=Date.now(); try { await saveScanner({ data: result, timestamp: scannerCacheAt }); } catch (persistError) { console.error('[Scanner persistence]', persistError.message); } return res.json(result); }
  catch(e) { console.error('[V7 SCANNER]',e); return res.status(500).json({error:e.message}); }
  finally { if (scannerInFlight === job) scannerInFlight=null; }
});
export default router;
