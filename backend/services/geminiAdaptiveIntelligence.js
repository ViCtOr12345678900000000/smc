const n = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * Deterministic adaptive checks. Only evaluates supplied market measurements;
 * missing inputs remain UNKNOWN and never earn score points.
 */
export function assessAdaptiveSetup(candidate = {}, context = {}) {
  const side = String(candidate.side || '').toUpperCase();
  const impulse = n(context.impulseRange);
  const pullback = n(context.pullbackRange);
  const pullbackRatio = impulse > 0 && pullback !== null && pullback >= 0 ? pullback / impulse : null;
  const structureIntact = context.structureIntact === true ? true : context.structureIntact === false ? false : null;
  const entry = n(candidate.entry ?? candidate.entryPrice);
  const live = n(context.currentPrice);
  const maxEntryDistance = n(context.maxEntryDistance);
  const entryDistance = entry !== null && live !== null ? Math.abs(live - entry) : null;
  const lateEntry = entryDistance !== null && maxEntryDistance !== null && maxEntryDistance >= 0
    ? entryDistance > maxEntryDistance : null;
  const targetSpace = context.targetSpaceAvailable === true ? true : context.targetSpaceAvailable === false ? false : null;
  const trendAligned = context.trendSide ? String(context.trendSide).toUpperCase() === side : null;

  let pullbackQuality = 'UNKNOWN';
  if (pullbackRatio !== null && structureIntact !== null) {
    if (!structureIntact) pullbackQuality = 'STRUCTURE_BROKEN';
    else if (pullbackRatio <= 0.5) pullbackQuality = 'HEALTHY';
    else if (pullbackRatio <= 0.75) pullbackQuality = 'DEEP_BUT_INTACT';
    else pullbackQuality = 'EXCESSIVE';
  }
  const warnings = [];
  if (pullbackQuality === 'STRUCTURE_BROKEN') warnings.push('Directional structure is reported broken; treat the continuation thesis as invalid until reassessed.');
  if (pullbackQuality === 'EXCESSIVE') warnings.push('Pullback exceeds 75% of the supplied impulse range; continuation quality is materially weakened.');
  if (lateEntry === true) warnings.push('Entry is beyond the configured maximum distance from live price; avoid chasing and reassess for a new setup.');
  if (targetSpace === false) warnings.push('Target space is blocked or insufficient; do not force the trade.');
  if (trendAligned === false) warnings.push('Candidate direction conflicts with the supplied trend side.');

  const veto = structureIntact === false || lateEntry === true || targetSpace === false || trendAligned === false;
  return {
    pullbackRatio: pullbackRatio === null ? null : Number(pullbackRatio.toFixed(3)),
    pullbackQuality, structureIntact, entryDistance,
    lateEntry, targetSpaceAvailable: targetSpace, trendAligned,
    adaptiveStatus: veto ? 'REASSESS' : warnings.length ? 'CAUTION' : 'NO_ADVERSE_FLAG',
    warnings,
    evaluatedInputs: { impulseRange: impulse, pullbackRange: pullback, maxEntryDistance, currentPrice: live },
  };
}

/** Rank zones using only explicit supplied quality/context fields; no synthetic points. */
export function rankAdaptiveZones(zones = [], side = '') {
  const wanted = String(side).toUpperCase();
  return [...zones].map((zone, index) => {
    const quality = n(zone.qualityScore);
    const distance = n(zone.distanceToPrice);
    const aligned = !zone.side || String(zone.side).toUpperCase() === wanted;
    const eligible = aligned && zone.invalidated !== true && zone.mitigated !== true;
    return { ...zone, adaptiveRank: index, eligible, _quality: quality, _distance: distance };
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible)
    || (b._quality ?? -Infinity) - (a._quality ?? -Infinity)
    || (a._distance ?? Infinity) - (b._distance ?? Infinity))
    .map(({ _quality, _distance, ...zone }, index) => ({ ...zone, adaptiveRank: index + 1 }));
}

/** Compare candidates without promoting or changing their lifecycle state. */
export function compareAdaptiveOpportunities(candidates = []) {
  return [...candidates].map((candidate) => {
    const assessment = candidate.adaptiveAssessment || {};
    const score = n(candidate.score20) ?? 0;
    const rr = n(candidate.calculatedRR) ?? 0;
    const eligible = candidate.state === 'CONFIRMED' && score >= 15 && rr >= 1.5
      && assessment.adaptiveStatus !== 'REASSESS';
    return { ...candidate, adaptiveEligible: eligible };
  }).sort((a, b) => Number(b.adaptiveEligible) - Number(a.adaptiveEligible)
    || (n(b.score20) ?? 0) - (n(a.score20) ?? 0)
    || (n(b.calculatedRR) ?? 0) - (n(a.calculatedRR) ?? 0));
}
