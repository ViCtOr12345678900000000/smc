// backend/engine/scoring.js
// Engine score is normalized to 0-100: ten equally weighted factors, each worth 0-10.

export function gradeFromScore(total) {
  const n = Number(total ?? 0);
  if (n >= 90) return 'A+';
  if (n >= 75) return 'A';
  if (n >= 60) return 'B';
  if (n >= 40) return 'C';
  return 'D';
}

// Legacy function name retained internally; values are now normalized to /100.
export function gradeFromScore100(total) { return gradeFromScore(total); }

export function scoreSetup(scores) {
  // scores = { htfContext, srLocation, structure, liquidity, obFvg, displacement, candleConfirmation, ltfConfirmation, targetSpace, rrQuality }
  // Each 0-2. Clamp so a caller can't pass 5 and inflate to 25.
  const allowedKeys = ['htfContext', 'srLocation', 'structure', 'liquidity', 'obFvg', 'displacement', 'candleConfirmation', 'ltfConfirmation', 'targetSpace', 'rrQuality'];
  const clean = Object.fromEntries(allowedKeys.map(k => {
    const value = Number(scores?.[k]);
    return [k, Number.isFinite(value) ? Math.max(0, Math.min(2, value)) : 0];
  }));
  const breakdown = Object.fromEntries(Object.entries(clean).map(([key, value]) => [key, value * 5]));
  const total = Object.values(breakdown).reduce((a, b) => a + b, 0);
  const grade = gradeFromScore(total);
  const label = total >= 90 ? 'Exceptional' : total >= 75 ? 'Strong' : total >= 60 ? 'Moderate — needs more evidence' : total >= 40 ? 'Developing / Wait' : 'Weak / Avoid';
  return { total, max: 100, label, grade, breakdown, isValid: total >= 75 };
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
  direction,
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
  const requestedDirection = String(direction || '').toLowerCase();
  const structureDirection = String(paStruct?.direction || '').toLowerCase();
  const directionMatches = !requestedDirection || !structureDirection ||
    ((requestedDirection.includes('bull') || requestedDirection.includes('buy') || requestedDirection.includes('long')) && structureDirection.includes('bull')) ||
    ((requestedDirection.includes('bear') || requestedDirection.includes('sell') || requestedDirection.includes('short')) && structureDirection.includes('bear'));
  if (directionMatches && (paStruct?.bos || paStruct?.choch)) structureScore = 2;
  else if (directionMatches && paStruct?.trend && paStruct.trend !== 'RANGE' && paStruct.trend !== 'UNKNOWN' &&
    (!structureDirection || structureDirection === requestedDirection)) structureScore = 1;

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

  // 10) RR Quality — any RR > 1 is eligible; higher RR earns stronger quality credit
  let rrQuality = 0;
  const rrNum = Number(rr);
  if (Number.isFinite(rrNum)) {
    if (rrNum >= 2) rrQuality = 2;
    else if (rrNum > 1) rrQuality = 1;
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
