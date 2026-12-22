// backend/engine/scoring.js
// Legacy equal-weight scoreSetup() remains for older callers.
// New Engine and Gemini decisions share scoreInstitutionalSetup() and its weighted 20-point rubric.

export function gradeFromScore(total) {
  const n = Number(total ?? 0);
  // 20-point scale — matches gradeFromScore20() in analysis.js / gemini.js / QualityScore.jsx
  if (n >= 18) return 'A+';
  if (n >= 15) return 'A';
  if (n >= 12) return 'B';
  return 'C';
}

// Alias — so callers can use either name
export function gradeFromScore20(total) {
  return gradeFromScore(total);
}

export function scoreSetup(scores) {
  // scores = { htfContext, srLocation, structure, liquidity, obFvg, displacement, candleConfirmation, ltfConfirmation, targetSpace, rrQuality }
  // Each 0-2. Clamp so a caller can't pass 5 and inflate to 25.
  const clean = {};
  for (const [k, v] of Object.entries(scores || {})) {
    clean[k] = Math.max(0, Math.min(2, Number(v) || 0));
  }
  const total = Object.values(clean).reduce((a, b) => a + b, 0);
  const grade = gradeFromScore(total);
  const label = total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : total >= 8 ? 'Developing / Wait' : 'Weak / Avoid';
  // isValid = Gemini minScore20 (15) AND no structural veto. RR is checked by caller / gate, not here.
  return { total, label, grade, breakdown: clean, isValid: total >= 15 };
}

export function buildScore({
  inZone,
  rejection,
  displacement,
  liquiditySwept,
  ltfAligned,
  htfAligned,
  roomToTarget,
  srConfluence,
  srRejection,
  emaAligned,
  sessionAligned,
  breakoutRetest,
  sweepReversal,
  // NEW: from priceAction.js — these were ignored before, so obFvg was always 0 here
  structure,
  fvg,
  orderBlock,
  priceAction,
  engulfing,
  // NEW: RR + target space — old file had no RR, so a 1.1R trade could score A+
  rr,
  tpBlocked,
}) {
  const pa = priceAction || {};
  const paStruct = structure || pa.structure || null;
  const paDisp = displacement || pa.displacement || null;
  const paFvg = fvg || pa.fvg || null;
  const paOB = orderBlock || pa.orderBlock || null;

  // 1) HTF Context — 2 = aligned + trending, 1 = aligned but ranging / neutral, 0 = conflict
  let htfContext = 0;
  if (htfAligned) htfContext = 2;
  else if (String(paStruct?.trend || '').toUpperCase() === 'RANGE') htfContext = 1;

  // 2) SR Location — 2 = in zone + SR rejection, 1 = in zone OR near SR, 0 = nowhere near zone
  let srLocation = 0;
  if (inZone && srRejection?.rejected) srLocation = 2;
  else if (inZone || srConfluence?.atSR) srLocation = 1;

  // 3) Structure — NEW: 2 = real BOS/CHoCH in direction, 1 = trending but no break, 0 = RANGE / fights side
  let structureScore = 0;
  if (paStruct?.bos || paStruct?.choch) structureScore = 2;
  else if (paStruct?.trend && paStruct.trend !== 'RANGE' && paStruct.trend !== 'UNKNOWN') structureScore = 1;

  // 4) Liquidity — 2 = sweep + reversal, 1 = sweep alone, 0 = no sweep
  let liquidity = 0;
  if (sweepReversal?.isReversal || liquiditySwept && (engulfing?.type || rejection)) liquidity = 2;
  else if (liquiditySwept || sweepReversal?.isSweep || pa.liquidity?.isSweep) liquidity = 1;

  // 5) OB / FVG — NEW: 2 = BOTH unmitigated, 1 = ONE unmitigated, 0 = none OR mitigated
  // Mitigated = 0, never 1 — matches gemini.js rubric
  let obFvg = 0;
  const fvgOk = paFvg?.hasFVG && !paFvg.mitigated;
  const obOk = paOB?.hasOB && !paOB.mitigated;
  if (fvgOk && obOk) obFvg = 2;
  else if (fvgOk || obOk) obFvg = 1;

  // 6) Displacement — FIXED: was all-or-nothing. Now 2 = confirmed, 1 = impulse but weak vol, 0 = none
  let displacementScore = 0;
  const dispObj = typeof paDisp === 'object' ? paDisp : null;
  if (dispObj) {
    if (dispObj.isDisplacement && dispObj.confirmed) displacementScore = 2;
    else if (dispObj.isDisplacement) displacementScore = 1;
  } else if (displacement || breakoutRetest) {
    // Legacy boolean callers: give 1, not 2 — we don't know if volume confirmed
    displacementScore = 1;
  }

  // 7) Candle Confirmation — NEW: was lumped into rejection. 2 = engulfing (bigger body) OR rejection (wick >55% range), 1 = weak wick, 0 = none
  let candleConfirmation = 0;
  if (srRejection?.rejected) candleConfirmation = 2;
  else if (engulfing?.type) candleConfirmation = 2;
  else if (rejection) candleConfirmation = 1;

  // 8) LTF Confirmation — FIXED: was (ltf || ema || session) ? 2 : 0 — one weak signal gave full marks
  // Now: 2 = LTF aligned + EMA/session confluence, 1 = LTF alone, 0 = none
  let ltfConfirmation = 0;
  if (ltfAligned && (emaAligned || sessionAligned)) ltfConfirmation = 2;
  else if (ltfAligned) ltfConfirmation = 1;

  // 9) Target Space — 2 = room + no TP block, 1 = room but tight, 0 = TP blocked / no room
  let targetSpace = 0;
  if (roomToTarget && !tpBlocked) targetSpace = 2;
  else if (roomToTarget) targetSpace = 1;

  // 10) RR Quality — NEW: old file had no RR. 2 = RR >= 2, 1 = RR 1.5-2, 0 = RR < 1.5 or missing
  let rrQuality = 0;
  const rrNum = Number(rr);
  if (Number.isFinite(rrNum)) {
    if (rrNum >= 2) rrQuality = 2;
    else if (rrNum >= 1.5) rrQuality = 1;
  }

  return scoreSetup({
    htfContext,
    srLocation,
    structure: structureScore,
    liquidity,
    obFvg,
    displacement: displacementScore,
    candleConfirmation,
    ltfConfirmation,
    targetSpace,
    rrQuality,
  });
}


export const INSTITUTIONAL_SCORE_MAXIMA = Object.freeze({
  htfAlignment: 3,
  regimeSuitability: 2,
  structure: 2,
  liquiditySweep: 2,
  zoneQuality: 2,
  fvgConfluence: 2,
  displacement: 2,
  entryConfirmation: 2,
  targetSpace: 1,
  riskReward: 2,
});

/** Normalize model-provided evidence points to the exact Engine 20-point rubric.
 * Values are clamped per category; the returned total is always derived from the
 * breakdown rather than trusting a model-supplied headline score. */
export function normalizeInstitutionalScoreBreakdown(breakdown = {}) {
  const clean = Object.fromEntries(Object.entries(INSTITUTIONAL_SCORE_MAXIMA).map(([key, max]) => {
    const raw = Number(breakdown?.[key]);
    return [key, Number.isFinite(raw) ? Math.max(0, Math.min(max, Math.round(raw))) : 0];
  }));
  const total = Object.values(clean).reduce((sum, value) => sum + value, 0);
  return { total, maxScore: 20, grade: gradeFromScore(total), breakdown: clean, isValid: total >= 15,
    label: total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : 'Weak / avoid' };
}

/** Institutional 20-point rubric used by the deterministic engine. Weighted categories
 * intentionally total 20 and expose the reason for every point. */
export function scoreInstitutionalSetup({
  htfAligned = false, htfKnown = false, regime = {}, direction = 'Neutral',
  structureAligned = false, structurePresent = false, sweep = false, sweepReversal = false,
  breaker = false, orderBlock = false, fvg = false, displacement = false,
  entryConfirmed = false, targetSpace = false, rr = 0,
} = {}) {
  const regimeDirection = String(regime.directionalBias || regime.bias || '').toUpperCase();
  const side = String(direction).toUpperCase();
  const regimeMatches = (side === 'BULLISH' && regimeDirection === 'BULLISH') || (side === 'BEARISH' && regimeDirection === 'BEARISH');
  const breakdown = {
    htfAlignment: htfAligned ? 3 : 0,
    regimeSuitability: regimeMatches && String(regime.regime || '').startsWith('TRENDING_') ? 2 : String(regime.regime || '').startsWith('EXPANSION_') && regimeMatches ? 1 : 0,
    structure: structureAligned ? 2 : structurePresent ? 1 : 0,
    liquiditySweep: sweepReversal ? 2 : sweep ? 1 : 0,
    // FVG evidence is scored only in fvgConfluence (no double-count).
    zoneQuality: breaker || orderBlock ? 2 : 0,
    fvgConfluence: fvg ? 2 : 0,
    displacement: displacement ? 2 : 0,
    entryConfirmation: entryConfirmed ? 2 : 0,
    targetSpace: targetSpace ? 1 : 0,
    riskReward: Number(rr) >= 2 ? 2 : Number(rr) >= 1.5 ? 1 : 0,
  };
  const total = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  return { total, grade: gradeFromScore(total), breakdown, isValid: total >= 15, label: total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : 'Weak / avoid' };
}


/** Market-context evidence is deliberately separate from the 20-point executable
 * setup score. It describes the backdrop even when no directional entry exists. */
export function scoreMarketContext({ regime = {}, structureType = 'RANGE', htfBias = 'Neutral', structureInvalidated = false, structureMitigated = false } = {}) {
  const regimeName = String(regime.regime || '').toUpperCase();
  const regimeBias = String(regime.directionalBias || regime.bias || '').toUpperCase();
  const structure = String(structureType || 'RANGE').toUpperCase();
  const htf = String(htfBias || 'NEUTRAL').toUpperCase();
  const regimeScore = regimeName.startsWith('TRENDING_') && ['BULLISH','BEARISH'].includes(regimeBias)
    ? 2 : /EXPANSION|RANGING|CONSOLIDAT/.test(regimeName) ? 1 : 0;
  const strongStructure = ['BOS_UP','BOS_DOWN','CHOCH_UP','CHOCH_DOWN'].includes(structure);
  const directionalStructure = ['BULLISH','BEARISH','TRENDING_BULLISH','TRENDING_BEARISH','UPTREND','DOWNTREND'].includes(structure);
  const structureScore = structureInvalidated || structureMitigated ? 0 : strongStructure ? 2 : directionalStructure ? 1 : 0;
  const htfScore = ['BULLISH','BEARISH'].includes(htf) && htf === regimeBias ? 3 : 0;
  const breakdown = { marketRegime: regimeScore, marketStructure: structureScore, higherTimeframeContext: htfScore };
  return { total: Object.values(breakdown).reduce((a, b) => a + b, 0), maxScore: 7, max: 7, breakdown };
}

// Legacy equal-weight Gemini keys. A breakdown that contains any of these is rejected.
const LEGACY_GEMINI_KEYS = Object.freeze(['htfContext','srLocation','liquidity','obFvg','candleConfirmation','ltfConfirmation','rrQuality']);

/** Derives the Gemini headline score and breakdown from the shared institutional rubric only.
 * The model's own headline number is ignored, so the headline cannot disagree with its evidence.
 * Breakdowns with legacy or unknown keys, or with no evidence at all, yield null. */
export function canonicalGeminiScore(ai = {}) {
  const raw = ai?.scoreBreakdown ?? ai?.geminiScoreBreakdown ?? null;
  const none = { score20: null, scoreBreakdown: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return none;
  const keys = Object.keys(raw);
  if (keys.length === 0) return none;
  const foreign = keys.some(key => LEGACY_GEMINI_KEYS.includes(key) || !Object.prototype.hasOwnProperty.call(INSTITUTIONAL_SCORE_MAXIMA, key));
  if (foreign) return none;
  const normalized = normalizeInstitutionalScoreBreakdown(raw);
  return { score20: normalized.total, scoreBreakdown: normalized.breakdown };
}
