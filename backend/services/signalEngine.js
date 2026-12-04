import { getCandles } from './marketData.js';
import { decimalsFor } from './telegram.js';
import { interpretWithGemini } from './gemini.js';
import { getSettings } from './settings.js';
import { updateLifecycle } from './signalLifecycle.js';
// GEMINI BOSS MODE - Gemini runs the show, analyzes + sends setups
// Engine = data feeder ONLY. No engine decision, no engine zones, no engine override.
// Gemini supplies: zones, structure, liquidity, entry/SL/TP, score, CONFIRMED/TESTING.

export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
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
function calcATR(candles, period = 14) {
  if (!candles?.length) return 0;
  let trSum = 0, count = 0;
  for (let i = Math.max(1, candles.length - period); i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i-1].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); count++;
  }
  return count ? trSum / count : 0;
}

// Gemini down = NO setup. Engine does NOT send a trade on its own.
function geminiDownSignal(sym, currentPrice, dec, reason) {
  return {
    symbol: sym, side: null, direction: null, bias: 'Neutral',
    confidence: 0, status: 'TESTING', validatedStatus: 'TESTING', lifecycle: 'LIVE',
    grade: 'C', score20: 0, score: { total: 0, grade: 'C', label: 'Waiting Gemini' },
    entry: null, sl: null, stopLoss: null, tp1: null, takeProfit: null, tp2: null, rr: 0,
    reason, aiExplanation: reason, reasoningFor: null, reasoningAgainst: null, missingConditions: [reason],
    smcEvidence: [], priceActionEvidence: [], entryModel: null, finalDecision: null, invalidation: null,
    reactionZones: [], activeZone: null,
    structure: null, structure1H: '—',
    liquidity: null, liquidityLabel: '—',
    zoneSource: 'GEMINI',
    signalType: null, alertType: 'NO ALERT', alertReason: 'Gemini down - waiting',
    geminiMTF: null, geminiSMC: null, geminiSR: null, mtf: null,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: 'gemini-down-waiting', geminiError: reason, live: true,
  };
}

export async function generateSignal(symbol, tf = '1H', opts = {}) {
  const settings = getSettings();
  const sym = symbol.toUpperCase();
  const purpose = opts.geminiPurpose || opts.geminiKeyPurpose || 'scanner';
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

  if (!settings.geminiEnabled) {
    return geminiDownSignal(sym, currentPrice, dec, 'Gemini OFF - no setup. Gemini runs the show.');
  }

  // ===== DATA FEED ONLY - NO ENGINE DECISION =====
  // We give Gemini raw candles + context, Gemini analyzes and supplies everything.
  const atr = calcATR(h1, 14);
  const prevDay = d1.length >= 2 ? d1[d1.length - 2] : null;
  const prevWeek = w1.length >= 2 ? w1[w1.length - 2] : null;
  const dataFeed = {
    symbol: sym, tf: '1H', entryTf: '1H', setupTf: '4H',
    setupLabel: 'Gemini analyzes 4H + 1H',
    price: currentPrice, livePrice: currentPrice,
    atr, pdh: prevDay?.high ?? null, pdl: prevDay?.low ?? null,
    pwh: prevWeek?.high ?? null, pwl: prevWeek?.low ?? null,
    candles: h1,
    // Intentionally NO direction / score / orderBlocks / structure - Gemini must supply them
    direction: null, score: null, orderBlocks: [], structure: null, liquidity: null,
  };

  // ===== GEMINI ANALYZES + DECIDES + SUPPLIES ZONES + SENDS SETUP =====
  let ai = null;
  try {
    ai = await interpretWithGemini(dataFeed, {
      settings,
      candles: { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
      livePrice: currentPrice,
      geminiKey: keyFor(purpose),
      geminiKeyPurpose: purpose,
      priorConfirmed: priorConfirmed ? { symbol: priorConfirmed.symbol || sym, side: priorConfirmed.side || priorConfirmed.direction, direction: priorConfirmed.side || priorConfirmed.direction, entry: priorConfirmed.entry, sl: priorConfirmed.sl, tp1: priorConfirmed.tp1, tp2: priorConfirmed.tp2, rr: priorConfirmed.rr, score20: priorConfirmed.score20, entryModel: priorConfirmed.entryModel, activeZone: priorConfirmed.activeZone, invalidation: priorConfirmed.invalidation, confirmedAt: priorConfirmed.timestamp } : null
    });
  } catch (e) {
    console.log(`Gemini call failed for ${sym} [${purpose}]: ${e.message}`);
    return geminiDownSignal(sym, currentPrice, dec, `Gemini failed: ${e.message}. Waiting for Gemini.`);
  }
  if (!ai || ai.source === 'gemini-failed-hold' || (ai.geminiError && isQuotaError(ai.geminiError))) {
    console.log(`Gemini exhausted for ${sym} [${purpose}] - waiting`);
    return geminiDownSignal(sym, currentPrice, dec, `Gemini quota / overloaded (503/429): ${ai?.geminiError || '429/404/503'}. Waiting for Gemini.`);
  }

  // ===== GEMINI OUTPUT USED AS-IS - NO OVERRIDE =====
  // Only flag if entry is far from live - we do NOT change it, Gemini runs the show.
  let geminiEntryFar = false, geminiEntryDistPct = null;
  if (ai.entry != null && currentPrice) {
    const distPct = Math.abs(Number(ai.entry) - Number(currentPrice)) / Number(currentPrice);
    geminiEntryDistPct = +(distPct * 100).toFixed(2);
    const maxPct = ['BTCUSD', 'ETHUSD'].includes(sym) ? 0.05 : 0.02;
    if (distPct > maxPct) {
      geminiEntryFar = true;
      console.log(`⚠️ Gemini entry far ${sym}: live ${currentPrice}, entry ${ai.entry} (${geminiEntryDistPct}% away) - KEEPING Gemini setup as-is`);
      ai.missingConditions = [...(ai.missingConditions || []), `⚠️ Gemini entry ${geminiEntryDistPct}% away from live ${currentPrice} - Gemini still runs show, showing as-is`];
    }
  }

  const validatedStatus = ai.validatedStatus || 'TESTING';
  const side = toSide(ai.side || ai.direction || ai.finalDecision);
  const direction = side;
  const confidence = Math.round(((ai.score20 ?? 0) / 20) * 100);

  // Zones 100% from Gemini - no engine fallback
  const geminiSMC = ai.geminiSMC || {};
  const signal = {
    symbol: sym, side, direction, bias: ai.direction || 'Neutral', confidence,
    status: validatedStatus, validatedStatus,
    lifecycle: validatedStatus === 'CONFIRMED' ? 'PREVIOUSLY_CONFIRMED' : 'LIVE',
    grade: ai.grade || 'C', score20: ai.score20 ?? 0, scoreBreakdown: ai.scoreBreakdown || null,
    validatedScore: ai.validatedScore ?? Math.round(((ai.score20 ?? 0) / 20) * 16),
    score: { total: ai.score20 ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
    entry: ai.entry ?? null, sl: ai.sl ?? null, stopLoss: ai.sl ?? null, tp1: ai.tp1 ?? null, takeProfit: ai.tp1 ?? null, tp2: ai.tp2 ?? null, rr: ai.rr ?? 0,
    reason: ai.aiExplanation || ai.reasoningFor || 'Gemini decided.', aiExplanation: ai.aiExplanation || '',
    reasoningFor: ai.reasoningFor || null, reasoningAgainst: ai.reasoningAgainst || null,
    smcEvidence: ai.smcEvidence || [], priceActionEvidence: ai.priceActionEvidence || [], missingConditions: ai.missingConditions || [],
    entryModel: ai.entryModel || null, finalDecision: ai.finalDecision || null, invalidation: ai.invalidation || ai.sl || null,
    // GEMINI SUPPLIED ZONES ONLY
    reactionZones: ai.reactionZones || [],
    activeZone: ai.activeZone || null,
    zoneSource: 'GEMINI',
    structure: geminiSMC.structure || ai.structure || null, structure1H: geminiSMC.structure || ai.structure || '—',
    liquidity: geminiSMC.liquiditySweep ? { swept: geminiSMC.liquiditySweep } : null, liquidityLabel: geminiSMC.liquiditySweep || geminiSMC.sweep || ai.liquiditySweep || '—',
    signalType: ai.signalType || null,
    alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null, mtf: ai.geminiMTF || null,
    geminiEntryFar, geminiEntryDistPct,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: ai.source || 'gemini-decider-vision', geminiError: ai.geminiError || null, geminiModel: ai._usedModel || null, live: validatedStatus !== 'CONFIRMED',
  };
  if (validatedStatus !== 'CONFIRMED' && validatedStatus !== 'TESTING') {
    signal.entry = null; signal.sl = null; signal.stopLoss = null; signal.tp1 = null; signal.takeProfit = null; signal.tp2 = null; signal.rr = 0; signal.lifecycle = 'LIVE';
  }
  return signal;
}
