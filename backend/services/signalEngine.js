import { normalizeMinRR } from './riskRewardPolicy.js';
import { getCandles, lastClosedCandle } from './marketData.js';
import { decimalsFor } from './telegram.js';
import { interpretWithGemini, confirmationTfFor } from './gemini.js';
import { getSettings } from './settings.js';
import { verifySetupWithCandles } from './candleVerification.js';
import { updateLifecycle } from './signalLifecycle.js';
import { buildStaticSR } from '../engine/srLevels.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { buildMarketLocations } from '../engine/marketLocations.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { calcATR as calcATREngine } from '../engine/zones.js';
import * as EngineModule from '../engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;

function gradeFromScore100(s) {
  const n = Number(s ?? 0);
  if (n >= 90) return 'A+';
  if (n >= 75) return 'A';
  if (n >= 60) return 'B';
  return 'C';
}

// UPGRADED v4.6: TF is now real, not hardcoded to 1H.
// Entry TF = tf passed in. Setup TF = one step above entry TF. Confirmation TF = one step below entry TF (from gemini.js).
// 1H entry -> setup 4H, confirm 30M | 4H entry -> setup 1D, confirm 1H | 1D entry -> setup 1W, confirm 4H | 1W entry -> setup 1W, confirm 1D
function normalizeTf(tf) {
  const t = String(tf || '1H').toUpperCase().trim();
  if (['1W', '1D', '4H', '1H'].includes(t)) return t;
  if (t === '1H' || t === '60M' || t === '60') return '1H';
  if (t === '4H' || t === '240M' || t === '240') return '4H';
  if (t === '1D' || t === 'D' || t === 'DAILY') return '1D';
  if (t === '1W' || t === 'W' || t === 'WEEKLY') return '1W';
  return '1H';
}
function setupTfFor(entryTf) {
  const map = { '1H': '4H', '4H': '1D', '1D': '1W', '1W': '1W' };
  return map[entryTf] || '4H';
}
function tfToCandlesKey(tf) {
  const map = { '1W': '1W', '1D': '1D', '4H': '4H', '1H': '1H', '30M': '30m' };
  return map[tf] || '1H';
}
function directionFromSide(side) {
  const s = toSide(side);
  if (s === 'BUY') return 'Bullish';
  if (s === 'SELL') return 'Bearish';
  return 'Neutral';
}

export function keyFor(purpose) {
  // Keep automated scanner traffic isolated from every interactive/non-scanner Gemini operation.
  // Legacy fallbacks preserve existing deployments until both dedicated keys are configured.
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_ANALYSIS || process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
}
function isQuotaError(e) {
  const msg = (e?.message || String(e)).toLowerCase();
  if (msg.includes('broken json') || msg.includes('expected double-quoted') || msg.includes('unexpected token')) return false;
  return msg.includes('429') || msg.includes('503') || msg.includes('500') || msg.includes('overloaded') || msg.includes('high demand') || msg.includes('unavailable') || msg.includes('quota') || msg.includes('exceeded') || msg.includes('rate limit') || msg.includes('resource exhausted') || msg.includes('404') || msg.includes('not found') || msg.includes('no longer available');
}
function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}

export function getOrderType(side, entry, live) {
  if (!Number.isFinite(Number(entry)) || !Number.isFinite(Number(live))) return 'MARKET';
  const diffPct = (Number(entry) - Number(live)) / Number(live);
  if (Math.abs(diffPct) < 0.0005) return 'MARKET';
  const s = toSide(side);
  if (s === 'BUY' && Number(entry) > Number(live)) return 'BUY STOP';
  if (s === 'BUY' && Number(entry) < Number(live)) return 'BUY LIMIT';
  if (s === 'SELL' && Number(entry) < Number(live)) return 'SELL STOP';
  if (s === 'SELL' && Number(entry) > Number(live)) return 'SELL LIMIT';
  return 'MARKET';
}
export function maxEntryDistFor(orderType, symbol) {
  const isCrypto = ['BTCUSD', 'ETHUSD'].includes(String(symbol || '').toUpperCase());
  if (orderType === 'BUY STOP' || orderType === 'SELL STOP') return isCrypto ? 0.03 : 0.015;
  if (orderType === 'BUY LIMIT' || orderType === 'SELL LIMIT') return isCrypto ? 0.015 : 0.008;
  return isCrypto ? 0.01 : 0.005;
}
export function hardMaxEntryDistFor(symbol) {
  const isCrypto = ['BTCUSD', 'ETHUSD'].includes(String(symbol || '').toUpperCase());
  return isCrypto ? 0.05 : 0.02;
}

function calcATR(candles, period = 14) {
  const closed = (candles || []).filter(c => c?.complete !== false);
  if (!closed.length) return 0;
  let trSum = 0, count = 0;
  for (let i = Math.max(1, closed.length - period); i < closed.length; i++) {
    const h = closed[i].high, l = closed[i].low, pc = closed[i - 1].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); count++;
  }
  return count ? trSum / count : 0;
}
function parseSMC(geminiSMC) {
  const byTitle = {};
  if (Array.isArray(geminiSMC)) geminiSMC.forEach(s => { if (s?.title) byTitle[s.title] = s.items || []; });
  else if (geminiSMC && typeof geminiSMC === 'object') {
    if (geminiSMC.liquidity) byTitle['Liquidity'] = [{ label: geminiSMC.liquidity.swept || geminiSMC.liquidity.label || '', ok: !!geminiSMC.liquidity.liquiditySwept }];
    if (geminiSMC.structure) byTitle['Market Structure'] = [{ label: geminiSMC.structure.type || geminiSMC.structure, ok: true }];
  }
  return byTitle;
}

function validateGeminiNumbers(ai, currentPrice, sym, minRR) {
  const failures = [];
  const side = toSide(ai.side || ai.direction || ai.finalDecision);
  const entry = Number(ai.entry), sl = Number(ai.sl), tp1 = Number(ai.tp1), tp2 = Number(ai.tp2);
  const live = Number(currentPrice);

  if (!side) failures.push('No side / direction from Gemini');
  if (!Number.isFinite(entry) || !Number.isFinite(sl) || !Number.isFinite(tp1)) {
    failures.push('Missing entry / SL / TP1 — cannot CONFIRM without full levels');
  } else {
    if (entry === sl) failures.push('Entry == SL — zero risk, invalid');
    if (side === 'BUY') {
      if (!(sl < entry)) failures.push(`BUY invalid: SL ${sl} must be BELOW entry ${entry}`);
      if (!(tp1 > entry)) failures.push(`BUY invalid: TP1 ${tp1} must be ABOVE entry ${entry}`);
      if (Number.isFinite(tp2) && tp2 && !(tp2 > tp1)) failures.push(`BUY invalid: TP2 ${tp2} must be ABOVE TP1 ${tp1}`);
    }
    if (side === 'SELL') {
      if (!(sl > entry)) failures.push(`SELL invalid: SL ${sl} must be ABOVE entry ${entry}`);
      if (!(tp1 < entry)) failures.push(`SELL invalid: TP1 ${tp1} must be BELOW entry ${entry}`);
      if (Number.isFinite(tp2) && tp2 && !(tp2 < tp1)) failures.push(`SELL invalid: TP2 ${tp2} must be BELOW TP1 ${tp1}`);
    }
    const rr = Math.abs(tp1 - entry) / Math.abs(entry - sl);
    if (!(Number.isFinite(rr) && rr > 1 && rr >= minRR)) failures.push(`RR ${Number.isFinite(rr) ? rr.toFixed(4) : 'unavailable'}R must be > 1R and meet minRR ${minRR} — not a valid setup`);
    if (Number.isFinite(rr) && rr > 10) failures.push(`RR ${rr.toFixed(4)}R unrealistic — Gemini hallucinated TP`);
    if (Number.isFinite(live) && Math.abs(live - sl) / live < 0.003) failures.push(`SL already at price: live ${live} is within 0.3% of SL ${sl}`);
    if (Number.isFinite(live)) {
      const distPct = Math.abs(entry - live) / live;
      const orderType = ai.orderType || getOrderType(side, entry, live);
      const softMax = maxEntryDistFor(orderType, sym);
      const hardMax = hardMaxEntryDistFor(sym);
      if (distPct > hardMax) failures.push(`ENTRY HALLUCINATED: ${orderType} entry ${entry} is ${(distPct * 100).toFixed(2)}% from live ${live} — stale / fake level`);
      else if (distPct > softMax) failures.push(`ENTRY FAR: ${orderType} entry ${entry} is ${(distPct * 100).toFixed(2)}% from live ${live} — max for ${orderType} is ${(softMax * 100).toFixed(1)}% — wait, do not chase`);
    }
  }
  return failures;
}

function buildIndependentEngineResult({ symbol, tf, engine, htfBias, livePrice, brokerPrice, candles, settings }) {
  const side = toSide(engine?.direction);
  const entry = Number(engine?.entry), sl = Number(engine?.sl), tp1 = Number(engine?.tp1);
  const rr = Number(engine?.rr || 0);
  const score100 = Number(engine?.score?.total ?? engine?.score100 ?? 0);
  const riskRewardValid = Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(tp1)
    && Math.abs(entry - sl) > 0 && Math.abs(tp1 - entry) / Math.abs(entry - sl) > 1;
  const htfGateValid = engine?.htfLocationGate?.allowed !== false;
  const setupEvidenceValid = engine?.reactionConfirmed === true || (!!engine?.triggerConfirmed && !!engine?.setupCategory);
  const orderType = getOrderType(side, entry, livePrice);
  const distancePct = livePrice > 0 && Number.isFinite(entry) ? Math.abs(entry-livePrice)/livePrice*100 : Infinity;
  const maxDistancePct = (['BTCUSD','ETHUSD'].includes(String(symbol).toUpperCase()) ? 1.5 : 0.8) * (settings?.diagnosticMode ? 1.5 : 1);
  const verification = verifySetupWithCandles({ analysis:{ side, entry, sl, tp1 }, candles, livePrice, symbol });
  const htfAligned = !htfBias || htfBias === 'Neutral'
    || (side === 'BUY' && htfBias === 'Bullish') || (side === 'SELL' && htfBias === 'Bearish');
  const probability = null; // No calibrated outcome model is deployed.
  const minScore = Number(settings?.minScore100 ?? settings?.minScore ?? 75) * (settings?.diagnosticMode ? 0.5 : 1);
  const minProbability = null;
  const failures = [];
  if (!side) failures.push('Engine has no independent BUY/SELL direction.');
  if (score100 < minScore) failures.push(`Engine score ${score100}/100 is below ${minScore}/100.`);
  if (!riskRewardValid) failures.push('Engine has not produced valid Entry, SL and TP1 with reward/risk strictly greater than 1R.');
  if (!htfGateValid) failures.push('Engine higher-timeframe location gate did not pass.');
  if (!setupEvidenceValid) failures.push('Engine has no completed-candle location reaction or independent trigger.');
  if (distancePct > maxDistancePct) failures.push(`Engine entry is ${distancePct.toFixed(2)}% from live price; maximum is ${maxDistancePct}%.`);
  if (!verification.passed) failures.push(...verification.reasons);
  const confirmed = failures.length === 0;
  return {
    system:'ENGINE', signalOrigin:'ENGINE', symbol, tf, side, direction:engine?.direction || 'Neutral',
    status:confirmed ? 'CONFIRMED' : 'TESTING', validatedStatus:confirmed ? 'CONFIRMED' : 'TESTING',
    score100, score:engine?.score || {total:score100}, entry:confirmed ? entry : null, sl:confirmed ? sl : null,
    tp1:confirmed ? tp1 : null, tp2:confirmed ? (engine?.tp2 ?? null) : null, rr:confirmed ? rr : null,
    probability, minProbability, orderType, grade:engine?.grade || gradeFromScore100(score100), activeZone:engine?.activeZone || engine?.htfActiveZone || null,
    preparationState:engine?.preparationState || 'WAITING', preparationDirection:engine?.preparationDirection || null,
    entryModel:engine?.entryModel || engine?.setupCategory || null, setupCategory:engine?.setupCategory || null,
    triggerEvidence:engine?.triggerEvidence || null, candidateModels:engine?.candidateModels || [],
    candleVerification:verification, priceActionEvidence:verification.evidence, missingConditions:failures, reason:confirmed ? engine.reason : `Independent SMC Engine candidate; not released: ${failures.join(' ')}`,
    source:'smc-engine-independent', lifecycle:'LIVE', alertType:confirmed ? `ENGINE ${side} SIGNAL` : 'NO ALERT',
    confirmedAt:confirmed ? new Date().toISOString() : null,
  };
}

function geminiDownSignal(sym, currentPrice, dec, reason, eng = null, extras = {}) {
  const marketLocations = extras.marketLocations || eng?.marketLocations || null;
  const engineSignal = extras.engineSignal || null;
  const engineConfirmed = engineSignal?.validatedStatus === 'CONFIRMED';
  return {
    symbol: sym, side: engineConfirmed ? engineSignal.side : null, direction: engineConfirmed ? engineSignal.direction : 'Neutral', bias: engineConfirmed ? engineSignal.direction : 'Neutral',
    confidence: engineConfirmed ? Math.round((Number(engineSignal.score100 || 0) / 100) * 100) : 0, status: engineConfirmed ? 'CONFIRMED' : 'WAITING', validatedStatus: engineConfirmed ? 'CONFIRMED' : 'WAITING', lifecycle: 'LIVE',
    grade: engineConfirmed ? (engineSignal.grade || 'B') : 'C', score100: engineConfirmed ? engineSignal.score100 : 0, score: engineConfirmed ? engineSignal.score : { total: 0, grade: 'C', label: 'Waiting for location reaction' },
    geminiScore20: null, engineScore100: Number(eng?.score?.total ?? eng?.score100 ?? 0),
    engineScoreBreakdown: eng?.score?.breakdown || {},
    entry: engineConfirmed ? engineSignal.entry : null, sl: engineConfirmed ? engineSignal.sl : null, stopLoss: engineConfirmed ? engineSignal.sl : null, tp1: engineConfirmed ? engineSignal.tp1 : null, takeProfit: engineConfirmed ? engineSignal.tp1 : null, tp2: engineConfirmed ? engineSignal.tp2 : null, rr: engineConfirmed ? engineSignal.rr : 0,
    orderType: 'MARKET', reason, aiExplanation: reason, reasoningFor: null, reasoningAgainst: null,
    missingConditions: [reason], smcEvidence: [], priceActionEvidence: [], entryModel: null,
    finalDecision: engineConfirmed ? engineSignal.side : 'WAIT FOR LOCATION REACTION', invalidation: engineConfirmed ? engineSignal.sl : null, entryModel: engineConfirmed ? engineSignal.entryModel : null, priceActionEvidence: engineConfirmed ? engineSignal.priceActionEvidence : [],
    reactionZones: marketLocations?.reactionZones || [], activeZone: marketLocations?.activeZone || null,
    structure: null, structure1H: '—', liquidity: null, liquidityLabel: '—',
    zoneSource: 'MARKET-LOCATIONS', signalType: null, alertType: 'NO ALERT',
    alertReason: engineConfirmed ? 'Independent SMC Engine confirmation. Gemini is unavailable and did not participate in this decision.' : 'Gemini unavailable. The SMC Engine remains independent, but its candidate has not passed all release checks.',
    geminiMTF: null, geminiSMC: null, geminiSR: null, mtf: null,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), geminiError: reason, live: true,
    isGeminiPending: false, engineProposal: engineSignal, engineSignal, systems: { engine: engineSignal || { system:'ENGINE', status:'TESTING', validatedStatus:'TESTING', score100:Number(eng?.score?.total ?? eng?.score100 ?? 0), direction:eng?.direction || 'Neutral', entry:null, sl:null, tp1:null, reason:eng?.reason || 'No independent Engine result.' }, gemini:{ system:'GEMINI', status:'UNAVAILABLE', validatedStatus:'UNAVAILABLE', reason } }, systemResults: { ENGINE: engineSignal || { system:'ENGINE', status:'TESTING', validatedStatus:'TESTING', score100:Number(eng?.score?.total ?? eng?.score100 ?? 0), direction:eng?.direction || 'Neutral', entry:null, sl:null, tp1:null, reason:eng?.reason || 'No independent Engine result.' }, GEMINI:{ system:'GEMINI', status:'UNAVAILABLE', validatedStatus:'UNAVAILABLE', reason } }, signalOrigin: engineConfirmed ? 'ENGINE' : null, source: engineConfirmed ? 'smc-engine-independent' : 'gemini-unavailable-waiting', alertType: engineConfirmed ? `ENGINE ${engineSignal.side} SIGNAL` : 'NO ALERT',
    staticSR: extras.staticSR || null, priceAction: extras.priceAction || null,
    reactionZone: extras.reactionZone || null, marketLocations, regime: extras.regime || null, breakout: extras.breakout || null,
  };
}

const inflight = new Map();
const CACHE_TTL_MS = 60 * 1000;
const lastResultCache = new Map();

export async function generateSignal(symbol, tf = '1H', opts = {}) {
  const sym = symbol.toUpperCase();
  const entryTf = normalizeTf(tf);
  const purpose = opts.geminiPurpose || opts.geminiKeyPurpose || 'scanner';
  // UPGRADED: cache + inflight key now includes entryTf. Was `${sym}-${purpose}` — 1H and 4H shared one cache entry.
  const cacheKey = `${sym}-${entryTf}-${purpose}`;
  if (!opts.forceRefresh) {
    const cached = lastResultCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;
    const pending = inflight.get(cacheKey);
    if (pending) return pending;
  }
  const p = _generateSignal(sym, entryTf, opts);
  inflight.set(cacheKey, p);
  try {
    const res = await p;
    lastResultCache.set(cacheKey, { at: Date.now(), result: res });
    return res;
  } finally {
    inflight.delete(cacheKey);
  }
}

async function _generateSignal(symbol, tf = '1H', opts = {}) {
  const settings = await getSettings();
  const sym = symbol.toUpperCase();
  const purpose = opts.geminiPurpose || opts.geminiKeyPurpose || 'scanner';
  const priorConfirmed = opts.priorConfirmed || null;
  const livePriceOverride = opts.livePrice != null ? Number(opts.livePrice) : null;
  // UPGRADED: TF is now real. entryTf = tf, setupTf = one above, confirmTf = one below (from gemini.js).
  const entryTf = normalizeTf(tf);
  const setupTf = setupTfFor(entryTf);
  const confirmTf = confirmationTfFor(entryTf);
  // v4.7 INTEGRATED — MORE HISTORY: was 200 / 200 / 200 / 80 / 60.
  // 200 x 30m = 4 days only. That's why scrolling left hit a wall after 2 swipes and Gemini couldn't see HTF structure.
  // Now: 30m 1000 = ~20 days, 1H 800 = ~33 days, 4H 500 = ~83 days, 1D 300 = ~10 months, 1W 120 = ~2.3 years.
  // TradingView-style scrollback. OANDA max is 5000, Binance max is 1000-1500, so these are safe.
  // Frontend ChartPanel must also send the same counts, otherwise frontend chart still stops early even though backend has it.
  const [m30, h1, h4, d1, w1] = await Promise.all([
    getCandles(sym, '30m', 1000), getCandles(sym, '1h', 800), getCandles(sym, '4h', 500), getCandles(sym, '1D', 300), getCandles(sym, '1W', 120),
  ]);
  if (!m30?.length || !h1?.length || !h4?.length) throw new Error(`No candles for ${sym}`);
  const currentPrice = livePriceOverride ?? m30[m30.length - 1].close;
  const dec = decimalsFor(sym);
  // Entry candles = candles for entryTf. Setup candles = candles for setupTf. No more hardcoded h1.
  const candlesByTf = { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 };
  const entryCandles = candlesByTf[tfToCandlesKey(entryTf)] || h1;
  const setupCandles = candlesByTf[tfToCandlesKey(setupTf)] || h4;
  const confirmCandles = candlesByTf[tfToCandlesKey(confirmTf)] || m30;
  if (priorConfirmed?.entry) {
    const lastClosedEntry = lastClosedCandle(entryCandles);
    const life = updateLifecycle(priorConfirmed, currentPrice, {
      candleClosed: !!lastClosedEntry,
      closedCandleClose: lastClosedEntry ? Number(lastClosedEntry.close) : currentPrice,
    });
    // UPGRADED: was direction: toSide(...) -> "BUY"/"SELL". Direction must be Bullish/Bearish/Neutral.
    const priorSide = toSide(priorConfirmed.side || priorConfirmed.direction);
    const priorDirection = directionFromSide(priorSide);
    if (life.lifecycle === 'PREVIOUSLY_INVALIDATED' || life.lifecycle === 'CLOSED') {
      return { ...priorConfirmed, side: priorSide, direction: priorDirection, status: life.status, validatedStatus: life.status, lifecycle: 'PREVIOUSLY_INVALIDATED', reason: life.reason, aiExplanation: life.reason, currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), live: false, _movedToInvalidated: true };
    }
    if (life.status === 'TP1_HIT') {
      return { ...priorConfirmed, side: priorSide, direction: priorDirection, status: 'TP1_HIT', validatedStatus: 'TP1_HIT', lifecycle: 'PREVIOUSLY_CONFIRMED', reason: life.reason, aiExplanation: life.reason, currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), live: true, _movedToPrev: true };
    }
    if (String(life.status || '').toUpperCase().startsWith('PENDING_')) {
      return { ...priorConfirmed, side: priorSide, direction: priorDirection, status: life.status, validatedStatus: life.status, lifecycle: 'LIVE', reason: life.reason, aiExplanation: life.reason, currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), live: true, isPending: true };
    }
    if (life.status === 'STILL_VALID') {
      return { ...priorConfirmed, side: priorSide, direction: priorDirection, status: 'CONFIRMED', validatedStatus: 'CONFIRMED', lifecycle: 'LIVE', reason: life.reason, aiExplanation: life.reason, currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), live: true };
    }
  }
  const atr = calcATR(entryCandles, 14);
  const prevDay = lastClosedCandle(d1);
  const prevWeek = lastClosedCandle(w1);
  let eng = null, engHTF = null, staticSR = null, priceAction = null, reactionZone = null, marketLocations = null, regime = null, breakout = null;
  try { staticSR = buildStaticSR({ weekly: w1, daily: d1, h4, h1: entryCandles, currentPrice }); } catch {}
  try {
    if (typeof runSMCEngine === 'function') {
      // INTEGRATED PATCH — ONLY CHANGE IN THIS FILE (from previous fix, kept):
      // Was: eng = runSMCEngine(entryCandles, sym, 'Neutral', entryTf) — HTF bias always Neutral, HTF +3 never fired.
      // Now: compute HTF first, pass its real direction. Gemini still decides.
      const engineMtfContext={livePrice:currentPrice,candles1H:entryTf==='1H'?entryCandles:[],candles4H:h4,candles1D:d1,candles1W:w1,candlesSetup:setupCandles,setupTf,srZonesHTF:[...(staticSR?.weekly||[]),...(staticSR?.daily||[]),...(staticSR?.h4||[])]};
      engHTF = runSMCEngine(setupCandles, sym, 'Neutral', setupTf, engineMtfContext);
      eng = runSMCEngine(entryCandles, sym, engHTF?.direction || 'Neutral', entryTf, engineMtfContext);
    }
  } catch (e) { console.log('SMC context fallback:', e.message); }
  try { priceAction = analyzePriceAction(entryCandles, { symbol: sym }); } catch {}
  try {
    marketLocations = buildMarketLocations(entryCandles, { price: currentPrice, tf: entryTf, atr });
    reactionZone = runReactionZoneEngine({ price: currentPrice, zones: [...(staticSR?.daily || []), ...(staticSR?.weekly || []), ...(staticSR?.h4 || []), ...(staticSR?.h1 || [])], atr });
    regime = runRegimeEngine({ candles1H: entryCandles, candles4H: setupCandles, candles1D: d1 });
    breakout = runBreakoutEngine({ candles: entryCandles, srZonesHTF: [...(staticSR?.weekly || []), ...(staticSR?.daily || []), ...(staticSR?.h4 || [])] });
  } catch {}

  const engineSignal = buildIndependentEngineResult({ symbol:sym, tf:entryTf, engine:eng, htfBias:engHTF?.direction || 'Neutral', livePrice:currentPrice, candles:confirmCandles, settings });
  if (!settings.geminiEnabled) {
    return geminiDownSignal(sym, currentPrice, dec, 'Gemini OFF — mapping market locations only; no setup without confirmed location reaction.', eng, { staticSR, priceAction, reactionZone, marketLocations, regime, breakout, engineSignal });
  }
  const dataFeed = {
    symbol: sym, tf: entryTf, entryTf, setupTf,
    confirmTf,
    setupLabel: `From ${setupTf} Entry on ${entryTf}`,
    price: currentPrice, livePrice: currentPrice,
    atr, pdh: prevDay?.high ?? null, pdl: prevDay?.low ?? null,
    pwh: prevWeek?.high ?? null, pwl: prevWeek?.low ?? null,
    candles: entryCandles,
    staticSR, priceAction, reactionZone, marketLocations, regime, breakout,
    // Gemini receives location maps plus non-directional SMC evidence only.
    // It must independently decide whether a reaction at a location can produce a setup.
    marketLocations,
    engineContext: {
      orderBlocks: eng?.orderBlocks || [], fvgs: eng?.fvgs || [],
      breakers: eng?.breakers || [],
    },
  };
  let ai = null;
  try {
    ai = await interpretWithGemini(dataFeed, {
      settings,
      candles: { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
      livePrice: currentPrice,
      geminiKey: keyFor(purpose),
      geminiKeyPurpose: purpose,
      priorConfirmed: priorConfirmed ? { symbol: priorConfirmed.symbol || sym, side: priorConfirmed.side || priorConfirmed.direction, direction: priorConfirmed.side || priorConfirmed.direction, entry: priorConfirmed.entry, sl: priorConfirmed.sl, tp1: priorConfirmed.tp1, tp2: priorConfirmed.tp2, rr: priorConfirmed.rr, score100: priorConfirmed.score100, entryModel: priorConfirmed.entryModel, activeZone: priorConfirmed.activeZone, invalidation: priorConfirmed.invalidation, confirmedAt: priorConfirmed.timestamp } : null
    });
  } catch (e) {
    console.log(`Gemini call failed for ${sym} [${purpose}]: ${e.message}`);
    return geminiDownSignal(sym, currentPrice, dec, `Gemini failed: ${e.message}. Waiting for a Gemini location-reaction assessment.`, eng, { staticSR, priceAction, reactionZone, marketLocations, regime, breakout, engineSignal });
  }
  if (!ai || ai.source === 'gemini-failed-hold' || (ai.geminiError && isQuotaError(ai.geminiError))) {
    console.log(`Gemini unavailable for ${sym} [${purpose}] - no trade generated`);
    return geminiDownSignal(sym, currentPrice, dec, `Gemini quota / overloaded (503/429): ${ai?.geminiError || '429/404/503'}. No trade generated; waiting for Gemini.`, eng, { staticSR, priceAction, reactionZone, marketLocations, regime, breakout, engineSignal });
  }
  // v4.7 INTEGRATED: was ?? 2.0 / ?? 15 — old frozen standard. Now ?? 1.5 / ?? 12, matching settings.js frozenRules.
  // If settings loads late / null, this fallback must NOT snap back to 15 / 2.0 and kill 12 / 1.5 setups.
  const minRR = normalizeMinRR(settings.minRR);
  const minScore100 = settings.minScore100 ?? settings.minScore ?? 75;
  ai.orderType = ai.orderType || getOrderType(ai.side || ai.direction || ai.finalDecision, ai.entry, currentPrice);
  const numberFailures = validateGeminiNumbers(ai, currentPrice, sym, minRR);
  if (numberFailures.length) {
    console.log(`[NumberGate] ${sym} ${ai.validatedStatus} -> TESTING | ${numberFailures.join(' | ')}`);
    ai.validatedStatus = 'TESTING';
    ai.alertType = 'NO ALERT';
    ai.missingConditions = [...(ai.missingConditions || []), ...numberFailures];
    ai.score100 = Math.min(60, Number(ai.score100 ?? 0));
  }
  let geminiEntryFar = false, geminiEntryDistPct = null;
  if (ai.entry != null && currentPrice) {
    const distPct = Math.abs(Number(ai.entry) - Number(currentPrice)) / Number(currentPrice);
    geminiEntryDistPct = +(distPct * 100).toFixed(2);
    const maxPct = hardMaxEntryDistFor(sym);
    if (distPct > maxPct) {
      geminiEntryFar = true;
      console.log(`⚠️ Gemini entry far ${sym}: live ${currentPrice}, entry ${ai.entry} (${geminiEntryDistPct}% away) - forced to TESTING by NumberGate`);
      ai.validatedStatus = 'TESTING';
      ai.missingConditions = [...(ai.missingConditions || []), `⚠️ Gemini entry ${geminiEntryDistPct}% away from live ${currentPrice} - Gemini still runs show, showing as-is`];
    }
  }
  const validatedStatus = ai.validatedStatus || 'TESTING';
  const side = toSide(ai.side || ai.direction || ai.finalDecision);
  const direction = directionFromSide(side);
  const score100 = Math.max(0, Math.min(100, Math.round(Number(ai.score100 ?? 0))));
  const confidence = score100;
  const byTitle = parseSMC(ai.geminiSMC);
  const liqItems = byTitle['Liquidity'] || [];
  const structItems = byTitle['Market Structure'] || [];
  const missingConditions = ai.missingConditions || [];
  const finalGrade = gradeFromScore100(score100);
  const signal = {
    symbol: sym, side, direction, bias: ai.direction || 'Neutral', confidence,
    status: validatedStatus, validatedStatus,
    lifecycle: 'LIVE',
    grade: finalGrade, score100, scoreBreakdown: ai.scoreBreakdown || null,
    validatedScore: score100,
    score: { total: score100, max: 100, grade: finalGrade, label: ai.finalDecision || '' },
    // INTEGRATED PATCH — ADD ONLY: split scores, top-level, for Scanner + App.jsx
    // Gemini is the sole signal origin in V5; structural engine output is non-directional confluence only.
    geminiScore100: score100,
    // V5 keeps Gemini as the sole trade decision-maker, but exposes the independently
    // calculated SMC engine score to the scanner as a separate diagnostic metric.
    engineScore100: Number(eng?.score?.total ?? eng?.score100 ?? 0),
    engineScoreBreakdown: eng?.score?.breakdown || {},
    entry: ai.entry ?? null, sl: ai.sl ?? null, stopLoss: ai.sl ?? null, tp1: ai.tp1 ?? null, takeProfit: ai.tp1 ?? null, tp2: ai.tp2 ?? null, rr: ai.rr ?? 0,
    orderType: ai.orderType || getOrderType(side, ai.entry, currentPrice),
    reason: ai.aiExplanation || ai.reasoningFor || 'Gemini decided.', aiExplanation: ai.aiExplanation || '',
    reasoningFor: ai.reasoningFor || null, reasoningAgainst: ai.reasoningAgainst || null,
    smcEvidence: ai.smcEvidence || [], priceActionEvidence: ai.priceActionEvidence || [], multiTimeframePriceAction: ai.multiTimeframePriceAction || null, missingConditions: missingConditions,
    entryModel: ai.entryModel || null, finalDecision: ai.finalDecision || null, invalidation: ai.invalidation || ai.sl || null,
    reactionZones: ai.reactionZones || [],
    activeZone: ai.activeZone || null,
    zoneSource: 'GEMINI-TRADER',
    structure: structItems.find(i => i?.ok)?.label || ai.structure || null,
    structure1H: structItems.find(i => i?.ok)?.label || structItems[0]?.label || ai.structure || '—',
    liquidity: ai.liquidity || eng?.liquidity || null,
    liquidityLabel: liqItems.find(i => i?.ok)?.label || liqItems[0]?.label || ai.liquidity?.swept || '—',
    signalType: ai.signalType || null,
    alertType: validatedStatus === 'CONFIRMED' ? (ai.alertType || 'NO ALERT') : 'NO ALERT', alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null, mtf: ai.geminiMTF || null,
    geminiEntryFar, geminiEntryDistPct,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: ai.source || 'gemini-trader-hybrid', geminiError: ai.geminiError || null, geminiModel: ai._usedModel || null,
    live: true,
    engineProposal: null, staticSR, priceAction, reactionZone, marketLocations, regime, breakout,
    isGeminiPending: false,
    // v4.6: TF pair that produced this signal — frontend / logs can show Entry 4H / Confirm 1H.
    entryTf, setupTf, confirmTf,
  };
  return signal;
}