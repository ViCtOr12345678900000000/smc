import { getCandles } from './marketData.js';
import { decimalsFor } from './telegram.js';
import { runSMCEngine } from '../engine/index.js';
import { interpretWithGemini } from './gemini.js';
import { getSettings } from './settings.js';

// INTEGRATED: Gemini multi-model fallback — 3.5 -> 3.6 -> 3.8
// Was: single model (3.5-flash-lite) -> 429 -> throw -> "Score 0/20 gemini-failed-hold"
// Now: if one model is 429 / quota, next model lifts the weight.
// If ALL models are 429, local SMC engine decides (no throw, no 500).

const GEMINI_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', // your primary — try first
  'gemini-3.6-flash',  // backup 1 — you have 1/5 RPM free here
  'gemini-3.8-flash',  // backup 2 — you have 3/5 RPM free here
  'gemini-2.0-flash',  // backup 3 — old but huge quota
];

function isQuotaError(e) {
  const msg = (e?.message || String(e)).toLowerCase();
  return msg.includes('429') || msg.includes('quota') || msg.includes('exceeded') || msg.includes('rate limit') || msg.includes('resource exhausted');
}

// Local fallback — uses runSMCEngine only, 0 Gemini calls, 0 quota
function localFallbackSignal(sym, engine, currentPrice, dec, reason) {
  const status = engine.status || 'TESTING';
  return {
    symbol: sym,
    direction: engine.direction === 'Bullish' ? 'BUY' : engine.direction === 'Bearish' ? 'SELL' : null,
    bias: engine.direction || 'Neutral',
    confidence: 0,
    status: 'TESTING',
    validatedStatus: 'TESTING',
    grade: 'C',
    score20: 0,
    score: { total: 0, grade: 'C', label: 'Hold — local engine' },
    entry: null, sl: null, stopLoss: null, tp1: null, takeProfit: null, tp2: null, rr: 0,
    reason,
    aiExplanation: reason,
    reasoningFor: null, reasoningAgainst: null, missingConditions: [],
    entryModel: null, finalDecision: null,
    invalidation: null,
    reactionZones: engine.orderBlocks || [],
    activeZone: engine.orderBlocks?.[0] || null,
    signalType: null,
    alertType: 'NO ALERT', alertReason: '',
    geminiMTF: null, geminiSMC: null, geminiSR: null, mtf: null,
    currentPrice: +currentPrice.toFixed(dec),
    price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(),
    source: 'local-engine-fallback',
    geminiError: reason,
    live: true,
  };
}

export async function generateSignal(symbol, tf = '1H') {
  const settings = getSettings();
  const sym = symbol.toUpperCase();

  const [m30, h1, h4, d1, w1] = await Promise.all([
    getCandles(sym, '30m', 200),
    getCandles(sym, '1h', 200),
    getCandles(sym, '4h', 200),
    getCandles(sym, '1D', 80),
    getCandles(sym, '1W', 60),
  ]);

  if (!m30?.length || !h1?.length || !h4?.length) {
    throw new Error(`No candles for ${sym}`);
  }

  const currentPrice = m30[m30.length - 1].close;
  const dec = decimalsFor(sym);

  const engine = runSMCEngine(h1, sym, 'Neutral', '1H');
  engine.symbol = sym;
  engine.tf = '1H'; engine.entryTf = '1H'; engine.setupTf = '4H';
  engine.setupLabel = 'From 4H Entry on 1H';
  engine.status = 'CANDIDATE'; engine.engineStatus = 'CANDIDATE';
  engine.candles = h1;
  engine.price = currentPrice;

  if (!settings.geminiEnabled) {
    return {
      symbol: sym, direction: null, bias: engine.direction || 'Neutral',
      confidence: 0, status: 'TESTING', validatedStatus: 'TESTING',
      entry: null, sl: null, tp1: null, tp2: null, rr: 0,
      reason: 'Gemini OFF — holding. No signal.',
      currentPrice: +currentPrice.toFixed(dec),
      timestamp: new Date().toISOString(), source: 'gemini-off-hold',
      alertType: 'NO ALERT', alertReason: '', reactionZones: [], activeZone: null,
      geminiMTF: null, geminiSMC: null, geminiSR: null,
      score20: 0, grade: 'C', score: { total: 0, grade: 'C', label: 'Hold' },
      live: true,
    };
  }

  // INTEGRATED: Try each Gemini model in order until one works
  let ai = null;
  let lastError = null;
  for (const model of GEMINI_MODELS) {
    try {
      ai = await interpretWithGemini(engine, {
        settings,
        candles: { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
        livePrice: currentPrice,
        model, // <-- pass model down, see gemini.js patch below
      });
      if (ai?.geminiError && isQuotaError(ai.geminiError)) {
        throw new Error(ai.geminiError);
      }
      // Success — stop trying other models
      ai._usedModel = model;
      break;
    } catch (e) {
      lastError = e;
      console.log(`Gemini ${model} failed for ${sym}: ${e.message} — trying next model...`);
      if (!isQuotaError(e)) break; // real error (not quota) — don't waste other models
      // wait 2s before next model so we don't hammer quota
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }
  }

  // INTEGRATED: All Gemini models 429 — local engine lifts the weight, never throw
  if (!ai) {
    console.log(`All Gemini models exhausted for ${sym} — using local engine fallback`);
    return localFallbackSignal(sym, engine, currentPrice, dec, `All Gemini models quota-exceeded: ${lastError?.message || '429'}. Using local SMC engine.`);
  }

  const validatedStatus = ai.validatedStatus || 'TESTING';
  const direction = ai.direction === 'Bullish' ? 'BUY' : ai.direction === 'Bearish' ? 'SELL' : null;
  const confidence = Math.round(((ai.score20 ?? 0) / 20) * 100);
  const isConfirmed = validatedStatus === 'CONFIRMED' && ai.entry != null && ai.sl != null && ai.tp1 != null;

  const signal = {
    symbol: sym,
    direction: isConfirmed || validatedStatus === 'TESTING' ? direction : null,
    bias: ai.direction || engine.direction || 'Neutral',
    confidence,
    status: validatedStatus,
    validatedStatus,
    grade: ai.grade || 'C',
    score20: ai.score20 ?? 0,
    scoreBreakdown: ai.scoreBreakdown || null,
    score: { total: ai.validatedScore ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
    entry: ai.entry ?? null,
    sl: ai.sl ?? null,
    stopLoss: ai.sl ?? null,
    tp1: ai.tp1 ?? null,
    takeProfit: ai.tp1 ?? null,
    tp2: ai.tp2 ?? null,
    rr: ai.rr ?? 0,
    reason: ai.aiExplanation || ai.reasoningFor || 'Gemini decided.',
    aiExplanation: ai.aiExplanation || '',
    reasoningFor: ai.reasoningFor || null,
    reasoningAgainst: ai.reasoningAgainst || null,
    missingConditions: ai.missingConditions || [],
    entryModel: ai.entryModel || null,
    finalDecision: ai.finalDecision || null,
    invalidation: ai.invalidation || ai.sl || null,
    reactionZones: ai.reactionZones || [],
    activeZone: ai.activeZone || null,
    signalType: ai.signalType || null,
    alertType: ai.alertType || 'NO ALERT',
    alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null,
    geminiSMC: ai.geminiSMC || null,
    geminiSR: ai.geminiSR || null,
    mtf: ai.geminiMTF || null,
    currentPrice: +currentPrice.toFixed(dec),
    price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(),
    source: ai.source || 'gemini-decider-vision',
    geminiError: ai.geminiError || null,
    geminiModel: ai._usedModel || null, // which model actually answered
    live: true,
  };

  if (validatedStatus !== 'CONFIRMED' && validatedStatus !== 'TESTING') {
    signal.entry = null; signal.sl = null; signal.stopLoss = null;
    signal.tp1 = null; signal.takeProfit = null; signal.tp2 = null; signal.rr = 0;
    signal.entryModel = null;
  }

  return signal;
}