import { getCandles } from './marketData.js';
import { decimalsFor } from './telegram.js';
import { interpretWithGemini } from './gemini.js';
import { getSettings } from './settings.js';
import { updateLifecycle } from './signalLifecycle.js';
import { buildStaticSR } from '../engine/srLevels.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';
import { calcATR as calcATREngine } from '../engine/zones.js';
// HYBRID: Engine proposes, Gemini decides. Engine = terminal, Gemini = trader.
// Engine calculates price/zones/structure/liquidity/score from real candles.
// Gemini verifies on chart + prompts, then CONFIRM / TESTING / WAITING / INVALIDATE.
// Only Gemini CONFIRMED sends. Engine can NEVER send CONFIRMED.
import * as EngineModule from '../engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;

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
// Parse Gemini geminiSMC ARRAY [{title, items}] — old code read it as object, always null
function parseSMC(geminiSMC) {
  const byTitle = {};
  if (Array.isArray(geminiSMC)) geminiSMC.forEach(s => { if (s?.title) byTitle[s.title] = s.items || []; });
  else if (geminiSMC && typeof geminiSMC === 'object') {
    if (geminiSMC.liquidity) byTitle['Liquidity'] = [{ label: geminiSMC.liquidity.swept || geminiSMC.liquidity.label || '', ok: !!geminiSMC.liquidity.liquiditySwept }];
    if (geminiSMC.structure) byTitle['Market Structure'] = [{ label: geminiSMC.structure.type || geminiSMC.structure, ok: true }];
  }
  return byTitle;
}

// ===== ONLY ADDITION 1: helper to build passedConditions from what Gemini already returned =====
// Gemini already returns geminiSMC [{title, items: [{label, ok}]}] + missingConditions.
// Passed = every SMC item with ok:true + any known check NOT in missing.
// No new Gemini call, no prompt change.
function buildPassedConditions(ai, missingConditions) {
  const passed = [];
  const missingText = (missingConditions || []).map(m => String(m).toLowerCase()).join(' | ');
  const pushUnique = (label) => {
    if (!label) return;
    const clean = String(label).trim();
    if (!clean) return;
    if (!passed.some(p => p.toLowerCase() === clean.toLowerCase())) passed.push(clean);
  };
  // 1) From Gemini SMC checklist — most accurate source, Gemini already decided ok:true/false
  if (Array.isArray(ai?.geminiSMC)) {
    for (const group of ai.geminiSMC) {
      for (const item of (group?.items || [])) {
        if (item?.ok && item?.label) pushUnique(item.label);
      }
    }
  }
  // 2) From known CONFIRMED checks — if it's NOT in missing, it passed
  const KNOWN_CHECKS = [
    'HTF bias aligned',
    'Zone tapped / respected',
    'Sweep of liquidity',
    'Confirmed displacement candle on 30m',
    'Volume expansion above average',
    'LTF structural break (BOS)',
    'Order block / FVG respected',
    'No HTF SR blocking TP',
  ];
  for (const check of KNOWN_CHECKS) {
    const key = check.toLowerCase().slice(0, 18);
    const isMissing = missingText.includes(key) || missingText.includes(check.toLowerCase().split(' ')[0] + ' ' + check.toLowerCase().split(' ')[1]);
    // More precise: check if any missing string contains the main keyword of this check
    const keywordMap = {
      'HTF bias aligned': ['htf bias', 'bias aligned'],
      'Zone tapped / respected': ['zone tapped', 'zone respected', 'zone tap'],
      'Sweep of liquidity': ['sweep'],
      'Confirmed displacement candle on 30m': ['displacement'],
      'Volume expansion above average': ['volume'],
      'LTF structural break (BOS)': ['structural break', 'bos'],
      'Order block / FVG respected': ['order block', 'fvg'],
      'No HTF SR blocking TP': ['sr block', 'htf sr'],
    };
    const keywords = keywordMap[check] || [check.toLowerCase()];
    const inMissing = keywords.some(k => missingText.includes(k));
    if (!inMissing) {
      // Only add if we have some evidence Gemini looked at it — SMC passed list already covers it,
      // or missing list is non-empty (meaning Gemini did evaluate checks). If missing is empty and
      // status is CONFIRMED, all checks passed.
      if (missingConditions?.length || ai?.validatedStatus === 'CONFIRMED') pushUnique(check);
    }
  }
  // 3) If Gemini explicitly sent passedConditions already, keep those too
  if (Array.isArray(ai?.passedConditions)) {
    for (const p of ai.passedConditions) pushUnique(p);
  }
  return passed;
}

// HYBRID FALLBACK: Gemini down/off = Engine proposal visible, TESTING (pending). Never 0 blank if engine found something, never CONFIRMED.
function geminiDownSignal(sym, currentPrice, dec, reason, eng = null, extras = {}) {
  const engScore20 = eng?.score?.total ? Math.round((eng.score.total / 16) * 20) : (eng?.score20 ?? 0);
  const engineProposal = eng ? {
    score20: engScore20,
    direction: eng.direction || null,
    orderBlocks: eng.orderBlocks || [],
    entry: eng.entry ?? null, sl: eng.sl ?? null, tp1: eng.tp1 ?? null, tp2: eng.tp2 ?? null, rr: eng.rr ?? null,
    entryModel: eng.entryModel || null, structure: eng.structure || null, liquidity: eng.liquidity || null,
  } : null;
  return {
    symbol: sym, side: null, direction: null, bias: eng?.direction || 'Neutral',
    confidence: 0, status: 'TESTING', validatedStatus: 'TESTING', lifecycle: 'LIVE',
    grade: 'C', score20: engScore20, score: { total: engScore20, grade: 'C', label: 'Engine proposal — awaiting Gemini' },
    entry: null, sl: null, stopLoss: null, tp1: null, takeProfit: null, tp2: null, rr: 0,
    reason, aiExplanation: reason, reasoningFor: null, reasoningAgainst: null, missingConditions: [reason],
    passedConditions: [],
    smcEvidence: [], priceActionEvidence: [], entryModel: eng?.entryModel || null, finalDecision: 'WAIT FOR CONFIRMATION', invalidation: null,
    reactionZones: eng?.orderBlocks || [],
    activeZone: eng?.orderBlocks?.[0] || null,
    structure: eng?.structure || null, structure1H: eng?.structure?.type || '—',
    liquidity: eng?.liquidity || null, liquidityLabel: eng?.liquidity?.swept || '—',
    zoneSource: 'ENGINE-PROPOSAL',
    signalType: null, alertType: 'NO ALERT', alertReason: 'Gemini down - engine proposal, waiting for Gemini',
    geminiMTF: null, geminiSMC: null, geminiSR: null, mtf: null,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: 'engine-hybrid + gemini-pending', geminiError: reason, live: true,
    isGeminiPending: true, engineProposal,
    // Keep extras (staticSR, priceAction, reactionZone, regime, breakout) so frontend never loses context
    staticSR: extras.staticSR || null, priceAction: extras.priceAction || null,
    reactionZone: extras.reactionZone || null, regime: extras.regime || null, breakout: extras.breakout || null,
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

  // ===== ENGINE = TERMINAL — proposes everything, decides nothing =====
  const atr = calcATR(h1, 14);
  const prevDay = d1.length >= 2 ? d1[d1.length - 2] : null;
  const prevWeek = w1.length >= 2 ? w1[w1.length - 2] : null;
  let eng = null, engHTF = null, staticSR = null, priceAction = null, reactionZone = null, regime = null, breakout = null;
  try {
    if (typeof runSMCEngine === 'function') {
      eng = runSMCEngine(h1, sym, 'Neutral', '1H');
      engHTF = runSMCEngine(h4, sym, 'Neutral', '4H');
    }
  } catch (e) { console.log('Engine proposal fallback:', e.message); }
  try { staticSR = buildStaticSR({ weekly: w1, daily: d1, h1, currentPrice }); } catch {}
  try { priceAction = analyzePriceAction(h1, { symbol: sym }); } catch {}
  try {
    reactionZone = runReactionZoneEngine({ price: currentPrice, zones: [...(eng?.orderBlocks || []), ...(staticSR?.daily || []), ...(staticSR?.weekly || [])], atr });
    regime = runRegimeEngine({ candles1H: h1, candles4H: h4, candles1D: d1 });
    breakout = runBreakoutEngine({ candles: h1, srZonesHTF: [...(staticSR?.weekly || []), ...(staticSR?.daily || [])] });
  } catch {}
  const engineProposal = eng ? {
    score20: eng?.score?.total ? Math.round((eng.score.total / 16) * 20) : 0,
    direction: eng.direction || null, orderBlocks: eng.orderBlocks || [],
    entry: eng.entry ?? null, sl: eng.sl ?? null, tp1: eng.tp1 ?? null, tp2: eng.tp2 ?? null, rr: eng.rr ?? null,
    entryModel: eng.entryModel || null, structure: eng.structure || null, liquidity: eng.liquidity || null,
  } : null;

  if (!settings.geminiEnabled) {
    return geminiDownSignal(sym, currentPrice, dec, 'Gemini OFF - engine proposal visible, waiting for Gemini trader. No setup without Gemini.', eng, { staticSR, priceAction, reactionZone, regime, breakout });
  }

  // ===== DATA FEED — HYBRID: Engine proposal at TOP LEVEL so slimHints() sees it =====
  const dataFeed = {
    symbol: sym, tf: '1H', entryTf: '1H', setupTf: '4H',
    setupLabel: 'From 4H Entry on 1H',
    price: currentPrice, livePrice: currentPrice,
    atr, pdh: prevDay?.high ?? null, pdl: prevDay?.low ?? null,
    pwh: prevWeek?.high ?? null, pwl: prevWeek?.low ?? null,
    candles: h1,
    staticSR, priceAction, reactionZone, regime, breakout,
    htfBias: engHTF?.direction || eng?.direction || 'Neutral',
    htfDirection: engHTF?.direction || eng?.direction || 'Neutral',
    // Engine proposal — Gemini verifies this, does NOT blindly copy it
    engineContext: {
      direction: eng?.direction || null, trend: eng?.trend || null, structure: eng?.structure || null,
      liquidity: eng?.liquidity || null, displacement: eng?.displacement || null,
      orderBlocks: eng?.orderBlocks || [], fvgs: eng?.fvgs || [], score: eng?.score || null,
      entry: eng?.entry ?? null, sl: eng?.sl ?? null, tp1: eng?.tp1 ?? null, tp2: eng?.tp2 ?? null, rr: eng?.rr ?? null,
      entryModel: eng?.entryModel || null,
    },
    // Top-level mirror — THIS fixes the old bug where Gemini saw empty hints
    direction: eng?.direction || null, score: eng?.score || null, orderBlocks: eng?.orderBlocks || [],
    structure: eng?.structure || null, liquidity: eng?.liquidity || null,
    entry: eng?.entry ?? null, sl: eng?.sl ?? null, tp1: eng?.tp1 ?? null, tp2: eng?.tp2 ?? null, rr: eng?.rr ?? null,
    entryModel: eng?.entryModel || null,
  };

  // ===== GEMINI = TRADER — decides, only Gemini can CONFIRM =====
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
    return geminiDownSignal(sym, currentPrice, dec, `Gemini failed: ${e.message}. Engine proposal visible, waiting for Gemini.`, eng, { staticSR, priceAction, reactionZone, regime, breakout });
  }
  // HYBRID: interpretWithGemini already returns engine fallback with engineProposal on failure — pass it through, don't strip it
  if (!ai || ai.source === 'gemini-failed-hold' || ai.source === 'engine-hybrid + gemini-pending' || (ai.geminiError && isQuotaError(ai.geminiError))) {
    console.log(`Gemini exhausted for ${sym} [${purpose}] - engine proposal, waiting`);
    return geminiDownSignal(sym, currentPrice, dec, `Gemini quota / overloaded (503/429): ${ai?.geminiError || '429/404/503'}. Engine proposal visible, waiting for Gemini.`, eng, { staticSR, priceAction, reactionZone, regime, breakout });
  }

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
  const byTitle = parseSMC(ai.geminiSMC);
  const liqItems = byTitle['Liquidity'] || [];
  const structItems = byTitle['Market Structure'] || [];

  // ===== ONLY ADDITION 2: compute passed from Gemini's own output =====
  const missingConditions = ai.missingConditions || [];
  const passedConditions = buildPassedConditions(ai, missingConditions);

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
    smcEvidence: ai.smcEvidence || [], priceActionEvidence: ai.priceActionEvidence || [], missingConditions: missingConditions, passedConditions: passedConditions,
    entryModel: ai.entryModel || null, finalDecision: ai.finalDecision || null, invalidation: ai.invalidation || ai.sl || null,
    // GEMINI zones — engine proposal kept separately for frontend to show Engine vs Gemini
    reactionZones: ai.reactionZones || [],
    activeZone: ai.activeZone || null,
    zoneSource: 'GEMINI-TRADER',
    structure: structItems.find(i => i?.ok)?.label || ai.structure || null,
    structure1H: structItems.find(i => i?.ok)?.label || structItems[0]?.label || ai.structure || '—',
    liquidity: ai.liquidity || eng?.liquidity || null,
    liquidityLabel: liqItems.find(i => i?.ok)?.label || liqItems[0]?.label || ai.liquidity?.swept || '—',
    signalType: ai.signalType || null,
    alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null, mtf: ai.geminiMTF || null,
    geminiEntryFar, geminiEntryDistPct,
    currentPrice: +currentPrice.toFixed(dec), price: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(), source: ai.source || 'gemini-trader-hybrid', geminiError: ai.geminiError || null, geminiModel: ai._usedModel || null, live: validatedStatus !== 'CONFIRMED',
    // HYBRID: Keep engine proposal so Scanner / QualityScore can show Engine vs Gemini
    engineProposal, staticSR, priceAction, reactionZone, regime, breakout,
    isGeminiPending: false,
  };
  if (validatedStatus !== 'CONFIRMED' && validatedStatus !== 'TESTING') {
    signal.entry = null; signal.sl = null; signal.stopLoss = null; signal.tp1 = null; signal.takeProfit = null; signal.tp2 = null; signal.rr = 0; signal.lifecycle = 'LIVE';
  }
  return signal;
}