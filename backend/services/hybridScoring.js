const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const upper = v => String(v ?? '').toUpperCase();
const isInvalid = z => ['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(upper(z.status || z.lifecycle));

/**
 * Engine-owned location score (0-100). Scores only evidence present on the
 * Engine's zone object. Missing evidence earns no evidence points; this is
 * a structural-quality score, never a win probability.
 */
export function scoreEngineZone(zone = {}) {
  const evidence = zone.evidence || {};
  const departure = Number(zone.departureATR ?? evidence.departureATR ?? 0);
  const pivotTouches = Number(zone.pivotTouches ?? evidence.pivotTouches ?? 0);
  const reactionTouches = Number(zone.reactionTouches ?? evidence.distinctReactionTouches ?? 0);
  const totalTouches = Number(zone.touches ?? evidence.totalTouches ?? 0);
  const age = Number(zone.ageCandles ?? evidence.ageCandles ?? evidence.recencyCandles ?? 999);
  const mitigations = Number(zone.mitigationCount ?? zone.mitigations ?? evidence.mitigationCount ?? 0);
  const broken = isInvalid(zone);
  const width = finite(zone.low) && finite(zone.high) ? Math.max(0, Number(zone.high) - Number(zone.low)) : null;
  const atr = Number(zone.atr ?? evidence.atr ?? 0);
  const widthAtr = atr > 0 && width !== null ? width / atr : null;
  const tf = upper(zone.tf || zone.timeframe);
  const components = {
    originAndDisplacement: clamp(departure / 2, 0, 1) * 30,
    structuralSignificance: clamp(pivotTouches * 8 + (upper(zone.classification) === 'MAJOR' ? 14 : 0), 0, 20),
    freshness: clamp(15 - Math.max(0, age) / 20 - mitigations * 4, 0, 15),
    observedReactions: clamp(Math.min(reactionTouches, 4) * 3, 0, 12),
    timeframeRelevance: /4H|1D|1W/.test(tf) ? 8 : /1H|2H/.test(tf) ? 5 : 3,
    zoneGeometry: widthAtr === null ? 0 : widthAtr <= 1.5 ? 10 : widthAtr <= 3 ? 7 : widthAtr <= 5 ? 3 : 0,
    lifecycleIntegrity: broken ? 0 : upper(zone.status || zone.lifecycle).includes('DEVELOPING') ? 2 : 5,
  };
  const completeGeometry = finite(zone.low) && finite(zone.high) && Number(zone.high) > Number(zone.low);
  const total = broken || zone.candidateOnly || !completeGeometry
    ? 0
    : Math.round(clamp(Object.values(components).reduce((a, b) => a + b, 0), 0, 100));
  return {
    total, max: 100, components, owner: 'SMC_ENGINE',
    evidence: { departureATR: departure, pivotTouches, reactionTouches, totalTouches, ageCandles: age, mitigationCount: mitigations, widthATR: widthAtr },
    meaning: 'Structural location quality; not trade confirmation or win probability.',
  };
}

/** Gemini's score uses explicit observable price-action flags only. */
export function scoreGeminiConfirmation(gemini = {}) {
  const pa = gemini.priceAction || {};
  const side = upper(gemini.side || gemini.direction);
  const expected = side === 'BUY' || side === 'BULLISH' ? 'BULL' : side === 'SELL' || side === 'BEARISH' ? 'BEAR' : null;
  const aligned = (value, genericConfirmed = false) => {
    const descriptor = upper(value?.type || value?.direction || value?.side || value?.label || value);
    if (descriptor.includes('BULL') || descriptor.includes('BEAR')) return !expected || descriptor.includes(expected);
    return genericConfirmed;
  };
  const confirmed = value => value === true || value?.confirmed === true;
  const rejectionValue = pa.rejection;
  const engulfingValue = pa.engulfing;
  const displacementValue = pa.displacement;
  const retestValue = pa.retest;
  const structureValue = pa.structureShift || pa.structure;
  const mtfRows = Array.isArray(gemini.multiTimeframePriceAction?.timeframes) ? gemini.multiTimeframePriceAction.timeframes : [];
  const completedRows = mtfRows.filter(row => row?.candleClosed === true && Array.isArray(row.evidence) && row.evidence.length > 0);
  const hasAlignedCompletedCandle = !!expected && completedRows.some(row => upper(row.direction).includes(expected));
  // PA evidence is scoreable only when Gemini also supplies at least one
  // direction-aligned, timestamped completed-candle record. Narrative flags
  // without a completed candle remain visible in the report but earn no points.
  const flags = {
    rejection: hasAlignedCompletedCandle && aligned(rejectionValue, confirmed(rejectionValue)),
    // Engulfing remains an optional, separately scored pattern. Other
    // directional rejection formations qualify through the rejection flag.
    engulfing: hasAlignedCompletedCandle && aligned(engulfingValue, confirmed(engulfingValue)),
    displacement: hasAlignedCompletedCandle && (confirmed(displacementValue) || displacementValue?.isDisplacement === true)
      && aligned(displacementValue, true),
    retest: hasAlignedCompletedCandle && aligned(retestValue, confirmed(retestValue)),
    structureShift: hasAlignedCompletedCandle && ['BOS', 'CHOCH'].includes(upper(structureValue?.type))
      && aligned(structureValue, true),
  };
  const weights = { rejection: 25, engulfing: 15, displacement: 25, retest: 15, structureShift: 20 };
  const evidenceCount = Object.values(flags).filter(Boolean).length;
  const total = Math.round(Object.entries(flags).reduce((sum, [key, yes]) => sum + (yes ? weights[key] : 0), 0));
  return { total, max: 100, owner: 'GEMINI', source: 'OBSERVED_COMPLETED_PRICE_ACTION', direction: expected || 'UNSPECIFIED', flags, evidenceCount, completedCandleCount:completedRows.length, evidenceStatus: evidenceCount ? 'EVIDENCE_OBSERVED' : hasAlignedCompletedCandle ? 'NO_QUALIFYING_PATTERN' : 'NO_ALIGNED_COMPLETED_CANDLE', unrated: false };
}

/** Gemini's overall trader/setup-quality score. This is not a win probability.
 * It rewards a defensible location, observed PA evidence, MTF agreement and valid trade geometry.
 */
export function scoreGeminiTrader(gemini = {}, minRR = 1, options = {}) {
  const pa = scoreGeminiConfirmation(gemini);
  const zones = [
    ...(Array.isArray(gemini.geminiReactionZones) ? gemini.geminiReactionZones : []),
    ...(gemini.entryZone ? [gemini.entryZone] : []),
    ...(gemini.activeZone ? [gemini.activeZone] : []),
    ...(options.selectedLocation ? [options.selectedLocation] : []),
    ...(gemini.selectedLocation ? [gemini.selectedLocation] : []),
  ];
  const side = upper(gemini.side || gemini.direction);
  const aligned = z => {
    const d = upper(z?.direction || z?.side || z?.type);
    return side === 'BUY' || side === 'BULLISH' ? /BULL|SUPPORT|DEMAND/.test(d)
      : side === 'SELL' || side === 'BEARISH' ? /BEAR|RESIST|SUPPLY/.test(d) : false;
  };
  const usableLocation = zones.find(z => aligned(z) && !isInvalid(z) && finite(z.low) && finite(z.high) && Number(z.high) > Number(z.low));
  const locationOwner = upper(usableLocation?.owner || usableLocation?.source);
  // Gemini earns location points for independently selecting and validating either
  // its own verified 4H reaction zone or an exact Engine structural location.
  // The Engine's structural score is deliberately not imported into Gemini's score.
  const locationScore = usableLocation ? (locationOwner === 'GEMINI' && usableLocation.verified4HOrigin !== true ? 18 : 25) : 0;
  const rows = Array.isArray(gemini.multiTimeframePriceAction?.timeframes) ? gemini.multiTimeframePriceAction.timeframes : [];
  const completedRows = rows.filter(r => r?.candleClosed === true && Array.isArray(r.evidence) && r.evidence.length);
  const expected = side === 'BUY' || side === 'BULLISH' ? 'BULL' : side === 'SELL' || side === 'BEARISH' ? 'BEAR' : null;
  const alignedRows = completedRows.filter(r => expected && upper(r.direction).includes(expected));
  const mtfScore = completedRows.length ? Math.round(15 * alignedRows.length / completedRows.length) : 0;
  const hasGeometry = finite(gemini.entry) && finite(gemini.sl) && finite(gemini.tp1);
  const entry = hasGeometry ? Number(gemini.entry) : NaN, stop = hasGeometry ? Number(gemini.sl) : NaN, target = hasGeometry ? Number(gemini.tp1) : NaN;
  const rr = hasGeometry && Math.abs(entry-stop) > 0 ? Math.abs(target-entry)/Math.abs(entry-stop) : null;
  const geometryScore = rr != null && rr > 1 && rr >= Number(minRR) && (side === 'BUY' ? stop < entry && target > entry : stop > entry && target < entry) ? 15 : rr != null && rr > 1 ? 8 : 0;
  const paScore = Math.round(pa.total * 0.45);
  const components = { locationQuality:locationScore, completedPriceAction:paScore, multiTimeframeAlignment:mtfScore, tradeGeometry:geometryScore };
  const total = Math.max(0, Math.min(100, Object.values(components).reduce((sum, value) => sum + value, 0)));
  return { total, max:100, owner:'GEMINI', meaning:'Gemini trader/setup-quality assessment, not a win probability.', components,
    priceActionEvidenceScore:pa.total, evidenceCount:pa.evidenceCount, selectedLocationId:usableLocation?.id || null,
    selectedLocationOwner:usableLocation?.owner || usableLocation?.source || null, multiTimeframe:{ completed:completedRows.length, aligned:alignedRows.length },
    riskReward:rr == null ? null : +rr.toFixed(4) };
}

/** Final deterministic 60/40 setup score. Trade authorization gates are separate. */
export function calculateHybridSetupScore({ engineZoneScore, geminiConfirmationScore, engineWeight = 0.6 } = {}) {
  const weightInput = Number(engineWeight);
  const weight = Number.isFinite(weightInput) ? clamp(weightInput, 0, 1) : 0.6;
  // Do not coerce null/undefined/empty strings to zero: they mean missing evidence.
  if (!finite(engineZoneScore) || !finite(geminiConfirmationScore)) return {
    total: null, max: 100, grade: 'UNRATED', engineWeight: weight, geminiWeight: 1 - weight,
    reason: 'Both Engine location quality and Gemini completed-price-action evidence are required.',
    owner: 'HYBRID_DECISION_ENGINE', meaning: 'Setup-quality rating, not a win probability.',
  };
  const e = Number(engineZoneScore), g = Number(geminiConfirmationScore);
  const total = Math.round(clamp(e, 0, 100) * weight + clamp(g, 0, 100) * (1 - weight));
  return {
    total, max: 100, grade: total >= 85 ? 'A' : total >= 75 ? 'B' : total >= 65 ? 'C' : 'D',
    engineWeight: weight, geminiWeight: 1 - weight,
    components: { engineZoneQuality: e, priceActionConfirmation: g },
    owner: 'HYBRID_DECISION_ENGINE', meaning: 'Weighted setup-quality score; not a probability or guarantee.',
  };
}
