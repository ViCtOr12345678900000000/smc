import { getCandles } from './marketData.js';
import { decimalsFor } from './telegram.js';
import { runSMCEngine } from '../engine/index.js';
import { interpretWithGemini } from './gemini.js';
import { getSettings } from './settings.js';
import { updateLifecycle } from './signalLifecycle.js';

export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}
// ✅ INTEGRATED: 503 HIGH DEMAND FIX — 503 is a quota/capacity error, not a JSON error
// BEFORE: isQuotaError only checked 429/404 — a 503 "model is overloaded" was NOT
// treated as exhausted, so generateSignal could return a half-broken ai object.
// NOW: 503 / 500 / overloaded / high demand / unavailable all count as exhausted,
// so we cleanly fall back to local SMC engine (structure + liquidity + zone still show).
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
function structureLabel(engine) {
  return engine?.structure?.type || engine?.structure?.label || engine?.structure?.bias || engine?.trend || '—';
}
function liquidityLabel(engine) {
  const l = engine?.liquidity || {};
  if (l.swept) return String(l.swept);
  if (l.sweepReversal?.isReversal) return l.sweepReversal.type || 'Sweep Reversal';
  if (l.liquiditySwept) return 'Swept';
  return '—';
}
function localFallbackSignal(sym, engine, currentPrice, dec, reason) {
  const side = toSide(engine.direction);
  return {
    symbol: sym, side, direction: side, bias: engine.direction || 'Neutral',
    confidence: 0, status: 'TESTING', validatedStatus: 'TESTING', lifecycle: 'LIVE',
    grade: 'C', score20: 0, score: { total: 0, grade: 'C', label: 'Hold — local engine' },
    entry: null, sl: null, stopLoss: null, tp1: null, takeProfit: null, tp2: null, rr: 0,
    reason, aiExplanation: reason, reasoningFor: null, reasoningAgainst: null, missingConditions: [],
    smcEvidence: [], priceActionEvidence: [], entryModel: engine.entryModel || null, finalDecision: null, invalidation: null,
    reactionZones: engine.orderBlocks || [], activeZone: engine.activeZone || engine.orderBlocks?.[0] || null,
    // ✅ FIX: These 3 fields are what the scanner table actually reads
    structure: engine.structure || null, structure1H: structureLabel(engine),
    liquidity: engine.liquidity || null, liquidityLabel: liquidityLabel(engine),
    zoneSource: engine.zoneSource || 'NONE',
    signalType: null, alertType: 'NO ALERT', alertReason: '', geminiMTF: null,
    geminiSMC: { structure: structureLabel(engine), liquiditySweep: liquidityLabel(engine), sweep: liquidityLabel(engine), trend: engine.trend || null },
    geminiSR: null, mtf: null,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: 'local-engine-fallback', geminiError: reason, live: true,
  };
}
export async function generateSignal(symbol, tf = '1H', opts = {}) {
  const settings = getSettings();
  const sym = symbol.toUpperCase();
  const priorConfirmed = opts.priorConfirmed || null;
  const livePriceOverride = opts.livePrice != null ? Number(opts.livePrice) : null;
  const [m30, h1, h4, d1, w1] = await Promise.all([
    getCandles(sym, '30m', 200), getCandles(sym, '1h', 200), getCandles(sym, '4h', 200), getCandles(sym, '1D', 80), getCandles(sym, '1W', 60),
  ]);
  if (!m30?.length || !h1?.length || !h4?.length) throw new Error(`No candles for ${sym}`);
  const currentPrice = livePriceOverride ?? m30[m30.length - 1].close;
  const dec = decimalsFor(sym);
  if (priorConfirmed?.entry) {
    const life = updateLifecycle(priorConfirmed, currentPrice);
    if (life.lifecycle === 'PREVIOUSLY_INVALIDATED' || life.lifecycle === 'CLOSED') {
      return { ...priorConfirmed, side: toSide(priorConfirmed.side || priorConfirmed.direction), direction: toSide(priorConfirmed.side || priorConfirmed.direction), status: life.status, validatedStatus: life.status, lifecycle: 'PREVIOUSLY_INVALIDATED', reason: life.reason, aiExplanation: life.reason, currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), live: false, _movedToInvalidated: true };
    }
  }
  const engine = runSMCEngine(h1, sym, 'Neutral', '1H');
  engine.symbol = sym; engine.tf = '1H'; engine.entryTf = '1H'; engine.setupTf = '4H';
  engine.setupLabel = 'From 4H Entry on 1H'; engine.status = 'CANDIDATE'; engine.engineStatus = 'CANDIDATE';
  engine.candles = h1; engine.price = currentPrice;
  if (!settings.geminiEnabled) {
    return { symbol: sym, side: null, direction: null, bias: engine.direction || 'Neutral', confidence: 0, status: 'TESTING', validatedStatus: 'TESTING', lifecycle: 'LIVE', entry: null, sl: null, tp1: null, tp2: null, rr: 0, reason: 'Gemini OFF — holding. No signal.', currentPrice: +currentPrice.toFixed(dec), timestamp: new Date().toISOString(), source: 'gemini-off-hold', alertType: 'NO ALERT', alertReason: '', reactionZones: engine.orderBlocks || [], activeZone: engine.activeZone || null, entryModel: engine.entryModel || null, structure: engine.structure || null, structure1H: structureLabel(engine), liquidity: engine.liquidity || null, liquidityLabel: liquidityLabel(engine), geminiSMC: { structure: structureLabel(engine), liquiditySweep: liquidityLabel(engine) }, geminiMTF: null, geminiSR: null, smcEvidence: [], priceActionEvidence: [], score20: 0, grade: 'C', score: { total: 0, grade: 'C', label: 'Hold' }, live: true };
  }
  let ai = null;
  try {
    ai = await interpretWithGemini(engine, { settings, candles: { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 }, livePrice: currentPrice, geminiKey: keyFor('signals'), geminiKeyPurpose: 'signals', priorConfirmed: priorConfirmed ? { symbol: priorConfirmed.symbol || sym, side: priorConfirmed.side || priorConfirmed.direction, direction: priorConfirmed.side || priorConfirmed.direction, entry: priorConfirmed.entry, sl: priorConfirmed.sl, tp1: priorConfirmed.tp1, tp2: priorConfirmed.tp2, rr: priorConfirmed.rr, score20: priorConfirmed.score20, entryModel: priorConfirmed.entryModel, activeZone: priorConfirmed.activeZone, invalidation: priorConfirmed.invalidation, confirmedAt: priorConfirmed.timestamp } : null });
  } catch (e) {
    console.log(`Gemini call failed for ${sym}: ${e.message} — using local fallback`);
    return localFallbackSignal(sym, engine, currentPrice, dec, `Gemini failed: ${e.message}. Prior ${priorConfirmed?.entry} moved to Previously Confirmed. Scanning for new setup.`);
  }
  if (!ai || ai.source === 'gemini-failed-hold' || (ai.geminiError && isQuotaError(ai.geminiError))) {
    console.log(`All Gemini models exhausted for ${sym} — using local engine fallback`);
    return localFallbackSignal(sym, engine, currentPrice, dec, `All Gemini models quota / overloaded (503/429): ${ai?.geminiError || '429/404/503'}. Using local SMC engine.`);
  }
  if (ai.entry != null && currentPrice) {
    const distPct = Math.abs(Number(ai.entry) - Number(currentPrice)) / Number(currentPrice);
    const maxPct = ['BTCUSD', 'ETHUSD'].includes(sym) ? 0.05 : 0.02;
    if (distPct > maxPct) {
      console.log(`🚫 Rejecting hallucinated Gemini entry for ${sym}: live ${currentPrice}, entry ${ai.entry} (${(distPct * 100).toFixed(2)}% away)`);
      ai.validatedStatus = 'INVALIDATED'; ai.entry = null; ai.sl = null; ai.tp1 = null; ai.tp2 = null; ai.rr = 0; ai.score20 = 0;
      ai.missingConditions = [...(ai.missingConditions || []), `Hallucinated entry rejected — ${(distPct * 100).toFixed(2)}% away from live ${currentPrice}`];
      ai.aiExplanation = `Gemini entry rejected — hallucinated level far from live price ${currentPrice}. Holding.`;
    }
  }
  if (ai.validatedStatus === 'INVALIDATED' && (ai.score20 ?? 0) >= 12) { ai.score20 = 0; ai.aiExplanation = `Invalidated — zone broken / thesis dead. Previous score was contradictory, reset to 0. Live: ${currentPrice}.`; }
  const validatedStatus = ai.validatedStatus || 'TESTING';
  const side = toSide(ai.side || ai.direction || ai.finalDecision);
  const direction = side;
  const confidence = Math.round(((ai.score20 ?? 0) / 20) * 100);
  // ✅ FIX: Always carry engine fields, and normalize geminiSMC so frontend never sees empty
  const geminiSMC = {
    structure: ai.geminiSMC?.structure || ai.geminiSMC?.marketStructure || ai.geminiSMC?.trend || ai.structure || structureLabel(engine),
    liquiditySweep: ai.geminiSMC?.liquiditySweep || ai.geminiSMC?.sweep || ai.liquiditySweep || liquidityLabel(engine),
    sweep: ai.geminiSMC?.sweep || ai.geminiSMC?.liquiditySweep || liquidityLabel(engine),
    trend: ai.geminiSMC?.trend || engine.trend || null,
  };
  const signal = {
    symbol: sym, side, direction, bias: ai.direction || engine.direction || 'Neutral', confidence,
    status: validatedStatus, validatedStatus,
    lifecycle: validatedStatus === 'CONFIRMED' ? 'PREVIOUSLY_CONFIRMED' : 'LIVE',
    grade: ai.grade || 'C', score20: ai.score20 ?? 0, scoreBreakdown: ai.scoreBreakdown || null,
    validatedScore: ai.validatedScore ?? Math.round(((ai.score20 ?? 0) / 20) * 16),
    score: { total: ai.score20 ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
    entry: ai.entry ?? null, sl: ai.sl ?? null, stopLoss: ai.sl ?? null, tp1: ai.tp1 ?? null, takeProfit: ai.tp1 ?? null, tp2: ai.tp2 ?? null, rr: ai.rr ?? 0,
    reason: ai.aiExplanation || ai.reasoningFor || 'Gemini decided.', aiExplanation: ai.aiExplanation || '',
    reasoningFor: ai.reasoningFor || null, reasoningAgainst: ai.reasoningAgainst || null,
    smcEvidence: ai.smcEvidence || [], priceActionEvidence: ai.priceActionEvidence || [], missingConditions: ai.missingConditions || [],
    // ✅ FIX: Fall back to engine entryModel / zone if Gemini returns null
    entryModel: ai.entryModel || engine.entryModel || null, finalDecision: ai.finalDecision || null, invalidation: ai.invalidation || ai.sl || null,
    reactionZones: ai.reactionZones?.length ? ai.reactionZones : (engine.orderBlocks || []),
    activeZone: ai.activeZone || engine.activeZone || engine.orderBlocks?.[0] || null,
    zoneSource: engine.zoneSource || 'NONE',
    // ✅ FIX: Top-level fields frontend can read directly
    structure: engine.structure || null, structure1H: geminiSMC.structure,
    liquidity: engine.liquidity || null, liquidityLabel: geminiSMC.liquiditySweep,
    signalType: ai.signalType || null,
    alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null, geminiSMC, geminiSR: ai.geminiSR || null, mtf: ai.geminiMTF || null,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: ai.source || 'gemini-decider-vision', geminiError: ai.geminiError || null, geminiModel: ai._usedModel || null, live: validatedStatus !== 'CONFIRMED',
  };
  if (validatedStatus !== 'CONFIRMED' && validatedStatus !== 'TESTING') {
    signal.entry = null; signal.sl = null; signal.stopLoss = null; signal.tp1 = null; signal.takeProfit = null; signal.tp2 = null; signal.rr = 0; signal.lifecycle = 'LIVE';
    // Keep entryModel / zone for display even when not CONFIRMED — that's what scanner shows
  }
  return signal;
}
