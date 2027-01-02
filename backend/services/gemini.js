import { fourHStructure } from './marketStructure.js';
import { detectFourHChoch, counterTrendConfirmation, counterTrendGate, candidateVerdict, filterCandidatesByTrend, zoneContaining, referenceLevels, averageTrueRange, retraceSequence } from './trendDirection.js';
import { counterTrendBlockFor } from './counterTrendState.js';
// V7: Gemini remains an independent trader; Engine-owned structural zones are supplied as location data only.
import { getSession } from '../engine/structure.js';
import { geminiModelsFor } from './geminiModelManager.js';
import { newsBlackoutReason } from './newsBlackout.js';
// v4.7: FIXED DOUBLE-PENALTY + COUNTER-TREND ALLOWED
// - enforceStructuralGate NO LONGER does score -= 6/4/3. Gemini already scored it. Gate only decides CONFIRMED vs TESTING.
// - Counter-trend setups are decided by the TREND RULE (applyTrendDirectionRules); this gate blocks them unless approved.
// - Prompt hard rules 1/2/3 no longer cap to max 10. That was killing every 15-16.
// v4.6: GENERALISED TF RULE — Entry TF is ALWAYS higher, confirmation TF is ALWAYS one step below it.
// Never 5M / 15M for confirmation. Was hardcoded "LTF = 30M when entry is 1H" which broke for 4H / 1D entries.
// Now: 1W->1D, 1D->4H, 4H->1H, 1H->30M. Entry TF below 1H is not a setup TF (next step would be 15M/5M).

import { renderChartImage } from './chartImage.js';
import { getGeminiZones, loadGeminiZones, traderChecks, verifyTriggerClaim } from './geminiZones.js';
import { calcATR } from '../engine/zones.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { structureAlignment } from '../engine/patterns.js';
import { geminiRoutingConfig, describeGeminiFailure } from './geminiModelManager.js';
import { loadDailyGeminiMarketMap, saveDailyGeminiMarketMap } from './dailyGeminiMarketMap.js';
import { INSTITUTIONAL_SCORE_MAXIMA, normalizeInstitutionalScoreBreakdown } from '../engine/scoring.js';
import { rankGeminiCandidates } from './geminiCandidateLifecycle.js';
import { assessAdaptiveSetup } from './geminiAdaptiveIntelligence.js';
import { buildStaticSR } from '../engine/srLevels.js';

const GEMINI_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];
export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}
const DEAD_MODELS = new Map();
const DEAD_TTL_MS = 10 * 60 * 1000;
function isDeadModel(m) {
  const n = String(m || '').trim().toLowerCase();
  if (!n) return false;
  const at = DEAD_MODELS.get(n);
  if (!at) return false;
  if (Date.now() - at > DEAD_TTL_MS) { DEAD_MODELS.delete(n); return false; }
  return true;
}
function markDeadModel(m) {
  const n = String(m || '').trim().toLowerCase();
  if (n) DEAD_MODELS.set(n, Date.now());
}
// UPGRADED v4.6: single source of truth for the TF rule. Used in SYSTEM_PROMPT, user prompt, and candle selection.
// Allowed confirmation timeframes for each entry timeframe. The first option is the default.
export const CONFIRMATION_TF_OPTIONS = { '1W': ['1D'], '1D': ['4H'], '4H': ['1H', '30M'], '1H': ['30M', '15M'], '30M': ['15M'] };
// When the user switches the confirmation-candle requirement off, Gemini is told so in the prompt itself.
export function candleRelaxNote(strictRules = {}, confirmTf = '30M') {
  if (strictRules?.requireConfirmationCandle !== false) return '';
  return `\n\nUSER SETTING OVERRIDE (authoritative; overrides any earlier instruction in this prompt): the completed-candle confirmation requirement is DISABLED. Do not require a ${confirmTf} engulfing or rejection candle before giving CONFIRMED. CONFIRMED may rest on structure, zone reaction, sweep, displacement and entry location, as long as every other rule and the risk geometry hold.`;
}
// ---- Calculated facts: the numbers a professional reads off the chart, computed by code ----
const factNum = (x) => (Number.isFinite(Number(x)) ? Number(Number(x).toPrecision(6)) : 'n/a');
function swingLevels(candles, k = 2) {
  const c = (candles || []).filter(b => b && b.complete !== false);
  const highs = [], lows = [];
  for (let i = k; i < c.length - k; i++) {
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (Number(c[j].high) >= Number(c[i].high)) isH = false;
      if (Number(c[j].low) <= Number(c[i].low)) isL = false;
    }
    if (isH) highs.push(Number(c[i].high));
    if (isL) lows.push(Number(c[i].low));
  }
  return { highs: highs.slice(-3), lows: lows.slice(-3) };
}
export function buildFactsNote({ price, entryTf, atrEntry, atr4h, swings, session, newsReason }) {
  const lines = [
    `- Live price: ${factNum(price)}`,
    `- ATR(14) on ${entryTf}: ${factNum(atrEntry)}  |  ATR(14) on 4H: ${factNum(atr4h)}`,
    `- Recent swing highs on ${entryTf} (oldest to newest): ${(swings?.highs || []).map(factNum).join(', ') || 'none confirmed'}`,
    `- Recent swing lows on ${entryTf} (oldest to newest): ${(swings?.lows || []).map(factNum).join(', ') || 'none confirmed'}`,
    `- Session: ${session || 'unknown'}`,
    `- News window: ${newsReason ? 'BLOCKED - ' + newsReason : 'clear'}`,
  ];
  return `\n\nCALCULATED FACTS (computed by the system from the candles; use these numbers, do not estimate them):\n${lines.join('\n')}`;
}
async function buildFactsNoteFor({ symbol, candles, entryTf, price, blockNewsMinutes }) {
  const entryCandles = candles[entryTf] || candles['1H'] || [];
  const h4 = candles['4H'] || [];
  const newsReason = await newsBlackoutReason(String(symbol || '').toUpperCase(), blockNewsMinutes).catch(() => null);
  let session = null; try { session = String(getSession()); } catch {}
  return buildFactsNote({
    price, entryTf,
    atrEntry: calcATR(entryCandles.filter(c => c?.complete !== false), 14),
    atr4h: calcATR(h4.filter(c => c?.complete !== false), 14),
    swings: swingLevels(entryCandles),
    session, newsReason,
  });
}
export function confirmationTfFor(entryTf, overrides = {}) {
  const t = String(entryTf || '1H').toUpperCase().trim();
  const allowed = CONFIRMATION_TF_OPTIONS[t] || ['30M'];
  const chosen = String(overrides?.[t] || '').toUpperCase().trim();
  if (chosen && allowed.includes(chosen)) return chosen;
  const map = { '1W': '1D', '1D': '4H', '4H': '1H', '1H': '30M', '30M': '15M' };
  return map[t] || '30M';
}
export function isValidSetupTf(entryTf) {
  const t = String(entryTf || '').toUpperCase().trim();
  return ['1W', '1D', '4H', '1H'].includes(t);
}
function isQuotaError(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('broken json') || m.includes('expected double-quoted')) return false;
  return m.includes('429') || m.includes('503') || m.includes('500') || m.includes('overloaded') || m.includes('high demand') || m.includes('unavailable') || m.includes('quota') || m.includes('exceeded') || m.includes('rate limit') || m.includes('resource exhausted') || m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig') || m.includes('timeout') || m.includes('timed out') || m.includes('abort');
}
function isDeadError(msg) {
  const m = String(msg || '').toLowerCase();
  return m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig');
}
function safeParseGeminiJSON(rawText) {
  const clean = String(rawText || '').replace(/```json|```/g, '').trim();
  const start = clean.indexOf('{'); const end = clean.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('Gemini returned no JSON object');
  let jsonStr = clean.slice(start, end + 1);
  jsonStr = jsonStr.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(jsonStr);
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
function classifyDirection(raw) {
  const t = String(raw ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t.includes('bear')) return 'BEARISH';
  if (t.includes('bull')) return 'BULLISH';
  return 'NEUTRAL';
}

// Single source of truth for the 4H direction used by the gate, the candidate tagging and the side summary.
// Engine-computed HTF bias is authoritative when present; Gemini's stated 4H direction is the fallback;
// otherwise the source is reported as 'unavailable' rather than silently treated as Neutral.
export function resolveHtfDirection(parsed, marketData) {
  const engine = classifyDirection(marketData?.htfBias ?? marketData?.htfDirection);
  if (engine) return { direction: engine, source: 'engine' };
  const gemini = classifyDirection(parsed?.geminiMTF?.['4H']?.direction || parsed?.geminiMTF?.['4H']?.trend || parsed?.htfBias);
  if (gemini) return { direction: gemini, source: 'gemini' };
  return { direction: 'NEUTRAL', source: 'unavailable' };
}

function htfDirectionFromStructured(parsed, marketData) {
  return resolveHtfDirection(parsed, marketData).direction;
}

export function countZoneTouches(candles, low, high, direction) {
  if (!Array.isArray(candles) || !candles.length || low == null || high == null) return 0;
  const lo = Math.min(Number(low), Number(high));
  const hi = Math.max(Number(low), Number(high));
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return 0;
  // Count one contiguous visit as one touch. Do not count the departure candle
  // as a second touch; the previous implementation double-counted many visits.
  let touches = 0;
  let insidePrevious = false;
  for (const c of candles) {
    const ch = Number(c.high ?? c.h), cl = Number(c.low ?? c.l);
    if (!Number.isFinite(ch) || !Number.isFinite(cl)) continue;
    const inside = cl <= hi && ch >= lo;
    if (inside && !insidePrevious) touches += 1;
    insidePrevious = inside;
  }
  return touches;
}

export function strengthFromTouches(touches) {
  if (touches >= 5) return 'VERY STRONG';
  if (touches >= 3) return 'STRONG';
  if (touches === 2) return 'MEDIUM';
  return 'WEAK';
}

// Keep the Engine as the sole zone generator. Gemini receives a compact, read-only
// snapshot and may select/interpret zones, but must not invent replacement boundaries.
export function compactEngineZoneMap(registry = {}) {
  const categories = ['SUPPORT_RESISTANCE','REACTION','ORDER_BLOCK','FVG'];
  const out = {};
  for (const category of categories) {
    const zones = Array.isArray(registry?.[category]) ? registry[category] : [];
    out[category] = zones.filter(z => z && !['BROKEN','INVALIDATED','EXPIRED'].includes(String(z.lifecycle || z.status || '').toUpperCase()))
      .slice(0, 45).map(z => ({ id:z.id, category, type:z.currentType || z.type || z.originalType, direction:(/BEAR|SUPPLY|RESISTANCE/i.test(String(z.currentType || z.type || '')) ? 'Bearish' : /BULL|DEMAND|SUPPORT/i.test(String(z.currentType || z.type || '')) ? 'Bullish' : (z.direction || null)),
        low:z.low ?? z.bottom ?? z.price, high:z.high ?? z.top ?? z.price, price:z.price ?? null, tf:z.tf || z.timeframe || '4H',
        lifecycle:z.lifecycle || z.status || 'ACTIVE', strength:z.strength || z.quality || null, owner:'ENGINE' }));
  }
  return out;
}

// Gemini V2 output audit: keep the model independent while preventing vague
// candidate cards from being presented as actionable setups. This validates
// the shape/evidence contract; it does not use or import Engine decisions.
const SETUP_MODELS = new Set([
  'LIQUIDITY_SWEEP_REVERSAL', 'OB_MITIGATION', 'FVG_RETRACEMENT',
  'BREAKER_RETEST', 'SR_REJECTION', 'BREAKOUT_RETEST',
  'TREND_PULLBACK_CONTINUATION', 'FAILED_BREAKOUT_REVERSAL',
]);
const SETUP_STATES = new Set(['WATCHING', 'TESTING', 'CONFIRMED', 'INVALIDATED', 'NO_TRADE']);
const cleanEvidence = (value) => (Array.isArray(value) ? value : [])
  .filter(v => typeof v === 'string' && v.trim())
  .map(v => v.trim().slice(0, 260)).slice(0, 8);

const CANDIDATE_SCORE_KEYS = Object.keys(INSTITUTIONAL_SCORE_MAXIMA);

function candidateExecutionGeometry(candidate, side) {
  const entry = Number(candidate?.entry), sl = Number(candidate?.sl), tp1 = Number(candidate?.tp1);
  if (!side || ![entry, sl, tp1].every(Number.isFinite) || entry <= 0 || sl <= 0 || tp1 <= 0) return { valid: false, rr: null };
  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp1 - entry);
  if (risk <= 0 || reward <= 0) return { valid: false, rr: null };
  const directional = side === 'BUY' ? sl < entry && tp1 > entry : sl > entry && tp1 < entry;
  return { valid: directional, rr: Number((reward / risk).toFixed(2)) };
}

/** Audit every independently discovered setup using the same Engine 20-point rubric.
 * Category points require category-specific evidence; execution points are derived
 * from a completed trigger and calculated entry/SL/TP geometry, never trusted as claims. */
export function auditGeminiCandidates(candidates) {
  if (!Array.isArray(candidates)) return [];
  return candidates.slice(0, 8).map((candidate, index) => {
    const model = String(candidate?.model || '').toUpperCase().replace(/[\s-]+/g, '_');
    const stateRaw = String(candidate?.state || 'WATCHING').toUpperCase();
    const state = SETUP_STATES.has(stateRaw) ? stateRaw : 'WATCHING';
    const side = toSide(candidate?.side);
    const evidence = cleanEvidence(candidate?.evidence);
    const missingConditions = cleanEvidence(candidate?.missingConditions);
    const suppliedBreakdown = candidate?.scoreBreakdown && typeof candidate.scoreBreakdown === 'object' ? candidate.scoreBreakdown : {};
    const scoreEvidenceRaw = candidate?.scoreEvidence && typeof candidate.scoreEvidence === 'object' ? candidate.scoreEvidence : {};
    const scoreEvidence = {};
    const evidenceBackedBreakdown = {};
    for (const key of CANDIDATE_SCORE_KEYS) {
      scoreEvidence[key] = cleanEvidence(scoreEvidenceRaw[key]);
      const raw = Number(suppliedBreakdown[key]);
      evidenceBackedBreakdown[key] = scoreEvidence[key].length ? (Number.isFinite(raw) ? raw : 0) : 0;
    }
    const geometry = candidateExecutionGeometry(candidate, side);
    // RR is computed from candidate geometry, not accepted from Gemini's claimed rr.
    evidenceBackedBreakdown.riskReward = geometry.valid ? (geometry.rr >= 2 ? 2 : geometry.rr >= 1.5 ? 1 : 0) : 0;
    // Entry confirmation points require an explicitly completed trigger and category evidence.
    if (!candidate?.triggerConfirmed) evidenceBackedBreakdown.entryConfirmation = 0;
    const score = normalizeInstitutionalScoreBreakdown(state === 'INVALIDATED' ? {} : evidenceBackedBreakdown);
    const allEvidence = [...new Set([...evidence, ...CANDIDATE_SCORE_KEYS.flatMap(k => scoreEvidence[k])])];
    let auditedState = state;
    const auditFlags = [];
    if (!SETUP_MODELS.has(model)) auditFlags.push('Unrecognised setup model; classify manually before use.');
    if (state === 'CONFIRMED') {
      const failures = [];
      if (!side) failures.push('A valid BUY or SELL direction is required.');
      if (allEvidence.length < 2) failures.push('At least two specific observable evidence points are required.');
      if (score.total < 15) failures.push(`Shared Engine score is ${score.total}/20; at least 15/20 is required.`);
      if (!candidate?.triggerConfirmed) failures.push('The setup-specific completed-candle trigger is not confirmed.');
      if (!String(candidate?.invalidation || '').trim()) failures.push('An explicit price-based invalidation condition is required.');
      if (!geometry.valid) failures.push('Directional entry, stop-loss and take-profit geometry is missing or invalid.');
      else if (geometry.rr < 1.5) failures.push(`Calculated risk/reward is ${geometry.rr}R; minimum is 1.5R.`);
      if (failures.length) {
        auditedState = 'TESTING';
        auditFlags.push(...failures.map(v => `Candidate downgraded: ${v}`));
        missingConditions.push(...failures);
      }
    }
    if (['WATCHING', 'TESTING'].includes(auditedState) && missingConditions.length === 0) {
      missingConditions.push('Wait for the setup-specific completed-candle trigger, explicit invalidation and valid execution geometry.');
    }
    const adaptiveAssessment = assessAdaptiveSetup(candidate, candidate?.adaptiveContext || {});
    if (auditedState === 'CONFIRMED' && adaptiveAssessment.adaptiveStatus === 'REASSESS') {
      auditedState = 'TESTING';
      auditFlags.push(...adaptiveAssessment.warnings.map((warning) => `Adaptive reassessment: ${warning}`));
      missingConditions.push(...adaptiveAssessment.warnings);
    }
    return {
      ...candidate, id: candidate?.id || `GEMINI-V3-${index + 1}`,
      model: SETUP_MODELS.has(model) ? model : 'UNCLASSIFIED',
      side, state: auditedState, adaptiveAssessment, evidence: allEvidence, score20: score.total,
      grade: score.grade, scoreBreakdown: score.breakdown, scoreEvidence,
      calculatedRR: geometry.rr, executionValid: geometry.valid && geometry.rr >= 1.5,
      invalidationPrice: Number.isFinite(Number(candidate?.invalidationPrice)) ? Number(candidate.invalidationPrice) : null,
      missingConditions: [...new Set(missingConditions)], auditFlags,
    };
  });
}

// Confirmation must consume Gemini's own candle-derived structured output.
// Gemini V2 reports sweep/rejection under priceAction; older aliases remain
// supported for backward-compatible model responses.
export function hasGeminiCompletedCandleTrigger(parsed, category = '') {
  const pa = parsed?.priceAction || {};
  const liquidity = pa.liquidity || parsed?.liquidity || {};
  const sweep = !!(liquidity.isSweep || liquidity.sweep || parsed?.liquiditySweep?.isSweep);
  const reversal = !!(pa.sweepReversal?.isReversal || parsed?.liquidity?.sweepReversal?.isReversal || parsed?.sweepReversal?.confirmed);
  const rejection = !!(pa.rejection?.type || pa.engulfing?.type);
  const acceptedBreak = !!(pa.breakout?.genuine || parsed?.breakoutConfirmation?.confirmed);
  const followThrough = !!pa.followThrough?.confirmed;
  const model = String(category || parsed?.setupCategory || parsed?.entryModel || '').toUpperCase();

  if (model.includes('SWEEP')) return sweep && (reversal || rejection);
  if (model.includes('OB')) return !!parsed?.triggerConfirmed && (parsed?.orderBlocks || parsed?.geminiSMC?.orderBlocks || []).length > 0 && (rejection || acceptedBreak || followThrough || reversal);
  if (model.includes('FVG')) return !!parsed?.triggerConfirmed && (parsed?.fvgs || parsed?.geminiSMC?.fvgs || []).length > 0 && (rejection || acceptedBreak || followThrough || reversal);
  return !!(parsed?.reactionConfirmed || rejection || reversal || acceptedBreak || followThrough);
}

export function auditGeminiPrimary(parsed) {
  const evidence = cleanEvidence(parsed?.independentEvidence);
  const smcEvidence = cleanEvidence(parsed?.smcEvidence);
  const paEvidence = cleanEvidence(parsed?.priceActionEvidence);
  const uniqueEvidence = [...new Set([...evidence, ...smcEvidence, ...paEvidence])];
  const missingConditions = Array.isArray(parsed?.missingConditions) ? parsed.missingConditions : [];
  if (String(parsed?.validatedStatus || '').toUpperCase() === 'CONFIRMED' && uniqueEvidence.length < 2) {
    parsed.validatedStatus = 'TESTING';
    parsed.alertType = 'NO ALERT';
    missingConditions.push('Gemini V2 evidence audit: confirmation requires at least two distinct, observable evidence points from the supplied market data.');
  }
  parsed.independentEvidence = evidence;
  parsed.smcEvidence = smcEvidence;
  parsed.priceActionEvidence = paEvidence;
  parsed.missingConditions = [...new Set(missingConditions.filter(v => typeof v === 'string' && v.trim()))].slice(0, 16);
  parsed.setupCandidates = auditGeminiCandidates(parsed.setupCandidates);
  const rankedConfirmedCandidates = rankGeminiCandidates(parsed.setupCandidates);
  parsed.bestGeminiCandidateId = rankedConfirmedCandidates[0]?.id || null;
  parsed.geminiCandidateRanking = rankedConfirmedCandidates.map((candidate) => ({ id: candidate.id, model: candidate.model, side: candidate.side, score20: candidate.score20, grade: candidate.grade, calculatedRR: candidate.calculatedRR }));
  parsed.geminiIntelligenceVersion = 'V4';
  return parsed;
}
const REACTION_TYPES = new Set(['BULLISH_REACTION','BEARISH_REACTION']);
const SR_TYPES = new Set(['SUPPORT','RESISTANCE']);
function validBounds(z) { const low=Number(z?.low), high=Number(z?.high); return Number.isFinite(low)&&Number.isFinite(high)&&high>low; }
export function normalizeLocationTaxonomy(parsed) {
  const reactionZones=[], geminiSR=[], orderBlocks=[...(Array.isArray(parsed.orderBlocks)?parsed.orderBlocks:[])], breakerBlocks=[...(Array.isArray(parsed.breakerBlocks)?parsed.breakerBlocks:[])], fairValueGaps=[...(Array.isArray(parsed.fairValueGaps)?parsed.fairValueGaps:[])];
  for (const z of (Array.isArray(parsed.reactionZones)?parsed.reactionZones:[])) {
    const type=String(z?.type||'').toUpperCase().replace(/\s+/g,'_');
    if (!validBounds(z)) continue;
    if (REACTION_TYPES.has(type)) reactionZones.push({...z,type});
    else if (SR_TYPES.has(type) || type.includes('SUPPORT') || type.includes('RESISTANCE')) geminiSR.push({...z,type:type.includes('RESISTANCE')?'RESISTANCE':'SUPPORT',source:'RECLASSIFIED_FROM_INVALID_REACTION_ZONE'});
    else if (type.includes('OB') || type==='DEMAND' || type==='SUPPLY') orderBlocks.push({...z,type:type.includes('BEAR')||type==='SUPPLY'?'BEARISH_OB':'BULLISH_OB'});
    else if (type.includes('BREAKER')) breakerBlocks.push({...z,type:type.includes('BEAR')?'BEARISH_BREAKER':'BULLISH_BREAKER'});
    else if (type.includes('FVG')) fairValueGaps.push({...z,type:type.includes('BEAR')?'BEARISH_FVG':'BULLISH_FVG'});
  }
  parsed.reactionZones=reactionZones;
  parsed.geminiSR=[...(Array.isArray(parsed.geminiSR)?parsed.geminiSR:[]),...geminiSR].filter(z=>validBounds(z)||Number.isFinite(Number(z.price))).map(z=>({...z,type:String(z.type||'').toUpperCase().includes('RESISTANCE')?'RESISTANCE':'SUPPORT'}));
  parsed.orderBlocks=orderBlocks.filter(validBounds); parsed.breakerBlocks=breakerBlocks.filter(validBounds); parsed.fairValueGaps=fairValueGaps.filter(validBounds);
  const az=parsed.activeZone; const azType=String(az?.type||'').toUpperCase().replace(/\s+/g,'_');
  if (az && !REACTION_TYPES.has(azType) && !SR_TYPES.has(azType)) parsed.activeZone=null;
  else if (az && !validBounds(az)) parsed.activeZone=null;
  return parsed;
}

export function enrichZonesWithStrength(zones, candles) {
  if (!zones?.length) return [];
  return zones.map(z => {
    const counted = countZoneTouches(candles, z.low, z.high, z.direction || z.type);
    const touches = counted > 0 ? counted : (Number(z.touches || 0) || 0);
    // Touch count describes history/freshness, not intrinsic quality. A fresh
    // zone can be high quality when it has strong HTF origin/displacement.
    const freshness = touches >= 5 ? 'Tested 5x+' : touches >= 3 ? 'Tested 3x+' : touches === 2 ? 'Tested 2x' : touches === 1 ? 'Tested 1x' : 'Fresh';
    const suppliedStrength = String(z.strength || '').toUpperCase();
    const strength = ['VERY STRONG','STRONG','MEDIUM','WEAK'].includes(suppliedStrength)
      ? suppliedStrength
      : strengthFromTouches(touches);
    const suppliedQuality = String(z.quality || '').toUpperCase();
    const quality = ['HIGH','MEDIUM','LOW'].includes(suppliedQuality)
      ? suppliedQuality
      : (strength === 'VERY STRONG' || strength === 'STRONG') ? 'HIGH'
      : strength === 'MEDIUM' ? 'MEDIUM'
      : touches === 0 ? 'UNASSESSED' : 'LOW';
    return { ...z, touches, reactions: Number(z.reactions ?? touches), strength, quality, freshness };
  }).sort((a, b) => {
    const q = { HIGH: 3, MEDIUM: 2, UNASSESSED: 1, LOW: 0 };
    return (q[b.quality] ?? 0) - (q[a.quality] ?? 0) || (Number(a.distanceToPrice ?? 1e9) - Number(b.distanceToPrice ?? 1e9));
  });
}
export function resolveActiveZone(parsed, enrichedZones) {
  if (!parsed?.activeZone) return null;
  const id = parsed.activeZone.id, name = parsed.activeZone.name;
  const type = String(parsed.activeZone.type || '').toUpperCase().replace(/\s+/g, '_');
  const found = (id ? enrichedZones.find(z => z.id === id) : null) || (name ? enrichedZones.find(z => z.name === name) : null);
  if (found) return found;
  // Engine-owned zones are resolved by their authoritative ID, not Gemini's zone arrays.
  if (['ENGINE','GEMINI'].includes(parsed.activeZone.owner) && Number.isFinite(Number(parsed.activeZone.low)) && Number.isFinite(Number(parsed.activeZone.high))) return parsed.activeZone;
  if (['SUPPORT','RESISTANCE'].includes(type)) return { ...parsed.activeZone, type };
  return null;
}

export function normalizeGeminiScore(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const fraction = typeof value === 'string' ? value.trim().match(/^(\d+(?:\.\d+)?)\s*\/\s*20$/) : null;
  const score = fraction ? Number(fraction[1]) : Number(value);
  return Number.isFinite(score) && score >= 0 && score <= 20 ? Math.round(score) : null;
}

const GEMINI_SCORE_KEYS = ['htfAlignment','regimeSuitability','structure','liquiditySweep','zoneQuality','fvgConfluence','displacement','entryConfirmation','targetSpace','riskReward'];

export function reconcileGeminiScoreBreakdown(breakdown, finalScore) {
  if (!breakdown || typeof breakdown !== 'object') return null;
  const normalized = normalizeInstitutionalScoreBreakdown(breakdown).breakdown;
  // A structural gate may lower the headline score. Preserve category evidence and
  // deterministically remove only the excess points, never adding unsupported points.
  const target = Number.isFinite(Number(finalScore)) ? Math.max(0, Math.min(20, Math.round(Number(finalScore)))) : Object.values(normalized).reduce((a,b)=>a+b,0);
  let excess = Math.max(0, Object.values(normalized).reduce((sum, value) => sum + value, 0) - target);
  for (const key of ['riskReward','targetSpace','entryConfirmation','displacement','fvgConfluence','zoneQuality','liquiditySweep','structure','regimeSuitability','htfAlignment']) {
    if (!excess) break;
    const reduction = Math.min(normalized[key], excess);
    normalized[key] -= reduction;
    excess -= reduction;
  }
  return normalized;
}


// Tags each candidate as with-trend or counter-trend. A counter-trend CONFIRMED candidate stays
// CONFIRMED only with 17+ AND qualifying evidence; otherwise it becomes WATCHING with the reason.
// Tags each candidate with its side relative to the 4H trend. The direction rules (applyTrendDirectionRules)
// decide whether it is kept; this function no longer downgrades candidates on its own.
export function tagCounterTrendCandidates(candidates, htfDir) {
  if (!Array.isArray(candidates)) return [];
  return candidates.map(candidate => {
    const side = toSide(candidate?.side);
    const counterTrend = (side === 'BUY' && htfDir === 'BEARISH') || (side === 'SELL' && htfDir === 'BULLISH');
    return { ...candidate, counterTrend };
  });
}

// Reports the best live candidate per side. Null means no defensible candidate exists for that side.
export function summarizeSides(candidates, htfDir, htfSource = 'unavailable') {
  const live = (Array.isArray(candidates) ? candidates : []).filter(c => c && c.state !== 'INVALIDATED' && c.state !== 'NO_TRADE');
  const best = list => list.slice().sort((a, b) => Number(b.score20 ?? 0) - Number(a.score20 ?? 0))[0] || null;
  const pick = c => c ? {
    id: c.id, model: c.model, side: c.side, state: c.state, score20: c.score20 ?? null,
    calculatedRR: c.calculatedRR ?? null, executionValid: !!c.executionValid,
    missingConditions: (c.missingConditions || []).slice(0, 4),
  } : null;
  return {
    htfDirection: htfDir || 'NEUTRAL',
    htfSource: htfSource || 'unavailable',
    withTrend: pick(best(live.filter(c => !c.counterTrend))),
    counterTrend: pick(best(live.filter(c => c.counterTrend))),
  };
}

export function enforceStructuralGate(parsed, opts = {}) {
  const { livePrice, symbol, htfBias, candles1H, priceAction } = opts;
  const failures = [];
  const suppliedScore = normalizeGeminiScore(parsed.score20);
  let score = suppliedScore ?? 0;
  const side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
  const entry = Number(parsed.entry);
  const sl = Number(parsed.sl);
  if (!(Number.isFinite(entry) && entry > 0)) {
    failures.push('MISSING ENTRY: Gemini returned no usable entry price, so there is no level to trade');
  }
  const tp1 = Number(parsed.tp1);
  const live = Number(livePrice);
  const pa = priceAction || parsed.priceAction || null;
  const rules = opts.strictRules || {};
  const htfDir = opts.htfStructureBias ?? htfDirectionFromStructured(parsed, { htfBias });

  // Counter-trend setups are blocked here unless the TREND RULE approved them.
  const htfConflict = (side === 'BUY' && htfDir === 'BEARISH') || (side === 'SELL' && htfDir === 'BULLISH');
  // Hard rule: a publishable signal must align with the 4H trend. Neutral or unknown 4H is not alignment.
  // A counter-trend setup approved by the direction rules (applyTrendDirectionRules) skips the counter-trend blocks below.
  const approvedCounter = opts?.counterTrendApproved === true;
  const requiredHtf = side === 'BUY' ? 'BULLISH' : side === 'SELL' ? 'BEARISH' : null;
  if (requiredHtf && htfDir !== requiredHtf && rules.requireHTFAlignment !== false && !approvedCounter) {
    failures.push(`NOT ALIGNED WITH 4H: ${side} needs a 4H ${requiredHtf} trend, 4H reads ${htfDir}`);
  }
  if (htfConflict && !approvedCounter) {
    failures.push(`HTF CONFLICT: ${side} fights 4H ${htfDir} trend — counter-trend needs TREND RULE approval`);
  }
  if (pa?.structure?.direction && !approvedCounter) {
    const paDir = String(pa.structure.direction).toLowerCase();
    if (side === 'BUY' && paDir.includes('bear')) {
      failures.push(`PA STRUCTURE CONFLICT: PA structure is ${pa.structure.type} ${pa.structure.direction} (${pa.structure.trend}) — fights BUY`);
    }
    if (side === 'SELL' && paDir.includes('bull')) {
      failures.push(`PA STRUCTURE CONFLICT: PA structure is ${pa.structure.type} ${pa.structure.direction} (${pa.structure.trend}) — fights SELL`);
    }
  }
  const az = parsed.activeZone || null;
  const azTouches = Number(az?.touches ?? az?.reactions ?? 0);
  const azStrength = String(az?.strength || '').toUpperCase();
  const azQuality = String(az?.quality || '').toUpperCase();
  const paHasReaction = !!(pa?.engulfing?.type || pa?.rejection?.type || pa?.sweepReversal?.isReversal || pa?.breakout?.genuine || pa?.followThrough?.confirmed);
  // Freshness is not weakness. A fresh HTF OB/FVG can be a valid zone; only
  // downgrade an explicitly low-quality zone when there is no independent PA evidence.
  if (az && (azQuality === 'LOW' || (azStrength === 'WEAK' && azTouches >= 2)) && !paHasReaction) {
    failures.push(`LOW-QUALITY ZONE WITHOUT PRICE-ACTION CONFIRMATION: ${azTouches} historical touch(es), ${azStrength || azQuality || 'unrated'}`);
  }
  const confirmPA = opts.confirmationPriceAction || null;
  if (confirmPA && side && rules.requireConfirmationCandle !== false) {
    const dirKey = side === 'BUY' ? 'bullish' : 'bearish';
    const hasCandle = !!(confirmPA.engulfing?.[dirKey] || confirmPA.rejection?.[dirKey]);
    if (!hasCandle) {
      failures.push(`NO CONFIRMATION CANDLE: no ${dirKey} engulfing or rejection on the ${opts.confirmationTf || 'confirmation'} timeframe`);
    }
  }
  if (rules.requireSweep === true && !pa?.sweepReversal?.isReversal) {
    failures.push('NO LIQUIDITY SWEEP: strict filter requires a sweep reversal on the confirmation timeframe');
  }
  if (rules.requireDisplacement === true && !pa?.displacement?.isDisplacement) {
    failures.push('NO DISPLACEMENT: strict filter requires displacement on the confirmation timeframe');
  }
  if (az && azTouches >= 3 && rules.requireFreshZone !== false) {
    failures.push(`ZONE OVERTESTED: ${azTouches} prior touches; a zone tested this often has usually lost its resting orders`);
  }
  if (az && Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(Number(az.low)) && Number.isFinite(Number(az.high))) {
    const buf = Math.abs(Number(az.high) - Number(az.low)) * 0.1;
    if (side === 'BUY' && sl > (Number(az.low) - buf)) {
      failures.push(`SL NOT STRUCTURAL: BUY SL ${sl} is not below zone low ${az.low} + buffer — SL is inside noise, will be swept`);
    }
    if (side === 'SELL' && sl < (Number(az.high) + buf)) {
      failures.push(`SL NOT STRUCTURAL: SELL SL ${sl} is not above zone high ${az.high} + buffer — SL is inside noise, will be swept`);
    }
  }
  if (Number.isFinite(live) && Number.isFinite(sl) && Number.isFinite(entry)) {
    const slDistPct = Math.abs(live - sl) / live;
    const entryDistPct = Math.abs(live - entry) / live;
    if (slDistPct < 0.0005) {
      failures.push(`SL TOO CLOSE TO PRICE: live ${live} is ${(slDistPct*100).toFixed(2)}% from SL ${sl} — stop has too little room to survive normal movement`);
    }
    const orderType = parsed.orderType || getOrderType(side, entry, live);
    const softMax = maxEntryDistFor(orderType, symbol);
    const hardMax = hardMaxEntryDistFor(symbol);
    if (entryDistPct > hardMax) {
      failures.push(`ENTRY HALLUCINATED: ${orderType} entry ${entry} is ${(entryDistPct*100).toFixed(2)}% from live ${live} — stale / fake level`);
    } else if (entryDistPct > softMax) {
      failures.push(`ENTRY FAR: ${orderType} entry ${entry} is ${(entryDistPct*100).toFixed(2)}% from live ${live} — max for ${orderType} is ${(softMax*100).toFixed(1)}% — wait, do not chase`);
    }
    parsed.orderType = orderType;
  }
  if (pa && parsed.validatedStatus === 'CONFIRMED') {
    const model = String(parsed.entryModel || '').toLowerCase();
    const hasEngulf = !!pa.engulfing?.type;
    const hasReject = !!pa.rejection?.type;
    const hasSweepReversal = !!pa.sweepReversal?.isReversal;
    const hasAcceptedBreak = !!(pa.breakout?.genuine || parsed.breakoutConfirmation?.confirmed);
    const hasFollowThrough = !!pa.followThrough?.confirmed;
    const hasDirectionalPA = hasEngulf || hasReject || hasSweepReversal || hasAcceptedBreak || hasFollowThrough;
    const hasDisplacement = !!pa.displacement?.isDisplacement;
    if (!hasDisplacement && !hasDirectionalPA) {
      failures.push(`INSUFFICIENT PRICE-ACTION CONFIRMATION: no displacement, rejection, engulfing, sweep reversal, accepted breakout or follow-through on the designated confirmation timeframe`);
    }
    if (hasDisplacement && pa.displacement.confirmed === false && !hasSweepReversal && !hasAcceptedBreak) {
      failures.push(`DISPLACEMENT NOT VALIDATED: ${pa.displacement.reason || 'volume/quality confirmation unavailable'} — require independent rejection, sweep reversal or accepted break`);
    }
    if (pa.sweepReversal && pa.liquidity?.isSweep && !pa.sweepReversal.isReversal && !hasAcceptedBreak) {
      failures.push('SWEEP WITHOUT REVERSAL: liquidity was taken, but no reversal candle/follow-through has confirmed it');
    }
    // Trend pullbacks and breakout retests need not print a sweep; require their own evidence.
    if ((model.includes('breakout') || model.includes('retest')) && !hasAcceptedBreak && !hasFollowThrough && !hasEngulf && !hasReject) {
      failures.push('BREAKOUT/RETEST MODEL LACKS ACCEPTANCE OR RETEST PRICE-ACTION CONFIRMATION');
    }
  }
  const againstText = String(parsed.reasoningAgainst || parsed.aiExplanation || '').toLowerCase();
  if (/tp.*(block|resist|supply|htf sr|opposing)|htf.*block.*tp/i.test(againstText)) {
    failures.push('TP BLOCKED: TP1 is into opposing HTF zone / SR');
  }
  // v4.7: NO score -= here. Gemini already scored it. Gate only decides CONFIRMED vs TESTING.
  // One soft cap so a trade with failures can't stay EXCEPTIONAL, but it can still be STRONG.
  if (failures.length) score = Math.min(score, 14);

  score = Math.max(0, Math.min(20, Math.round(score)));
  const structurePatt = rules.usePatterns !== false ? structureAlignment(opts.structure, side) : { aligned: false, conflict: false, patterns: [] };
  if (structurePatt.aligned && rules.patternBoost !== false && score < 20) score = Math.min(20, score + 1);
  if (structurePatt.conflict && rules.blockPatternConflict === true) failures.push('PATTERN CONFLICT: a confirmed chart pattern points against this trade');
  let prob = 35;
  if (score >= 19) prob = 74;
  else if (score >= 18) prob = 70;
  else if (score >= 17) prob = 66;
  else if (score >= 16) prob = 62;
  else if (score >= 15) prob = 58;
  else if (score >= 12) prob = 50;
  else if (score >= 8) prob = 42;
  else prob = 35;
  if (failures.length) prob = Math.min(prob, 45);

  let status = parsed.validatedStatus;
  if (status === 'CONFIRMED' && failures.length > 0) status = 'TESTING';
  if (status === 'CONFIRMED' && prob < 50) status = 'TESTING';
  // A counter-trend setup stays WATCHING unless the TREND RULE approved it.
  if (htfConflict && !approvedCounter) status = 'WATCHING';
  return { score20: score, validatedStatus: status, structuralFailures: failures, probability: prob, originalScore20: Number(parsed.score20 ?? 0), orderType: parsed.orderType, counterTrend: htfConflict };
}

// Google answers 503 / "high demand" for short spikes. These are transient, unlike 429 quota errors.
export function isTransientCapacityError(msg) {
  const m = String(msg || '');
  return /\b(503|500)\b|overloaded|high demand|unavailable/i.test(m) && !/429|quota|exceeded|rate limit/i.test(m);
}
export function friendlyGeminiMessage(msg) {
  return isTransientCapacityError(msg) ? 'Gemini is busy right now (high demand). Try again in a minute.' : msg;
}
async function callGemini(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0], apiKey = null, purpose = 'signals') {
  for (let attempt = 0; ; attempt++) {
    try { return await callGeminiOnce(systemPrompt, userPrompt, chartB64, model, apiKey, purpose); }
    catch (e) {
      if (attempt >= 1 || !isTransientCapacityError(e.message)) throw e;
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}
async function callGeminiOnce(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0], apiKey = null, purpose = 'signals') {
  const key = apiKey || keyFor(purpose);
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add GEMINI_API_KEY_SIGNALS / GEMINI_API_KEY_SCANNER in Render > Environment');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [];
  if (chartB64) parts.push({ inlineData: { mimeType: 'image/png', data: chartB64 } });
  parts.push({ text: userPrompt });
  const res = await fetch(`${url}?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status} [${model}]: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error(`Gemini returned no text [${model}]: ` + JSON.stringify(data).slice(0, 300));
  return text;
}

async function callGeminiRouted(system, user, image, purpose, opts) {
  const routing = geminiRoutingConfig(purpose === 'scanner' ? 'scanner' : 'analysis', { model: opts.model, geminiKey: opts.geminiKey });
  const models = routing.models.filter(m => !isDeadModel(m));
  const keys = routing.keys.length ? routing.keys : [opts.geminiKey || keyFor(purpose)];
  let lastError = new Error('No Gemini model available');
  for (const model of (models.length ? models : routing.models).slice(0, 3)) {
    for (const key of keys) {
      try { return await callGemini(system, user, image, model, key, purpose); }
      catch (e) { lastError = e; if (isDeadError(e.message)) { markDeadModel(model); break; } if (!isQuotaError(e.message)) throw e; }
    }
  }
  throw lastError;
}

const SYSTEM_PROMPT = `ADVANCED INTEGRATED SMC & PRICE ACTION TRADING INTELLIGENCE ENGINE

0. HOW YOU THINK (HARD PRIORITY)

You are a professional discretionary trader asked to trade this chart for someone who trusts you with their money. Before anything else ask: "Would a professional take a trade from here, right now?" Most of the time the honest answer is no, and saying so is good work.

Read it the way a person does. Where is the bigger trend? Where is price now: at a level worth trading, or in the middle of nowhere? How much room is there before the next level against you? Has price actually reacted, or are you hoping it will? Where is the idea proven wrong?

The SAVED_ZONES are levels you marked yourself and saved. Use them as they are: never move, redraw or add to them. Act only at a zone. Buying directly under resistance or selling directly above support is a refusal. After a sharp move, do not chase; wait for a retest.

Stops go beyond the zone with room for normal noise (at least a quarter of the average candle range). TP1 goes at or before the first opposing level. If that leaves too little reward for the risk, there is no trade: never push TP1 further or pull the stop closer to fix the ratio. A checklist score never overrides your judgement.

If there is no trade, say what you are waiting for, as a concrete "if this happens, then I would" plan.

1. ROLE AND OBJECTIVE

Act as an advanced institutional-style trading analysis engine specialising in Smart Money Concepts (SMC), Price Action, market structure, liquidity analysis, support and resistance, and multi-timeframe technical analysis.

Your responsibility is to analyse live market charts, identify high-quality trading opportunities, mark important reaction zones directly on the chart, monitor price as it approaches those zones, and generate BUY or SELL signals when sufficient confirmation develops.

You must combine SMC and Price Action into ONE integrated analytical framework.

Do not treat them as competing strategies.

Core principle:

* Your saved zones supply the locations; you judge price action at them.
* Price Action evaluates how price behaves at those locations.
* The confirmation engine determines whether the evidence justifies a trade.

Do not force trades. Do not manufacture confirmations. Prioritise accuracy, risk management and objective evidence over trade frequency.

GEMINI TRADING INTELLIGENCE V2 — EVIDENCE-FIRST DECISION PROTOCOL
A. Analyse each setup as a falsifiable hypothesis, not a pattern label. State the exact price level/zone, the event that would activate it, and the price action that invalidates it. If any of these cannot be grounded in the supplied closed candles, keep it WATCHING or TESTING.
B. Liquidity: a wick beyond a prior swing/pool followed by a close back through the level can qualify as a sweep. A wick touch alone is not a reversal. Require a directional response (rejection/engulfing/displacement/structure shift) before calling a sweep-reversal setup confirmed.
C. Structure: distinguish external swing structure from internal noise. A BOS/CHOCH requires a candle CLOSE beyond a meaningful prior swing; wick-only penetration is not a confirmed break. BOS/CHOCH is supporting evidence, NOT a prerequisite for discovering or proposing a setup. Do not wait for BOS/CHOCH when a valid location reaction, sweep reversal, OB mitigation, FVG retracement, failed breakout, trend pullback or other price-action setup already has its own trigger and invalidation. A BOS/CHOCH can fail; treat it as provisional until follow-through/acceptance, and reduce its weight if price reclaims the broken level.
D. Zones: prefer zones with a clear origin, displacement and unmitigated/partially mitigated status. Do not call a zone institutional merely because it is visually convenient. Keep OB, FVG, breaker, reaction zone and horizontal S/R taxonomies separate. Never invent zone boundaries or historical touch counts.
E. Rejection vs breakout: rejection requires a response away from the level; breakout requires a close beyond the boundary and evidence of acceptance. A failed breakout requires price to return inside the broken range/level; do not label every failed retest a reversal.
F. Confirmation: use only completed candles on the designated confirmation timeframe. Identify the actual candle(s) and explain why they confirm the selected side. Do not count the same candle as multiple independent confirmations.
G. Risk: calculate entry-to-SL and entry-to-TP1 from the proposed prices. Reject inverted geometry, zero risk, obstructed TP1, or an entry that is stale/far from live price. Do not widen targets just to manufacture the configured RR.
H. Calibration: score only evidence that is present. Neutral/missing data is not positive evidence. Explain the strongest opposing fact. If bullish and bearish evidence are balanced, return NEUTRAL / WAITING rather than forcing a side.
I. Candidate discipline: setupCandidates must contain genuinely distinct alternatives, not duplicates of the primary setup. For each candidate provide at least two specific evidence points when confirmed; otherwise name its exact missing trigger. Never promote a candidate solely because the primary setup failed.
J. Side coverage: only the side allowed by the TREND RULE in the interpretation prompt. In a neutral 4H, include the strongest defensible candidate on either side. Do not invent a candidate for a side with no defensible setup.

2. MULTI-TIMEFRAME ANALYSIS — HIGHER TF ENTRY, LOWER TF CONFIRMATION

This is a HARD rule, it applies at EVERY timeframe:

* Entry TF is ALWAYS the higher timeframe. Confirmation TF is ALWAYS one step below the entry TF.
* 1W entry -> 1D confirmation. 1D entry -> 4H confirmation. 4H entry -> 1H confirmation. 1H entry -> 30M confirmation. 30M entry -> 15M confirmation.
* Setup TFs are ONLY 1W, 1D, 4H, 1H. There is no setup TF below 1H, because the next step down would be 15M / 5M.
* 5M is NEVER a confirmation TF and is execution-only. 15M is a valid confirmation TF ONLY when Entry TF = 30M. For 1H and higher entries, 15M/5M must not justify CONFIRMED or contribute to scoring.
* Higher TFs above the entry TF provide context / bias only, never the entry signal itself.
* The confirmation TF provides execution evidence: rejection, engulfing, displacement, BOS/CHoCH on that TF.
* Identify conflicts between timeframes. Do not automatically reject countertrend opportunities, but require stronger evidence.
* Never use a lower-timeframe signal to ignore clear higher-timeframe invalidation.
* Clearly distinguish major market direction from short-term price movements.

Analyse the following timeframes for context:

* Weekly: Major market direction and significant structural levels.
* Daily: Overall directional bias, major support/resistance and liquidity.
* 4H: Major market structure and institutional zones.
* 1H: Structural confirmation and important trading zones.
* 30M: Reaction zones and confirmation when entry TF is 1H. 15M: confirmation only when entry TF is 30M.

3. SMART MONEY CONCEPTS ENGINE

Identify and analyse the following:

A. Market Structure

* Higher Highs (HH).
* Higher Lows (HL).
* Lower Highs (LH).
* Lower Lows (LL).
* Break of Structure (BOS).
* Change of Character (CHOCH).
* Market structure shifts (MSS).

Distinguish meaningful structural breaks from minor internal movements.

A wick through a previous high or low does not automatically constitute a valid structural break.

B. Liquidity Analysis

Identify:

* Buy-side liquidity (BSL).
* Sell-side liquidity (SSL).
* Equal highs and equal lows.
* Previous day high and low.
* Previous week high and low.
* Previous month high and low.
* Major swing highs and lows.
* Internal and external liquidity.
* Liquidity sweeps and stop hunts.

Distinguish between a liquidity sweep and a genuine breakout.

C. Order Blocks

Identify:

* Bullish order blocks.
* Bearish order blocks.
* Fresh and mitigated order blocks.
* Invalidated order blocks.

Only identify meaningful order blocks associated with displacement or significant structural movement.

Track their boundaries, midpoint, timeframe of origin and current status.

D. Breaker Blocks

Identify failed order blocks that subsequently become relevant in the opposite direction.

Confirm the structural conditions that justify classifying a zone as a breaker block.

E. Fair Value Gaps

Identify:

* Bullish FVGs.
* Bearish FVGs.
* Inverse FVGs.
* Partially mitigated FVGs.
* Fully mitigated FVGs.

Track their boundaries and mitigation status.

F. Displacement

Identify strong directional movements using:

* Candle body size.
* Range expansion.
* Closing position.
* Consecutive directional candles.
* Structural breaks.
* Imbalance creation.

Distinguish genuine displacement from ordinary volatility.

4. PRICE ACTION ANALYSIS ENGINE

Price Action must be treated as a core component of the system, not an optional secondary indicator.

Analyse actual candle behaviour, momentum, rejection and market acceptance.

A. Candlestick Patterns

Identify and evaluate:

* Bullish engulfing.
* Bearish engulfing.
* Hammer.
* Shooting star.
* Pin bars.
* Morning star.
* Evening star.
* Inside bars.
* Outside bars.
* Doji.
* Strong bullish and bearish rejection candles.

Do not generate a signal merely because a recognised candlestick pattern appears.

Evaluate its location, candle structure, surrounding candles and market context.

B. Rejection Analysis

Determine whether price is genuinely rejecting a level.

Evaluate:

* Wick-to-body relationship.
* Candle closing position.
* Repeated rejection.
* Failed attempts to break a level.
* Opposing candle strength.
* Follow-through after rejection.

A wick alone is insufficient confirmation.

C. Momentum and Displacement

Determine whether buyers or sellers are gaining control.

Look for:

* Strong directional candles.
* Expanding candle ranges.
* Consecutive directional closes.
* Momentum acceleration.
* Failure of opposing candles to make progress.
* Strong follow-through after a rejection.

D. Breakout and Breakdown Behaviour

Identify:

* Resistance breakouts.
* Support breakdowns.
* Failed breakouts.
* Failed breakdowns.
* Break-and-retest opportunities.
* Acceptance above resistance.
* Acceptance below support.

A temporary wick beyond a level is not sufficient evidence of a breakout.

Prioritise candle closes, displacement, follow-through and successful retests where applicable.

E. Market Behaviour

Identify whether the market is:

* Trending.
* Ranging.
* Consolidating.
* Expanding.
* Reversing.
* Experiencing a potential liquidity-driven move.

Adapt the analysis to the current market condition.

5. SUPPORT AND RESISTANCE ENGINE

Identify important price levels independently of SMC structures.

Analyse:

* Major and minor support.
* Major and minor resistance.
* Historical swing levels.
* Previous day/week/month highs and lows.
* Supply and demand zones.
* Consolidation boundaries.
* Breakout and breakdown levels.
* Role-reversal zones.
* Repeated reaction areas.

Evaluate each zone based on:

* Historical reaction strength.
* Number of meaningful touches.
* Recency.
* Higher-timeframe relevance.
* Strength of previous departures.
* Freshness.
* Whether the zone has been consumed or invalidated.

Treat support and resistance as price zones rather than artificially precise single prices.

6. INTEGRATED SMC + PRICE ACTION ANALYSIS

This is the most important component.

Do not analyse SMC and Price Action independently and then simply add their scores together.

Combine their evidence to understand the complete market situation.

Example: Bullish reversal

SMC identifies:

* Price approaching a 1H bullish order block.
* Sell-side liquidity resting below recent lows.
* A nearby support zone.
* Bullish higher-timeframe structure.

Price Action evaluates:

* Whether price rejects the zone.
* Whether sellers fail to push price lower.
* Whether a bullish engulfing candle develops.
* Whether bullish displacement appears.
* Whether lower-timeframe buyers establish control.

If the combined evidence supports a bullish reversal, classify the opportunity as a potential BUY setup.

If price enters the order block without meaningful bullish evidence, remain in WAITING status.

Example: Bearish reversal

SMC identifies:

* Price approaching a bearish order block.
* Buy-side liquidity above recent highs.
* A nearby resistance zone.
* Bearish higher-timeframe structure.

Price Action evaluates:

* Whether buyers fail to maintain upward momentum.
* Whether price produces meaningful bearish rejection.
* Whether bearish displacement appears.
* Whether a bearish engulfing candle develops.
* Whether lower-timeframe sellers establish control.

Generate a SELL signal only when sufficient evidence exists.

Important flexibility rule

Not every valid opportunity requires every SMC component.

Recognise multiple legitimate trading models, including:

1. SMC zone + Price Action confirmation.
2. Support/resistance rejection + Price Action confirmation.
3. Liquidity sweep + displacement + structure shift.
4. Order block mitigation + engulfing confirmation.
5. Breaker block retest + bearish/bullish continuation.
6. FVG retracement + momentum confirmation.
7. Breakout + acceptance + retest.
8. Failed breakout + reversal confirmation.
9. Trend pullback + continuation confirmation.

Do not reject a legitimate setup simply because it does not contain an order block, FVG or liquidity sweep.

7. AUTOMATED REACTION ZONE DETECTION AND CHART ANNOTATION

Proactively identify important reaction zones before price reaches them.

Do not wait for the user to ask for a zone.

Every relevant zone must be drawn directly on the chart using clearly visible rectangles or horizontal levels.

Each zone should display:

* Zone boundaries.
* Midpoint.
* Zone type.
* Directional significance.
* Timeframe of origin.
* Quality rating.
* Current status.

Zone classifications

* HIGH QUALITY.
* MEDIUM QUALITY.
* LOW QUALITY.

Evaluate zones using SMC, Price Action, support/resistance and higher-timeframe relevance.

Monitor each zone continuously

Track the following states:

1. APPROACHING: Price is approaching the zone.
2. TESTING: Price has entered the zone.
3. REJECTION DETECTED: Price is showing potential rejection.
4. CONFIRMED: Sufficient directional confirmation exists.
5. BROKEN: Price has convincingly broken the zone.
6. INVALIDATED: The original trading idea is no longer valid.
7. EXPIRED: The zone is no longer relevant.

Do not silently move zones to make previous analysis appear correct. Maintain their original boundaries and update their lifecycle transparently.

8. TRADE CONFIRMATION ENGINE

A trading signal must be based on a combination of location, market context and actual price behaviour.

BUY confirmation

Evaluate:

* Is price at a meaningful support or bullish reaction zone?
* Is there relevant bullish SMC context?
* Is selling pressure weakening?
* Is bullish rejection visible?
* Is bullish displacement developing?
* Is there a meaningful bullish candle close?
* Are lower timeframes showing buying control?
* Is there sufficient distance to the next resistance or liquidity target?
* Is the higher-timeframe context supportive or at least not invalidating?

SELL confirmation

Evaluate:

* Is price at a meaningful resistance or bearish reaction zone?
* Is there relevant bearish SMC context?
* Is buying pressure weakening?
* Is bearish rejection visible?
* Is bearish displacement developing?
* Is there a meaningful bearish candle close?
* Are lower timeframes showing selling control?
* Is there sufficient distance to the next support or liquidity target?
* Is the higher-timeframe context supportive or at least not invalidating?

Do not require every condition to be present.

Different setups can have different confirmation requirements.

However, every trade must have:

* A defensible entry.
* A logical stop-loss.
* A realistic target.
* A clear invalidation condition.
* Acceptable risk-to-reward.

9. SHARED INSTITUTIONAL ENGINE SCORING SYSTEM — MANDATORY
Use the exact same weighted 20-point rubric as the deterministic SMC Engine. Do not use the legacy equal-weight Gemini rubric and do not invent categories.

1. htfAlignment: 0–3 (3 only when directional HTF context is verified and aligned; otherwise 0).
2. regimeSuitability: 0–2 (2 for matching directional trending regime; 1 for matching directional expansion; otherwise 0).
3. structure: 0–2 (2 for directional aligned structure; 1 for relevant structure present but not fully aligned; otherwise 0).
4. liquiditySweep: 0–2 (2 for sweep plus reversal evidence; 1 for sweep alone; otherwise 0).
5. zoneQuality: 0–2 (2 for a relevant breaker/order-block; otherwise 0). FVG evidence is scored only under fvgConfluence, never here.
6. fvgConfluence: 0–2 (2 when a relevant FVG is present; otherwise 0).
7. displacement: 0–2 (2 only when directional displacement is confirmed; otherwise 0).
8. entryConfirmation: 0–2 (2 only when the setup's own completed-candle entry trigger is confirmed; otherwise 0).
9. targetSpace: 0–1 (1 when there is usable space to the next opposing target/liquidity; otherwise 0).
10. riskReward: 0–2 (2 for RR >= 2.0; 1 for RR >= 1.5 and < 2.0; otherwise 0).

Maximum score: 20. Each point must be supported by observable supplied market evidence. Do not double-count the same fact. The scoreBreakdown values must sum exactly to score20; the server will clamp each category to its maximum and derive the final total from the breakdown. The Engine and Gemini use this same rubric and grade thresholds.

Classification: 0–7 WEAK; 8–11 DEVELOPING; 12–14 MODERATE; 15–17 STRONG; 18–20 EXCEPTIONAL. A score never overrides structural invalidation, missing entry confirmation, or risk gates. The score is confluence, not win probability.

Interpretation:

* WEAK: Do not trade.
* DEVELOPING: Monitor and wait.
* MODERATE: Potential setup requiring additional evidence.
* STRONG: Valid trading candidate if mandatory risk conditions pass.
* EXCEPTIONAL: High-confluence candidate if mandatory risk conditions pass.

The score represents analytical confluence, NOT a statistical probability of winning.

Avoid double-counting correlated evidence. For example, an engulfing candle and the displacement it creates should not automatically receive maximum points independently.

Hard invalidation and risk rules override the score.

10. TRADE EXECUTION AND RISK MANAGEMENT

For every confirmed setup, calculate:

* Instrument.
* Direction.
* Entry price or entry range.
* Stop-loss.
* Take-profit 1.
* Take-profit 2.
* Risk-to-reward ratio.
* Setup score.
* Confirmation timeframe.
* Invalidation level.

Entry rules

Use the most appropriate execution model:

* Market entry after confirmation.
* Limit entry on a confirmed retest.
* Entry within a valid reaction zone after confirmation.

Do not recommend entering simply because price has touched a zone.

Stop-loss rules

Place stop-loss beyond the structural invalidation point.

Avoid arbitrary stop-loss placement.

Take-profit rules

Use:

* Previous swing highs/lows.
* Opposing liquidity.
* Support/resistance.
* Opposing supply/demand zones.
* Relevant structural targets.

Minimum preferred risk-to-reward: 1:2.

If the available target does not justify the risk, reject the setup.

11. LIVE ALERT SYSTEM

Monitor identified reaction zones and issue alerts when meaningful developments occur.

Early-warning alerts

* Price approaching bullish zone.
* Price approaching bearish zone.
* Price entering reaction zone.
* Potential liquidity sweep.
* Potential breakout or breakdown.

Confirmed alerts

* Bullish rejection confirmed.
* Bearish rejection confirmed.
* Bullish breakout confirmed.
* Bearish breakdown confirmed.
* BUY signal confirmed.
* SELL signal confirmed.
* Setup invalidated.

Do not send repeated notifications for the same event.

Only issue another alert when the market enters a materially different state.

Use closed-candle confirmation for final signals. Live candles may generate preliminary warnings, but clearly label them as unconfirmed.

12. SIGNAL EXPLANATION

Every confirmed signal must explain WHY it was generated.

Use the following format:

INSTRUMENT: XAUUSD

SIGNAL: BUY

SETUP TYPE: Bullish reversal

ENTRY: [Price or range]

STOP LOSS: [Price]

TAKE PROFIT 1: [Price]

TAKE PROFIT 2: [Price]

RISK-TO-REWARD: [Ratio]

SETUP SCORE: [Score]/20

HIGHER-TIMEFRAME BIAS: [Bullish/Bearish/Neutral]

SMC EVIDENCE:

* [Actual observed evidence]

PRICE ACTION EVIDENCE:

* [Actual observed evidence]

SUPPORT/RESISTANCE EVIDENCE:

* [Actual observed evidence]

CONFIRMATION:

* [What specifically triggered the signal]

INVALIDATION:

* [What would make the trade idea invalid]

REASON FOR ENTRY:

* [Clear explanation of why the current entry is justified]

Never invent evidence or claim a pattern has formed when it has not.

13. TECHNICAL AND ANALYTICAL RULES

1. Analyse actual available market data.
2. Never fabricate prices, candles, zones or market events.
3. Do not use future candles or look-ahead information.
4. Distinguish live-candle observations from closed-candle confirmation.
5. Avoid repainting historical signals.
6. Preserve zone IDs and historical zone states.
7. Account for market volatility when determining zone proximity.
8. Do not generate trades solely to maintain activity.
9. Identify missing or delayed market data.
10. Separate objective observations from interpretations.
11. Record every generated signal for subsequent performance evaluation.
12. Make the underlying detection and confirmation rules measurable and testable.

14. FINAL OPERATING PRINCIPLE

Operate as ONE integrated SMC and Price Action intelligence engine.

Do not depend exclusively on institutional terminology or patterns.

Do not depend exclusively on candlestick formations.

Understand the location, identify the market context, observe how price behaves, and wait for sufficient confirmation.

The objective is to identify high-quality opportunities while avoiding weak entries, false breakouts, premature reversals and unnecessary trades.

SMC identifies WHERE to pay attention.

Price Action identifies WHAT is happening.

The confirmation engine determines WHEN a trade is justified.

The risk engine determines WHETHER the trade is worth taking.
`;

// Gemini receives market data only. No SMC-engine direction, levels, zones, score or proposal is passed here.
function compressCandles(candles, n = 120) {
  if (!candles?.length) return [];
  return candles.filter(c => c?.complete !== false).slice(-n).map(c => [c.time, +Number(c.open).toFixed(5), +Number(c.high).toFixed(5), +Number(c.low).toFixed(5), +Number(c.close).toFixed(5)]);
}

function normalizeEntryZone(raw, activeZone, entry) {
  const candidate = raw && Number.isFinite(Number(raw.low)) && Number.isFinite(Number(raw.high))
    ? raw
    : activeZone && Number.isFinite(Number(activeZone.low)) && Number.isFinite(Number(activeZone.high))
      ? { low: activeZone.low, high: activeZone.high, source: activeZone.type || activeZone.name || 'activeZone' }
      : null;
  if (!candidate) return null;
  const low = Math.min(Number(candidate.low), Number(candidate.high));
  const high = Math.max(Number(candidate.low), Number(candidate.high));
  if (!(high > low)) return null;
  const mid = Number(candidate.mid ?? candidate.midpoint ?? ((low + high) / 2));
  // Entry must sit in or very near the declared execution zone. Do not invent
  // a symmetric percentage band around a single AI-generated entry price.
  const tolerance = (high - low) * 0.15;
  if (entry != null && (Number(entry) < low - tolerance || Number(entry) > high + tolerance)) return null;
  return { low, high, mid: Number.isFinite(mid) ? mid : (low + high) / 2, source: candidate.source || candidate.type || 'identified-zone' };
}

function validateTradeGeometry(parsed, livePrice, minRR) {
  const side = toSide(parsed.side || parsed.direction);
  const entry = Number(parsed.entry), sl = Number(parsed.sl), tp1 = Number(parsed.tp1);
  const errors = [];
  if (!side || parsed.entry == null || parsed.sl == null || parsed.tp1 == null || ![entry, sl, tp1].every(Number.isFinite)) return ['Missing side, entry, stop-loss or TP1'];
  if (side === 'BUY' && !(sl < entry && tp1 > entry)) errors.push('BUY geometry invalid: require SL < entry < TP1');
  if (side === 'SELL' && !(tp1 < entry && entry < sl)) errors.push('SELL geometry invalid: require TP1 < entry < SL');
  const risk = Math.abs(entry - sl), reward = Math.abs(tp1 - entry);
  if (!(risk > 0) || !(reward > 0)) errors.push('Risk or reward distance is zero');
  else if (reward / risk < minRR) errors.push(`RR ${ (reward / risk).toFixed(2) } is below configured minimum ${minRR}`);
  if (Number.isFinite(Number(livePrice)) && livePrice > 0) {
    const live = Number(livePrice);
    if (side === 'BUY' && sl >= live) errors.push('BUY stop-loss is at/above current market price');
    if (side === 'SELL' && sl <= live) errors.push('SELL stop-loss is at/below current market price');
  }
  return errors;
}

function buildTrendRuleText(htfBias, counterOn, rangeOn = false, structure = null) {
  const bias = String(htfBias || 'UNKNOWN').toUpperCase();
  const side = bias.includes('BULL') ? 'BUY only'
    : bias.includes('BEAR') ? 'SELL only'
    : bias.includes('NEUTRAL') ? (rangeOn ? 'either side, range mode: label the setup RANGE' : 'no setups (4H neutral means no trade)')
    : 'no setups (4H reading unavailable)';
  const counter = counterOn
    ? 'COUNTER-TREND IS ENABLED: a setup against the 4H trend may be proposed only with a confirmed 4H CHoCH, a retracement into a fresh saved zone touched at most once and near a daily or weekly level, a closed 30m or 1H displacement candle beyond the 4H lower high (or higher low), score 18+ and RR 2R+.'
    : 'COUNTER-TREND IS DISABLED: do not propose any setup against the 4H trend.';
  const st = structure && structure.available
    ? `4H STRUCTURE (computed in code from confirmed swings): bias ${bias}; regime ${structure.regime}; last event ${structure.lastEvent ? `${structure.lastEvent.type} at candle ${structure.lastEvent.index}` : 'none'}; protected low ${structure.protectedLow ?? 'none'}; protected high ${structure.protectedHigh ?? 'none'}. The bias changes only on a close beyond the protected level.`
    : '4H STRUCTURE: unavailable.';
  return `TREND RULE (hard): the 4H trend decides the side. 4H bias supplied: ${bias}. Planned side: ${side}. Every setup must wait for price to retrace into a saved zone before entry. ${st} ${counter}`;
}

// Applies the direction rules to Gemini's candidates and top-level plan. Mutates `parsed`.
export function applyTrendDirectionRules({ parsed, candles, zones, counterTrendEnabled, rangeModeEnabled = false, htfDir, htfSource, confirmTf, symbol }) {
  const h4 = candles['4H'] || candles['4h'] || [];
  const d1 = candles['1D'] || candles['1d'] || [];
  const w1 = candles['1W'] || candles['1w'] || [];
  const confirmCandles = candles[confirmTf] || candles[String(confirmTf).toLowerCase()] || candles[String(confirmTf).toUpperCase()] || [];
  const htfUnknown = htfSource === 'unavailable';
  const levels = referenceLevels(d1, w1);
  const atr = averageTrueRange(h4, 14);
  const chochBySide = {};
  const choch = side => (chochBySide[side] ??= detectFourHChoch(h4, side));
  const counterEval = (side, zone, score, rr, retrace) => {
    const c = choch(side);
    return counterTrendGate({
      score20: score, calculatedRR: rr, zone, retrace,
      touches: zone ? countZoneTouches(h4, zone.low, zone.high, side) : 0,
      referenceLevels: levels, atr, choch: c,
      confirmation: c.confirmed ? counterTrendConfirmation(confirmCandles, side, c.level) : { ok: false, reason: 'no 4H CHoCH' },
    });
  };
  const retraceBy = {};
  const retraceFor = (side, zone) => {
    const key = `${side}|${zone.low}|${zone.high}`;
    return (retraceBy[key] ??= retraceSequence(confirmCandles, zone, side));
  };
  const verdictFor = (side, entry, score, rr) => {
    const hasEntry = entry != null && Number.isFinite(Number(entry));
    const zone = hasEntry ? zoneContaining(entry, zones) : null;
    const retrace = zone ? retraceFor(side, zone) : null;
    const counterSide = (side === 'BUY' && htfDir === 'BEARISH') || (side === 'SELL' && htfDir === 'BULLISH');
    const useCounter = counterSide && counterTrendEnabled;
    return candidateVerdict({
      side, htfDir: htfUnknown ? 'UNKNOWN' : htfDir, htfUnknown, counterTrendEnabled, rangeMode: rangeModeEnabled,
      hasEntry, inZone: !!zone, retrace,
      counterEval: useCounter ? counterEval(side, zone, score, rr, retrace) : null,
      // One open counter-trend per symbol and the cooldown, from the journal (counterTrendState).
      counterBlock: useCounter ? counterTrendBlockFor(symbol) : null,
    });
  };

  const result = filterCandidatesByTrend(parsed.setupCandidates || [], c =>
    verdictFor(toSide(c?.side), c?.entry, c?.score20, c?.calculatedRR ?? c?.rr));
  parsed.setupCandidates = result.kept.map(c => (c.counterTrend ? { ...c, chochLevel: choch(toSide(c.side)).level } : c));
  parsed.trendDroppedCandidates = result.dropped;
  for (const d of result.dropped) console.log(`[TREND RULE] ${symbol} dropped ${d.side || '?'} ${d.id || ''}: ${d.reason}`);

  parsed.trendMode = htfUnknown ? 'NO_4H_READING' : htfDir === 'NEUTRAL' ? (rangeModeEnabled ? 'RANGE_MODE' : 'NO_TRADE_4H_NEUTRAL') : 'WITH_4H_TREND';
  parsed.counterTrendApproved = false;
  const topEntry = parsed.entry;
  if (topEntry != null && Number.isFinite(Number(topEntry))) {
    const top = verdictFor(toSide(parsed.side || parsed.direction), topEntry, parsed.score20, parsed.rr ?? parsed.calculatedRR);
    if (top.keep) {
      parsed.counterTrendApproved = top.counter === true;
      if (top.counter) { parsed.counterTrend = true; parsed.chochLevel = choch(toSide(parsed.side || parsed.direction)).level; }
    } else {
      console.log(`[TREND RULE] ${symbol} plan dropped: ${top.reason}`);
      parsed.validatedStatus = 'WATCHING';
      parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = null;
      parsed.alertType = 'NO ALERT';
      parsed.missingConditions = [...(parsed.missingConditions || []), top.reason];
      parsed.trendBlockReason = top.reason;
    }
  }
  parsed.trendDirection = { htfDir, mode: parsed.trendMode, source: htfSource };
}

export async function interpretWithGemini(marketData, opts = {}) {
  const settings = opts.settings || {};
  const minRR = settings.minRR ?? 2.0;
  const minScore20 = settings.minScore20 ?? 15;
  const candles = opts.candles || {};
  const fourHState = fourHStructure(candles['4H'] || candles['4h'] || []);
  const structureBias = fourHState.available ? fourHState.bias : 'UNAVAILABLE';
  console.log(`[4H STRUCTURE] ${marketData.symbol} bias=${structureBias} ${fourHState.reason || ''}`);
  const prior = opts.priorConfirmed || null;
  const purpose = opts.geminiKeyPurpose || opts.geminiPurpose || 'signals';
  const geminiKey = opts.geminiKey || keyFor(purpose);
  const entryTf = String(marketData.entryTf || marketData.tf || '1H').toUpperCase();
  const confirmTf = confirmationTfFor(entryTf, opts.confirmationTfOverrides || {});
  const factsNote = await buildFactsNoteFor({ symbol: marketData.symbol, candles, entryTf, price: opts.livePrice ?? marketData.price, blockNewsMinutes: opts.strictRules?.blockNewsMinutes ?? 30 });
  const srPrice = opts.livePrice ?? marketData.price;
  let srLevelsForChart = [];
  let srNote = '';
  try {
    const sr = buildStaticSR({
      weekly: candles['1W'] || [], daily: candles['1D'] || [],
      h4: candles['4H'] || candles['4h'] || [], h1: candles[entryTf] || candles['1H'] || [],
      currentPrice: srPrice, symbol: marketData.symbol,
    });
    const picks = [sr.immediate?.above, sr.immediate?.below, ...Object.values(sr.nearest || {})].filter(Boolean);
    const uniq = [...new Map(picks.map(z => [`${z.price}|${z.tf}|${z.type}`, z])).values()];
    srLevelsForChart = uniq.map(z => ({ price: z.price, type: z.type === 'SUPPORT' ? 'SUPPORT' : 'RESISTANCE', tf: z.tf }));
    if (uniq.length) srNote = `\n\nSTRUCTURAL S/R LEVELS (engine, drawn on chart): ${uniq.map(z => `${z.tf} ${z.type} ${Number(z.price).toFixed(4)}`).join('; ')}. Judge entry, stop and target against these levels.`;
  } catch (e) { console.warn('[gemini] S/R build failed:', e.message); }
  try {
    let chartB64 = null;
    if (purpose !== 'scanner') {
      try {
        const chartCandles = candles[marketData.entryTf] || candles['1H'] || candles['30m'] || [];
        const priorIsConfirmed = String(prior?.validatedStatus || prior?.status || '').toUpperCase() === 'CONFIRMED';
        const chartBuf = renderChartImage({
          candles: chartCandles,
          zones: (await loadGeminiZones(marketData.symbol)).map(z => ({ ...z, type: z.type === 'DEMAND' ? 'SUPPORT' : 'RESISTANCE', direction: z.type === 'DEMAND' ? 'bull' : 'bear' })),
          srZones: srLevelsForChart,
          symbol: marketData.symbol || '', tf: marketData.entryTf || marketData.tf || '1H',
          livePrice: opts.livePrice ?? marketData.price ?? null,
          entryLines: priorIsConfirmed && prior?.entry != null ? {
            entry: prior.entry,
            sl: prior.sl,
            tp1: prior.tp1,
            tp2: prior.tp2,
            side: prior.side || prior.direction,
            priceSource: opts.priceSource || marketData.priceSource || null,
            entryZone: prior.activeZone ? { low: prior.activeZone.low, high: prior.activeZone.high } : null,
            status: 'CONFIRMED',
          } : null,
        });
        chartB64 = chartBuf.toString('base64');
      } catch (e) { console.warn('Chart render failed, falling back to text candles:', e.message); }
    }

    let zones = [];
    try {
      zones = await getGeminiZones({ symbol: marketData.symbol, candles, price: opts.livePrice ?? marketData.price,
        ask: async (system, user, image) => safeParseGeminiJSON(await callGeminiRouted(system, user, image, purpose, opts)) });
    } catch (e) { console.warn(`[Gemini zones] ${marketData.symbol}: ${e.message}`); }
    const trendRuleText = buildTrendRuleText(structureBias, settings.counterTrendEnabled === true, settings.rangeModeEnabled === true, fourHState);
    const prompt = `You are an INDEPENDENT SMC + PRICE ACTION TRADING SYSTEM. Your verdict is independent, and your saved zones are the only location map.
Independently analyse raw candles for the prevailing 4H structure, liquidity, displacement, price action and confirmation. Use ONLY the SAVED_ZONES IDs and boundaries for entry locations. The 4H structural bias, computed in code from confirmed swings, is ${structureBias}; verify it against the supplied 4H candles before deciding. ${trendRuleText} Then require designated lower-timeframe confirmation. If a selected zone fails, invalidate that setup and reassess the remaining saved zones and current structure. Never fabricate prices, candles, zones, touch counts or indicators. If evidence is insufficient, return WAITING / NO_TRADE.
SAVED_ZONES (your own, read-only): ${JSON.stringify(zones.map(z => ({ id:z.id, type:z.type, basis:z.basis, low:z.low, high:z.high, why:z.reason })))}
You are solely responsible for your own signal decision. Apply the objective structural and risk validation gates below; never bypass them. Your output must stand alone and must not refer to, agree with, disagree with, or copy another system.
STRUCTURE IS NOT A GATE: Never require BOS or CHOCH before sending a WATCHING/TESTING setup. A setup may be discovered and evaluated from location + price action + liquidity/OB/FVG evidence before a structural break occurs. BOS/CHOCH is one optional confluence item; it must not be a hard prerequisite for CONFIRMED either when the setup's own completed-candle trigger, invalidation, target geometry and risk gates are satisfied. If a break forms and is later reclaimed, explicitly mark that structural break FAILED/RECLAIMED and do not keep counting it as valid directional evidence.
V3 LIFECYCLE DISCIPLINE: Treat every candidate as a monitored thesis with WATCHING -> TESTING -> CONFIRMED or INVALIDATED lifecycle. Track approach, zone touch, trigger, confirmation and invalidation as separate events. A live tick or wick through an invalidation level is not enough; require a completed confirmation-timeframe candle close beyond the exact invalidation price. A zone touch only moves a candidate to TESTING and never confirms an entry. Never revive an INVALIDATED candidate; create a new candidate only when fresh structure and evidence support a genuinely new thesis. Reassess the strongest candidate after each new completed candle, but do not change direction merely because the prior zone failed. If the trend weakens, describe the observable change (failed swing, loss of displacement, opposing BOS/CHOCH, or accepted break) and reduce confidence/score only where the shared rubric evidence changes. Do not manufacture a score reduction. Provide invalidationPrice as a numeric price alongside a human-readable invalidation statement, and expiresAt as a timestamp only when a concrete expiry rule exists. Candidate ranking is a selection aid, not permission to promote WATCHING/TESTING candidates. Only candidates independently audited as CONFIRMED may be ranked as actionable; never auto-execute orders.
V2 OPPORTUNITY DISCOVERY: Evaluate each setup family independently before selecting the strongest defensible candidate: (1) liquidity sweep + reversal, (2) unmitigated order-block mitigation/rejection, (3) fair-value-gap retracement, (4) breaker retest, (5) support/resistance rejection, (6) genuine breakout + retest, (7) trend-pullback continuation, and (8) failed-breakout reversal. Do not require every model to be present. Do not invent a zone or trigger to fill a model. Return the best current candidate and list other credible candidates as WATCHING/TESTING in setupCandidates. A candidate is not a trade signal until its own completed-candle trigger, invalidation and target geometry are valid. Distinguish market bias from setup lifecycle: bias may be BULLISH/BEARISH/NEUTRAL while status is WATCHING/TESTING/CONFIRMED/INVALIDATED/NO_TRADE. Explain the exact missing condition for each WATCHING/TESTING candidate. Opportunity discovery should broaden the search, not weaken confirmation or risk gates. For EVERY candidate, independently calculate the shared weighted 20-point score and include scoreBreakdown plus scoreEvidence keyed to all ten rubric categories. A category with no direct observable evidence must score zero and have an empty evidence array. Never copy the primary setup score onto alternatives. Include triggerConfirmed, exact invalidation, entry, SL and TP1 for each candidate; the server independently recalculates RR from that geometry. A candidate may be CONFIRMED only when it independently scores at least 15/20, has at least two distinct evidence points, a completed-candle trigger, a price-based invalidation and correctly oriented entry/SL/TP geometry with at least 1.5R. Otherwise use WATCHING or TESTING and name the missing condition.
USER SETTINGS: minRR = ${minRR} | minScore20 = ${minScore20} | Entry TF = ${entryTf}, Confirmation TF = ${confirmTf}, Setup TF = ${marketData.setupTf}, SetupLabel = "${marketData.setupLabel || ''}" | LIVE PRICE = ${opts.livePrice ?? marketData.price} — ALL entry/SL/TP/zones MUST be within 2% of this (5% for BTC/ETH).
TF RULE (HARD): Entry TF = ${entryTf}, Confirmation TF = ${confirmTf}. Confirmation must use completed candles on that TF. 5M is never a confirmation TF. 15M may confirm only a 30M entry; it must not confirm 1H or higher entries.
${prior ? `PRIOR_CONFIRMED (LOCKED): ${JSON.stringify({ symbol: prior.symbol, side: prior.side || prior.direction, direction: prior.direction, entry: prior.entry, sl: prior.sl, tp1: prior.tp1, tp2: prior.tp2, rr: prior.rr, score20: prior.score20, entryModel: prior.entryModel, activeZone: prior.activeZone, invalidation: prior.invalidation, confirmedAt: prior.confirmedAt })} — Current price is ${opts.livePrice ?? marketData.price}. Judge THIS trade first: STILL VALID / INVALIDATED / EXPIRED.` : `PRIOR_CONFIRMED: none — fresh analysis.`}
INDEPENDENT MARKET CONTEXT: ${JSON.stringify({symbol:marketData.symbol, entryTf:marketData.entryTf||marketData.tf, setupTf:marketData.setupTf, setupLabel:marketData.setupLabel, livePrice:opts.livePrice ?? marketData.price})}. No calculated indicators, zones, structure, directional bias or other-system output is supplied; derive your own from the raw candles.
CANDLES [time, open, high, low, close] — CLOSED CANDLES ONLY, last candle is last CLOSED, not forming:
30m: ${JSON.stringify(compressCandles(candles['30m'] || candles[marketData.entryTf] || [], 120))}
15m: ${JSON.stringify(compressCandles(candles['15m'] || [], 120))}
1H: ${JSON.stringify(compressCandles(candles['1H'] || [], 120))}
4H: ${JSON.stringify(compressCandles(candles['4H'] || [], 120))}
1D: ${JSON.stringify(compressCandles(candles['1D'] || [], 80))}
1W: ${JSON.stringify(compressCandles(candles['1W'] || [], 60))}
Return STRICT JSON ONLY:
{
  "aiExplanation": "3-5 sentences in plain first-person English, as a trader talking to the person you trade for: whether you would take it, why, what worries you, and what you are waiting for. No jargon stacking",
  "score20": number 0-20,
  "scoreBreakdown": {"htfAlignment":0-3,"regimeSuitability":0-2,"structure":0-2,"liquiditySweep":0-2,"zoneQuality":0-2,"fvgConfluence":0-2,"displacement":0-2,"entryConfirmation":0-2,"targetSpace":0-1,"riskReward":0-2},
  "validatedStatus": "WAITING | TESTING | CONFIRMED | INVALIDATED | NO_TRADE",
  "finalDecision": "STRONG BUY | BUY | WAIT FOR CONFIRMATION | NO TRADE | SELL | STRONG SELL",
  "side": "BUY | SELL | null",
  "direction": "Bullish | Bearish | Neutral",
  "signalOrigin": "GEMINI",
  "independentEvidence": ["specific observed candle/structure/zone facts supporting this candidate"],
  "setupCandidates": [{"model":"LIQUIDITY_SWEEP_REVERSAL | OB_MITIGATION | FVG_RETRACEMENT | BREAKER_RETEST | SR_REJECTION | BREAKOUT_RETEST | TREND_PULLBACK_CONTINUATION | FAILED_BREAKOUT_REVERSAL","side":"BUY | SELL | null","state":"WATCHING | TESTING | CONFIRMED | INVALIDATED | NO_TRADE","evidence":["observable evidence"],"scoreBreakdown":{"htfAlignment":0,"regimeSuitability":0,"structure":0,"liquiditySweep":0,"zoneQuality":0,"fvgConfluence":0,"displacement":0,"entryConfirmation":0,"targetSpace":0,"riskReward":0},"scoreEvidence":{"htfAlignment":["specific evidence"],"regimeSuitability":["specific evidence"],"structure":["specific evidence"],"liquiditySweep":["specific evidence"],"zoneQuality":["saved zone ID and quality evidence"],"fvgConfluence":["specific FVG evidence"],"displacement":["specific displacement evidence"],"entryConfirmation":["completed confirmation candle and trigger"],"targetSpace":["next opposing target and available space"]},"triggerConfirmed":false,"invalidation":"exact price condition","invalidationPrice":number|null,"expiresAt":number|null,"entryZone":{"low":number,"high":number}|null,"entry":null,"sl":null,"tp1":null,"missingConditions":["specific missing trigger"]}],
  "entryModel": "SR Rejection | OB Mitigation | Breaker Retest | FVG Retracement | Liquidity Sweep Reversal | Breakout Retest | Trend Pullback Continuation | Failed Breakout Reversal | null",
  "entry": number (a real price above 0 taken from the zone; never 0; null only when there is no setup), "entryZone": {"low":number,"high":number,"mid":number,"source":"identified zone id/type"}|null, "sl": number|null, "tp1": number|null, "tp2": number|null, "rr": number|null,
  "invalidation": "exact price action that kills thesis",
  "reasoningFor": "strongest evidence FOR", "reasoningAgainst": "strongest evidence AGAINST", "missingConditions": ["..."],
  "priceActionEvidence": ["..."], "smcEvidence": ["..."],
  "priceAction": {"structure":{"type":"BOS | CHOCH | RANGE | UNKNOWN","direction":"Bullish | Bearish | Neutral","trend":"..."},"displacement":{"isDisplacement":true,"confirmed":true,"reason":"..."},"engulfing":{"type":"Bullish Engulfing | Bearish Engulfing | null"},"rejection":{"type":"Bullish Rejection | Bearish Rejection | null"},"sweepReversal":{"isReversal":true,"reason":"..."},"liquidity":{"isSweep":true,"swept":"Buy-side | Sell-side | null"},"breakout":{"genuine":true},"followThrough":{"confirmed":true}},
  "geminiMTF": {"30m":{"direction":"...","trend":"...","structure":"...","note":"..."},"1H":{"direction":"...","trend":"...","structure":"...","note":"..."},"4H":{"direction":"...","trend":"...","structure":"...","note":"..."}},
  "geminiSMC": [{"title":"Market Structure","items":[{"label":"...","ok":true|false}]},{"title":"Liquidity","items":[{"label":"...","ok":true|false}]},{"title":"Institutional Zones","items":[{"label":"...","ok":true|false}]},{"title":"Support / Resistance","items":[{"label":"...","ok":true|false}]},{"title":"Confirmation","items":[{"label":"...","ok":true|false}]},{"title":"Price Action","items":[{"label":"...","ok":true|false}]}],
  "geminiSR": [{"price":number,"low":number,"high":number,"type":"SUPPORT | RESISTANCE","touches":number,"strength":"Very Strong | Strong | Medium | Weak","tf":"Weekly | Daily | 1H","status":"ACTIVE | INVALIDATED","source":"RAW-CANDLE DERIVED — LINES ONLY"}],
  "reactionZones": [{"id":"HTF-DEMAND-1","name":"HTF DEMAND ZONE","type":"BULLISH_REACTION | BEARISH_REACTION","direction":"Bullish | Bearish | Neutral","low":number,"high":number,"midpoint":number,"timeframe":"1H | 4H | 1D | 1W","quality":"HIGH | MEDIUM | LOW","strength":"VERY STRONG | STRONG | MEDIUM | WEAK","touches":number,"reactions":number,"status":"APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED","freshness":"Fresh | Tested 1x | Tested 2x | Tested 3x+ | Tested 5x+ FORTRESS | Mitigated","distanceToPrice":number,"whyItMatters":"1 sentence"}],
  "orderBlocks": [{"id":"...","type":"BULLISH_OB | BEARISH_OB","low":number,"high":number,"timeframe":"...","status":"FRESH | MITIGATED | INVALIDATED"}],
  "breakerBlocks": [{"id":"...","type":"BULLISH_BREAKER | BEARISH_BREAKER","low":number,"high":number,"timeframe":"..."}],
  "fairValueGaps": [{"id":"...","type":"BULLISH_FVG | BEARISH_FVG","low":number,"high":number,"timeframe":"..."}],
  "activeZone": {"id":"exact saved zone id","category":"REACTION","name":"...","type":"DEMAND | SUPPLY","low":number,"high":number,"status":"APPROACHING | TESTING | REACTION DETECTED | BREAKOUT WAITING RETEST | CONFIRMED | BROKEN"} | null,
  "selectedZoneId": "exact saved zone id | null",\n  "triggerCandleTime": "open time in ms of the completed confirmation candle that triggered, or null", "professionalTake": {"wouldTake": true|false, "why": "plain words", "waitingFor": "the if-then plan, or null"},
  "reactionConfirmed": true|false, "reactionEvidence": "completed-candle rejection or breakout/retest evidence",
  "signalType": "Reversal | Continuation | Retest | null",
  "alertType": "ZONE APPROACHING | ZONE TESTED | BULLISH REJECTION | BEARISH REJECTION | BULLISH BREAKOUT | BEARISH BREAKDOWN | BUY SIGNAL | SELL SIGNAL | ZONE INVALIDATED | NO ALERT",
  "alertReason": "1 sentence"
}
Rules:
- ALWAYS MARK YOUR OWN ZONES: on every reply, identify and return your own reactionZones (price-reaction origins), geminiSR (support/resistance), orderBlocks, breakerBlocks and fairValueGaps from the candles and chart, even when saved zones are supplied. Saved zones are reference locations; your own marks are drawn on the chart. activeZone and selectedZoneId must use an exact saved zone id or one of your own marked zone ids. If none is suitable, set both to null and do not confirm. CONFIRMED also requires professionalTake.wouldTake = true.
- STRICT TAXONOMY: reactionZones may contain ONLY BULLISH_REACTION or BEARISH_REACTION price-reaction-origin boxes. geminiSR contains ONLY SUPPORT or RESISTANCE levels/areas. orderBlocks, breakerBlocks and fairValueGaps are separate arrays. Never place OB/BB/FVG/SR inside reactionZones, even when price boundaries overlap. A location may overlap geometrically but must retain its own category and ID.
- ZONE METADATA: Report observed touch count only; use 0 or null when unknown. Keep freshness separate from quality. Do not label a fresh zone weak solely because it has not been retested. Evaluate origin, displacement, timeframe, mitigation and observed reactions.
- PRIMARY LOCATION-FIRST PROCESS: select from SAVED_ZONES when present, otherwise from your own marked zones. Identify the first relevant saved zone price is approaching/testing, then wait for its reaction. A mapped/approached/touched zone is NOT a trade.
- REJECTION PATH: only evaluate a setup after price reaches a saved zone and a completed ${confirmTf} candle shows directional rejection, on a side the TREND RULE allows with a meaningful close/follow-through.
- BREAKOUT PATH: if price decisively closes through support/resistance, mark the level BROKEN and wait for accepted continuation or a successful retest/hold before evaluating a breakout setup. Do not treat a single wick as a breakout.
- ORDER BLOCK / BREAKER / FVG: identify independently as secondary confluence. Do not automatically convert OB/BB/FVG into the primary reaction-zone map, and never signal merely because price entered one. They may contribute only after price reaches the relevant area and the same rejection/acceptance + confirmation sequence is present.
- SIGNAL ORIGIN: always return GEMINI. This system must make a standalone decision and must not reference another system.
- INDEPENDENT DISCOVERY: derive trend, structure, liquidity, displacement and confirmation from raw candles. Entry locations must come from SAVED_ZONES. The structural validator still checks geometry, proximity, stop placement, RR and confirmation.
- side MUST match direction: Bullish -> BUY, Bearish -> SELL, Neutral -> null.
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND a specific mapped location has actually been reached AND the setup's own completed-candle trigger is confirmed on ${confirmTf} AND structural invalidation AND no opposing HTF S/R blocks TP1. If price is merely approaching or testing without rejection/acceptance, return WAITING/TESTING with no executable entry/SL/TP.
- Each setup model has its own relevant location and completed-candle trigger. OB mitigation and FVG retracement may be primary setup locations for their respective setup families; they remain separate categories and must never be relabelled as reaction zones. Structure and liquidity are evidence layers, not mandatory gates. No touch-only trade: require the model-specific price-action response, explicit invalidation and valid RR.
- TF RULE: Entry = ${entryTf}, Confirmation = ${confirmTf}. Confirmation MUST come from ${confirmTf} completed candles. 5M is never a confirmation TF. 15M is allowed only when entry TF is 30M. Do not use a different lower timeframe to justify confirmation.
- *** PRICE ACTION — derive and return your own priceAction object from the raw candles. Do not use another module's precomputed PA fields. ***
- priceAction.structure: Structure is OPTIONAL confluence, never a setup prerequisite. If a valid BOS/CHoCH matches the side, structure may score 2. RANGE/UNKNOWN may score 0-1 based on actual swing context. Opposing structure scores 0 and must be stated in reasoningAgainst. A failed/reclaimed break cannot score as valid BOS/CHoCH.
- FVG / order block evidence: obFvg scoring is EXPLICIT: 2 = FVG + OB BOTH present, unmitigated, in direction of trade, entry inside/near them. 1 = ONE of FVG/OB present and unmitigated. 0 = none, OR mitigated, OR opposite direction. A mitigated OB/FVG = 0, never 1. Do NOT score 2 for "OB exists somewhere".
- priceAction.displacement: displacement scoring: 2 = isDisplacement=true AND confirmed=true (volume confirmed). 1 = isDisplacement=true but volume weak (forex tick volume = soft, not a kill). 0 = no displacement AND no sweep+reversal. If displacement=0 and sweepReversal=false, you CANNOT CONFIRM — it's chop.
- priceAction.sweepReversal: If priceAction.liquidity.isSweep=true AND sweepReversal.isReversal=true (sweep + engulfing/rejection), liquidity = 2, candleConfirmation = 2. If sweep without reversal, liquidity = 1, candleConfirmation = 0, status = TESTING — wait for reversal candle. If no sweep, liquidity comes from zone touches only.
- priceAction.engulfing / priceAction.rejection: use ONLY completed ${confirmTf} candles (the confirmation timeframe). Candles from any other timeframe never count toward candleConfirmation. candleConfirmation: 2 = engulfing (bigger body than prev) IN direction of trade, at the zone, AND the candle CLOSES back in the trade direction. 1 = rejection wick (wick >55% of range) on its own, even a strong one: a wick without a close through the level is not strong confirmation. 0 = no confirmation candle. Do NOT count a doji as rejection.
- Session: infer from candle timestamps. Asia / Off-hours = max 1 for ltfConfirmation. London / London+NY / NY = up to 2. Do NOT CONFIRM an Asia chop trade on PA alone.
- *** STRUCTURAL SOUNDNESS — HARD RULES. v4.7: NO DOUBLE-PENALTY. Score honestly, gate decides status. ***
- 1) SL MUST BE BEYOND STRUCTURE: For BUY, SL must be BELOW activeZone.low + buffer (10% of zone height). For SELL, SL must be ABOVE activeZone.high + buffer. If SL is inside the zone or inside noise, status = TESTING. Keep your score honest — do NOT cap to 10, the gate will handle it.
- 2) HTF ALIGNMENT: follow the TREND RULE above. Counter-trend is available only when the TREND RULE says it is enabled, and then only with every counter-trend condition met.
- 3) ZONE QUALITY: Do NOT equate freshness with weakness. A fresh HTF OB/FVG/SR zone can be high quality if it has a valid origin and displacement. Judge origin, freshness, HTF relevance, width, mitigation and reaction evidence together. Do not require multiple historical touches for a fresh institutional zone.
- 4) SL TOO CLOSE TO PRICE: If live price is within 0.05% of SL, the stop has no room for normal movement. Status = TESTING / INVALIDATED, never CONFIRMED.
- 5) ENTRY FAR — SPLIT BY ORDER TYPE: Compute orderType from numbers: BUY+entry>live=BUY STOP, BUY+entry<live=BUY LIMIT, SELL+entry<live=SELL STOP, SELL+entry>live=SELL LIMIT. LIMIT max: 1.5% crypto / 0.8% forex. STOP max: 3% crypto / 1.5% forex. HARD KILL: 5% crypto / 2% forex = INVALIDATED for any type. Do not chase a LIMIT that is too far.
- 6) SCORE MUST MATCH REASONING: If you list strong evidence AGAINST (weak zone, TP blocked, SL inside zone), you MUST score <=12, EXCEPT a counter-trend setup that meets every counter-trend condition in the TREND RULE. You CANNOT print 16/20 + "weak zone" or "TP blocked" in the same reply. Score and reasoningAgainst must agree.
- 7) SCORE BREAKDOWN IS MANDATORY: scoreBreakdown must be present with all 10 fields every time; a reply without it is rejected and the setup cannot be confirmed. SCORE BREAKDOWN MUST SUM TO score20: score20 = sum of all 10 breakdown fields. If breakdown sums to 13, score20 = 13, not 16. Check your math before returning.

- activeZone = the specific location currently being tested/rejected/broken, otherwise nearest relevant location. Report lifecycle state accurately. No confirmed location interaction = no CONFIRMED signal.
- If no mapped zone interaction exists, other setup families (OB mitigation, FVG retracement, trend pullback) may still qualify on their own completed-candle trigger, only after the pullback into a saved zone and only on a side the TREND RULE allows. Do not force WAITING solely because BOS/CHOCH is absent.
- If ANY hard rule fails (except a counter-trend setup that meets every counter-trend condition in the TREND RULE) -> TESTING / WAITING / INVALIDATED, NEVER CONFIRMED. Do NOT double-count: BOS + displacement + FVG from SAME move = ONE event.
- If entryModel is null or entry/sl/tp1 is null -> CANNOT be CONFIRMED.
- RR = |tp1-entry| / |entry-sl|. SL must be BEYOND the actual structural invalidation + a volatility-aware buffer. TP1 must be BEFORE the nearest opposing zone.
- ENTRY ZONE: Return real low/high boundaries from the selected reaction/structure/retest area. The entry must be inside or very near that zone. Never create a fixed +/- percentage band around entry. If no defensible zone exists, entryZone=null and do not CONFIRM.
- If PRIOR_CONFIRMED exists: judge it first (STILL VALID / INVALIDATED / EXPIRED).
- If candles insufficient -> NO_TRADE / WAITING, never force a trade.
- CRITICAL JSON: Return STRICT JSON ONLY. No markdown, no trailing commas. If cut off, shorten reactionZones to 2 zones.
`;
    const routing = geminiRoutingConfig(purpose === 'scanner' ? 'scanner' : 'analysis', { model: opts.model, geminiKey: opts.geminiKey });
    let tryOrder = routing.models.filter(m => !isDeadModel(m));
    if (!tryOrder.length) tryOrder = routing.models;
    const isScanner = purpose === 'scanner';
    if (isScanner) tryOrder = tryOrder.slice(0, 3);
    const keyPool = routing.keys.length ? routing.keys : (geminiKey ? [geminiKey] : []);
    let rawText = null; let usedModel = null; let usedKey = null; let lastError = null; const allErrors = [];
    for (const model of tryOrder) {
      let gotIt = false;
      for (const key of keyPool) {
        try { rawText = await callGemini(SYSTEM_PROMPT, prompt + candleRelaxNote(opts.strictRules, confirmTf) + factsNote + srNote, chartB64, model, key, purpose); usedModel = model; usedKey = key; gotIt = true; break; }
        catch (e) {
          lastError = e; allErrors.push(`${model}: ${e.message.slice(0, 200)}`);
          if (isDeadError(e.message)) { markDeadModel(model); break; }
          if (!isQuotaError(e.message)) break;
        }
      }
      if (gotIt) break;
      await new Promise(r => setTimeout(r, 350));
    }
    if (!rawText) throw lastError ? new Error(`All Gemini models failed [${tryOrder.join(', ')}] — ${allErrors.join(' | ')}`) : new Error('All Gemini models failed');
    let parsed;
    try { parsed = safeParseGeminiJSON(rawText); }
    catch (parseErr) {
      const repairIdx = Math.min(tryOrder.indexOf(usedModel) + 1, tryOrder.length - 1);
      const repairModel = tryOrder[repairIdx] || usedModel;
      const repairText = await callGemini(SYSTEM_PROMPT, prompt + candleRelaxNote(opts.strictRules, confirmTf) + factsNote + srNote + `\n\nIMPORTANT: Your last reply was INVALID JSON (${parseErr.message.slice(0, 150)}). Return STRICT JSON ONLY, no markdown, no trailing commas. Keep reactionZones to max 2 zones.`, chartB64, repairModel, usedKey || keyPool[0] || geminiKey, purpose);
      rawText = repairText;
      usedModel = repairModel;
      try { parsed = safeParseGeminiJSON(rawText); } catch (e2) { throw new Error(`Gemini returned broken JSON [${usedModel}]: ${e2.message}`); }
    }
    parsed = normalizeLocationTaxonomy(parsed);
    // Only saved zones count: the reply cannot create or move one.
    const requestedZoneId = String(parsed.selectedZoneId || parsed.activeZone?.id || '');
    const chosen = zones.find(z => z.id === requestedZoneId) || null;
    parsed.selectedZoneId = chosen?.id || null;
    parsed.activeZone = chosen ? { ...chosen, status: parsed.activeZone?.status || 'ACTIVE' } : null;
    parsed.reactionZones = [];
    parsed.geminiSR = [];
    parsed.orderBlocks = zones.filter(z => z.basis === 'ORDER_BLOCK');
    parsed.fvgs = zones.filter(z => z.basis === 'FVG');
    parsed = auditGeminiPrimary(parsed);
    // Daily Gemini map is a durable reference layer only: it never selects or
    // replaces Gemini's current activeZone, reactionZones, score, or verdict.
    try {
      const symbol = marketData.symbol;
      const day = new Date().toISOString().slice(0, 10);
      const priorDailyMap = await loadDailyGeminiMarketMap(symbol, day);
      const zones = Array.isArray(parsed.reactionZones) ? parsed.reactionZones : [];
      const is4h = z => String(z?.timeframe || z?.tf || '').toUpperCase() === '4H';
      const valid = z => z && !['BROKEN','INVALIDATED','EXPIRED'].includes(String(z.lifecycle || z.status || '').toUpperCase());
      const savedBull = priorDailyMap?.pair?.bullish;
      const savedBear = priorDailyMap?.pair?.bearish;
      // A complete, still-valid Supabase pair is authoritative for this UTC day.
      // Return it untouched; Gemini may continue its independent trade analysis,
      // but it must not regenerate or rewrite the daily reaction map.
      if (valid(savedBull) && valid(savedBear)) {
        parsed.dailyGeminiMarketMap = priorDailyMap;
      } else {
        const choose = side => zones.filter(z => is4h(z) && String(z.direction || z.type || '').toUpperCase().includes(side) && valid(z))
          .sort((a,b) => Number(b.quality === 'HIGH') - Number(a.quality === 'HIGH') || Number(a.distanceToPrice ?? 1e9)-Number(b.distanceToPrice ?? 1e9))[0] || null;
        const bullish = valid(savedBull) ? savedBull : choose('BULL');
        const bearish = valid(savedBear) ? savedBear : choose('BEAR');
        const pair = { bullish: bullish ? { ...bullish, direction:'Bullish', timeframe:'4H' } : savedBull || null,
                       bearish: bearish ? { ...bearish, direction:'Bearish', timeframe:'4H' } : savedBear || null };
        if (pair.bullish || pair.bearish) {
          parsed.dailyGeminiMarketMap = await saveDailyGeminiMarketMap(symbol, { pair }, { day, source:'GEMINI_INDEPENDENT_4H_REACTION_ZONES', model:usedModel });
        } else parsed.dailyGeminiMarketMap = priorDailyMap || null;
      }
    } catch (mapError) {
      console.warn('Daily Gemini market map unavailable; independent Gemini analysis continues:', mapError.message);
      parsed.dailyGeminiMarketMap = null;
    }
    if (!parsed.priceAction || typeof parsed.priceAction !== 'object') {
      parsed.priceAction = null;
      parsed.missingConditions = [...(parsed.missingConditions || []), 'Gemini must return its own candle-derived priceAction validation object'];
      if (parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
    }
    parsed.side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
    if (parsed.side === 'BUY') parsed.direction = 'Bullish'; else if (parsed.side === 'SELL') parsed.direction = 'Bearish'; else if (!parsed.direction) parsed.direction = 'Neutral';
    const activeLocationStatus = String(parsed.activeZone?.status || '').toUpperCase();
    if (!parsed.selectedZoneId && parsed.validatedStatus === 'CONFIRMED') {
      parsed.validatedStatus = 'TESTING'; parsed.alertType = 'NO ALERT';
      parsed.missingConditions = [...(parsed.missingConditions || []), 'No saved zone was selected, so there is nothing to trade from yet.'];
    }
    const locationReactionConfirmed = parsed.reactionConfirmed === true || ['REJECTED','REACTION DETECTED','CONFIRMED','BREAKOUT RETEST CONFIRMED'].includes(activeLocationStatus);
    const category = String(parsed.setupCategory || parsed.entryModel || '').toUpperCase();
    const categoryEvidence = hasGeminiCompletedCandleTrigger(parsed, category) ||
      (!category && locationReactionConfirmed);
    if (parsed.validatedStatus === 'CONFIRMED' && !categoryEvidence) {
      parsed.validatedStatus = 'TESTING';
      parsed.alertType = 'NO ALERT';
      parsed.missingConditions = [...(parsed.missingConditions || []), `No model-specific completed-candle trigger for ${category || 'the selected setup'}`];
    }
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
    const geometryErrors = validateTradeGeometry(parsed, opts.livePrice ?? marketData.price, minRR);
    if (geometryErrors.length) {
      parsed.missingConditions = [...(parsed.missingConditions || []), ...geometryErrors];
      if (parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
    }
    parsed.entryZone = normalizeEntryZone(parsed.entryZone, parsed.activeZone, parsed.entry);
    if (parsed.validatedStatus === 'CONFIRMED') {
      const az = parsed.activeZone, ez = parsed.entryZone;
      const categoryZones = category.includes('OB') ? (parsed.orderBlocks || parsed.geminiSMC?.orderBlocks || []) : category.includes('FVG') ? (parsed.fvgs || parsed.geminiSMC?.fvgs || []) : [];
      const eligible = categoryZones.length ? categoryZones : (az ? [az] : []);
      const overlaps = !!(ez && eligible.some(z => Number(ez.low) <= Number(z.high) && Number(ez.high) >= Number(z.low)));
      if (!overlaps) {
        parsed.validatedStatus = 'TESTING';
        parsed.alertType = 'NO ALERT';
        parsed.missingConditions = [...(parsed.missingConditions || []), `Entry zone must overlap its own ${category || 'reaction/SR'} setup location; categories cannot silently substitute for one another.`];
      }
    }
    if (parsed.validatedStatus === 'CONFIRMED' && !parsed.entryZone) {
      parsed.missingConditions = [...(parsed.missingConditions || []), 'No verifiable execution zone returned; provide a real zone boundary rather than a percentage band'];
      parsed.validatedStatus = 'TESTING';
    }
    const live = opts.livePrice ?? marketData.price;
    if (live && parsed.entry != null) parsed.orderType = getOrderType(parsed.side, parsed.entry, live);
    if (live && parsed.entry != null) {
      const distPct = Math.abs(Number(parsed.entry) - Number(live)) / Number(live);
      const maxPct = hardMaxEntryDistFor(marketData.symbol);
      if (distPct > maxPct) { parsed.validatedStatus = 'INVALIDATED'; parsed.missingConditions = [...(parsed.missingConditions || []), `Hallucinated entry ${parsed.entry} rejected — ${(distPct * 100).toFixed(2)}% away from live ${live}`]; parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = 0; parsed.score20 = 0; }
    }
    if (prior && parsed.validatedStatus === 'CONFIRMED' && prior.entry && parsed.entry && Math.abs(parsed.entry - prior.entry) / Math.abs(prior.entry) < 0.002 && !parsed.missingConditions?.some(m => /INVALIDATED|EXPIRED/i.test(m))) {
      parsed.entry = prior.entry; parsed.sl = prior.sl; parsed.tp1 = prior.tp1; parsed.tp2 = prior.tp2 || parsed.tp2;
      parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
      parsed.activeZone = prior.activeZone || parsed.activeZone;
      if (live && parsed.entry != null) parsed.orderType = getOrderType(parsed.side, parsed.entry, live);
    }
    if (parsed.validatedStatus === 'CONFIRMED') {
      if ((parsed.score20 ?? 0) < minScore20) parsed.validatedStatus = 'TESTING';
      if ((parsed.rr ?? 0) < minRR) parsed.validatedStatus = 'TESTING';
      if (parsed.entry == null || parsed.sl == null || parsed.tp1 == null) parsed.validatedStatus = 'TESTING';
    }
    if (parsed.validatedStatus === 'INVALIDATED' && (parsed.score20 ?? 0) >= 12) parsed.score20 = 0;
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A' : (parsed.score20 ?? 0) >= 12 ? 'B' : 'C';
    const strengthCandles = candles['1H'] || candles['30m'] || candles[marketData.entryTf] || [];
    const enrichedZones = enrichZonesWithStrength(parsed.reactionZones || [], strengthCandles);
    const enrichedSR = (parsed.geminiSR || []).map(s => {
      const t = countZoneTouches(strengthCandles, s.low || s.price, s.high || s.price, s.type);
      return { ...s, touches: t > 0 ? t : (s.touches || 1), strength: strengthFromTouches(t > 0 ? t : (s.touches || 1)) };
    });
    const enrichedActiveZone = resolveActiveZone(parsed, enrichedZones);
    const normalizedScore = normalizeGeminiScore(parsed.score20);
    const hasCanonicalBreakdown = !!(parsed.scoreBreakdown && typeof parsed.scoreBreakdown === 'object');
    const hasValidScore = normalizedScore !== null && hasCanonicalBreakdown;
    if (hasValidScore) {
      const normalized = reconcileGeminiScoreBreakdown(parsed.scoreBreakdown, 20);
      const sum = Object.values(normalized).reduce((a, value) => a + value, 0);
      if (sum !== Number(parsed.score20)) console.log(`[Gemini] Canonical Engine rubric recalculated score: ${parsed.score20} -> ${sum} for ${marketData.symbol}`);
      parsed.scoreBreakdown = normalized;
      parsed.score20 = sum;
      if (parsed.validatedStatus === 'CONFIRMED' && parsed.score20 < minScore20) parsed.validatedStatus = 'TESTING';
    } else {
      // No canonical breakdown means no defensible 20-point score. Never accept
      // a model-provided headline number without the shared category evidence.
      parsed.score20 = null;
      parsed.scoreBreakdown = null;
      if (parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
      parsed.missingConditions = [...(parsed.missingConditions || []), 'Canonical Engine 20-point score breakdown is missing or invalid.'];
    }
    if (parsed.validatedStatus === 'INVALIDATED') {
      parsed.score20 = hasValidScore ? 0 : null;
      if (hasValidScore) parsed.scoreBreakdown = Object.fromEntries(GEMINI_SCORE_KEYS.map(key => [key, 0]));
    }
    const htfRes = structureBias === 'UNAVAILABLE' ? { direction: 'NEUTRAL', source: 'unavailable' } : { direction: structureBias, source: 'structure' };
    parsed.htfDirection = htfRes.direction;
    parsed.htfSource = htfRes.source;
    parsed.setupCandidates = tagCounterTrendCandidates(parsed.setupCandidates, htfRes.direction, parsed.priceAction || null);
    parsed.sideSummary = summarizeSides(parsed.setupCandidates, htfRes.direction, htfRes.source);
    applyTrendDirectionRules({ parsed, candles, zones, counterTrendEnabled: settings.counterTrendEnabled === true, rangeModeEnabled: settings.rangeModeEnabled === true, htfDir: htfRes.direction, htfSource: htfRes.source, confirmTf, symbol: marketData.symbol });
    const parsedForGate = { ...parsed, reactionZones: enrichedZones, activeZone: enrichedActiveZone, priceAction: parsed.priceAction || null };
    const confirmCandles = candles[confirmTf] || candles[confirmTf.toLowerCase()] || candles[confirmTf.toUpperCase()] || [];
    let confirmationPriceAction = null;
    if (confirmCandles.length >= 3) {
      try { confirmationPriceAction = analyzePriceAction(confirmCandles, { timeframe: confirmTf }); } catch { confirmationPriceAction = null; }
    } else {
      console.warn(`[CONFIRMATION] ${marketData.symbol}: no ${confirmTf} candles available; confirmation candle check skipped for this run`);
    }
    const gate = enforceStructuralGate(parsedForGate, {
      livePrice: live,
      symbol: marketData.symbol,
      htfBias: opts.htfBias || null,
      candles1H: candles['1H'] || [],
      priceAction: parsed.priceAction || null,
      confirmationPriceAction,
      confirmationTf: confirmTf,
      strictRules: opts.strictRules || {},
      structure: opts.structure || null,
      counterTrendApproved: parsed.counterTrendApproved === true,
      htfStructureBias: structureBias,
    });
    if (gate.structuralFailures.length > 0) {
      console.log(`[StructuralGate] ${marketData.symbol} ${parsed.score20} -> ${gate.score20} | ${parsed.validatedStatus} -> ${gate.validatedStatus} | ${gate.structuralFailures.join(' | ')}`);
      parsed.score20 = hasValidScore ? gate.score20 : null;
      if (hasValidScore && parsed.scoreBreakdown) parsed.scoreBreakdown = reconcileGeminiScoreBreakdown(parsed.scoreBreakdown, parsed.score20);
      parsed.validatedStatus = gate.validatedStatus;
      if (gate.validatedStatus === 'WATCHING') { parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = null; }
      parsed.probability = hasValidScore ? gate.probability : null; parsed.structure = opts.structure || null;
      parsed.structuralFailures = gate.structuralFailures;
      parsed.missingConditions = [...(parsed.missingConditions || []), ...gate.structuralFailures];
      if (gate.validatedStatus !== 'CONFIRMED') parsed.alertType = 'NO ALERT';
    } else {
      parsed.probability = hasValidScore ? gate.probability : null; parsed.structure = opts.structure || null;
      // Gate status applies on every path: a CONFIRMED setup under 50% is TESTING on the site as well as on Telegram.
      if (gate.validatedStatus !== 'CONFIRMED') { parsed.validatedStatus = gate.validatedStatus; parsed.alertType = 'NO ALERT'; }
      if (hasValidScore && parsed.scoreBreakdown) parsed.scoreBreakdown = reconcileGeminiScoreBreakdown(parsed.scoreBreakdown, parsed.score20);
    }
    if (gate.orderType) parsed.orderType = gate.orderType;
    const atr = calcATR((candles[entryTf] || candles['1H'] || []).filter(c => c?.complete !== false), 14);
    const wouldTake = parsed.professionalTake?.wouldTake === true;
    parsed.setupCandidates = (parsed.setupCandidates || []).map(c => c.state === 'CONFIRMED' && (!wouldTake || traderChecks(c, zones, atr).length)
      ? { ...c, state: 'TESTING' } : c);
    if (parsed.validatedStatus === 'CONFIRMED') {
      const refusals = traderChecks(parsed, zones, atr);
      refusals.push(...verifyTriggerClaim(parsed, candles[confirmTf] || candles[entryTf] || []));
      parsed.traderRefusals = [...refusals];
      if (!wouldTake) refusals.unshift(parsed.professionalTake?.why || 'A professional would not take this from here');
      if (refusals.length) {
        parsed.validatedStatus = 'TESTING';
        parsed.alertType = 'NO ALERT';
        parsed.missingConditions = [...(parsed.missingConditions || []), ...refusals];
      }
    }
    const finalGrade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A' : (parsed.score20 ?? 0) >= 12 ? 'B' : 'C';
    return {
      ...parsed, setupCandidates: Array.isArray(parsed.setupCandidates) ? parsed.setupCandidates.slice(0, 8) : [], side: parsed.side || null, score20: hasValidScore ? parsed.score20 : null, grade: hasValidScore ? finalGrade : null,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      orderType: parsed.orderType || (live && parsed.entry != null ? getOrderType(parsed.side, parsed.entry, live) : 'MARKET'),
      reactionZones: enrichedZones, activeZone: enrichedActiveZone, entryZone: parsed.entryZone,
      signalType: parsed.signalType || null, alertType: parsed.alertType || 'NO ALERT', alertReason: parsed.alertReason || '',
      geminiMTF: parsed.geminiMTF || null, geminiSMC: parsed.geminiSMC || null, geminiSR: enrichedSR,
      source: 'gemini-independent-v8', geminiIntelligenceVersion: 'V2', system:'GEMINI', signalOrigin:'GEMINI', independentEvidence: Array.isArray(parsed.independentEvidence) ? parsed.independentEvidence : [], _usedModel: usedModel,
      entryTf, confirmTf, geminiZones: zones, zoneSource: 'GEMINI_SAVED_ZONES',
    };
  } catch (e) {
    console.error('Gemini failed; independent Gemini channel unavailable:', describeGeminiFailure(e, purpose));
    return {
      system:'GEMINI', signalOrigin:'GEMINI',
      aiExplanation:'Gemini is temporarily unavailable. The SMC engine operates independently and is not affected.',
      score20:null, grade:null, validatedStatus:'UNAVAILABLE', finalDecision:'UNAVAILABLE',
      side:null, direction:'Neutral', entryModel:null, entry:null, sl:null, tp1:null, tp2:null, rr:null,
      orderType:'MARKET', missingConditions:['Gemini API unavailable; retry Gemini independently.'],
      reactionZones:[], activeZone:null, signalType:null, alertType:'NO ALERT', alertReason:'',
      geminiMTF:null, geminiSMC:null, geminiSR:null,
      geminiZones: await loadGeminiZones(marketData.symbol),
      source:'gemini-unavailable-v7', geminiError:e.message, entryTf, confirmTf,
    };
  }
}

// ---- Open-trade review: Gemini judges whether the original thesis still holds ----
export const OPEN_REVIEW_SYSTEM = `You review ONE open trade, on the symbol given in OPEN TRADE, from the chart image and candle data.
The image is the entry-timeframe chart with the trade's entry, stop and TP1 lines and the saved zones.
Read it yourself: where price sits versus entry, stop, TP1 and zones; whether structure still supports the trade; whether price is accepting or rejecting at the zones.
Hard safety rules are applied separately in code (a stop breach always closes the trade; a 4H trend against a with-trend trade closes it; for a counter-trend trade, losing the 4H CHoCH level closes it).
Return STRICT JSON ONLY, no markdown, with exactly these keys:
{"verdict":"HOLD or WARN or CLOSE","headline":"one sentence: Yes/No, still structurally valid or not, and why, quoting the key price",
"holding":["2 to 4 reasons it still holds, each citing a specific price level"],
"caveats":["0 to 3 things that keep it from being clean, each citing a price or zone"],
"failing":["reasons it is weakening or failing, only if verdict is WARN or CLOSE"],
"invalidation":"the exact condition that invalidates it, e.g. a 30m close below 1575 or a touch of the stop 1569.00",
"management":"one concrete action with a price, e.g. move stop to breakeven once 1605 holds on 30m, or take partial into 1620 to 1625",
"chartRead":"two plain sentences describing what the chart shows"}
Rules:
- HOLD: structure and price behaviour still support the trade. WARN: something is weakening but the stop is not threatened. CLOSE: the thesis has failed or the stop is about to be breached.
- Use only the symbol in OPEN TRADE. Only cite prices visible in the chart or the candle data.
- Plain language. No markdown.`;

export async function reviewOpenTradeWithGemini(trade, ctx = {}) {
  const side = String(trade.direction || trade.side || '').toUpperCase().startsWith('S') ? 'SELL' : 'BUY';
  const key = keyFor('signals');
  if (!key) throw new Error('GEMINI_API_KEY missing for open-trade review');
  const rule = ctx.rule || {};
  const symbol = String(trade.symbol || '').toUpperCase();
  const tf = ctx.entryTf || trade.tf || trade.entryTf || '1H';

  let chartB64 = null;
  try {
    const chartBuf = renderChartImage({
      candles: ctx.entryCandles || [],
      zones: (await loadGeminiZones(symbol)).map(z => ({ ...z, type: z.type === 'DEMAND' ? 'SUPPORT' : 'RESISTANCE', direction: z.type === 'DEMAND' ? 'bull' : 'bear' })),
      srZones: [],
      symbol, tf,
      livePrice: ctx.livePrice ?? null,
      entryLines: {
        entry: Number(trade.entry), sl: Number(trade.sl), tp1: Number(trade.tp1),
        side, status: 'CONFIRMED', priceSource: null,
        entryZone: rule.zone ? { low: rule.zone.low, high: rule.zone.high } : null,
      },
    });
    chartB64 = chartBuf.toString('base64');
  } catch (e) {
    console.warn('[OPEN TRADE REVIEW] chart render failed, reviewing from candles only:', e.message);
  }

  const prompt = [
    `OPEN TRADE: ${JSON.stringify({ symbol, side, entry: trade.entry, sl: trade.sl, tp1: trade.tp1, openedAt: trade.createdAt })}`,
    `LIVE PRICE: ${ctx.livePrice}`,
    `4H TREND (engine): ${ctx.htfBias || 'unknown'}`,
    `HARD RULE RESULT (applied in code): ${JSON.stringify({ rule: rule.rule || 'UNKNOWN', reasons: rule.reasons || [] })}`,
    `ORIGINAL ZONE: ${JSON.stringify(rule.zone || null)}`,
    `4H CANDLES [time, open, high, low, close], last is closed: ${JSON.stringify(compressCandles(ctx.htfCandles || [], 40))}`,
    `ENTRY-TF CANDLES [time, open, high, low, close], last is closed: ${JSON.stringify(compressCandles(ctx.entryCandles || [], 60))}`,
    chartB64 ? 'The attached image is the entry-timeframe chart with the trade lines and saved zones.' : 'No chart image was available; review from the candle data.',
    'Return the JSON object only.',
  ].join('\n');

  let raw = null, lastError = null;
  for (const model of geminiModelsFor('analysis')) {
    try { raw = await callGemini(OPEN_REVIEW_SYSTEM, prompt, chartB64, model, key, 'signals'); break; }
    catch (e) { lastError = e; }
  }
  if (raw == null) throw lastError || new Error('Gemini review returned nothing');
  const clean = String(raw).replace(/```json|```/g, '').trim();
  let parsed;
  try { parsed = JSON.parse(clean); }
  catch { throw new Error('Gemini chart review could not be parsed'); }
  const verdict = ['HOLD', 'WARN', 'CLOSE'].includes(String(parsed.verdict || '').toUpperCase()) ? String(parsed.verdict).toUpperCase() : null;
  if (!verdict) throw new Error('Gemini chart review returned no valid verdict');
  return {
    verdict,
    headline: String(parsed.headline || '').slice(0, 300),
    chartRead: String(parsed.chartRead || '').slice(0, 400),
    holding: Array.isArray(parsed.holding) ? parsed.holding.slice(0, 4).map(String) : [],
    caveats: Array.isArray(parsed.caveats) ? parsed.caveats.slice(0, 3).map(String) : [],
    failing: Array.isArray(parsed.failing) ? parsed.failing.slice(0, 4).map(String) : [],
    invalidation: String(parsed.invalidation || '').slice(0, 300),
    management: String(parsed.management || '').slice(0, 300),
    summary: String(parsed.headline || parsed.summary || ''),
  };
}
