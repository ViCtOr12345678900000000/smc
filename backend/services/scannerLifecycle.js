// Scanner lifecycle is owned by the SMC Engine when Gemini is unavailable.
// TESTING means a real Engine setup/location model is under observation; it does
// not mean an executable trade has passed confirmation.
export function deriveEngineScannerStatus(engine, confirmedCandidate = null) {
  if (String(confirmedCandidate?.validatedStatus || confirmedCandidate?.status || '').toUpperCase() === 'CONFIRMED') return 'CONFIRMED';
  if (!engine || String(engine?.engineAnalysisStatus || '').toUpperCase() === 'UNAVAILABLE') return 'WAITING';

  const models = Array.isArray(engine.candidateModels) ? engine.candidateModels : [];
  const hasObservedModel = models.some(model => ['TESTING', 'WATCHING', 'OBSERVING'].includes(String(model?.state || '').toUpperCase()));
  const hasActiveLocation = !!engine.activeZone || !!engine.htfMarketMap?.activeZone || !!engine.primaryHTFZone;
  const lifecycle = String(engine.lifecycleState || '').toUpperCase();
  const hasDirectionalCandidate = ['BULLISH', 'BEARISH'].includes(String(engine.direction || '').toUpperCase());
  if (hasObservedModel || hasActiveLocation || ['TESTING', 'WAITING_CONFIRMATION', 'CONFIRMED_CANDIDATE'].includes(lifecycle)) {
    return 'TESTING';
  }
  // A directional bias alone is not a setup and must not be promoted to TESTING.
  return 'WAITING';
}

export function deriveScannerStatus(engineStatus, geminiStatus) {
  const engine = String(engineStatus || 'WAITING').toUpperCase();
  const gemini = String(geminiStatus || 'UNAVAILABLE').toUpperCase();
  if (gemini === 'UNAVAILABLE' || gemini === 'OFF' || gemini === 'MONITORING') {
    return ['CONFIRMED', 'TESTING'].includes(engine) ? engine : 'WAITING';
  }
  const rank = { CONFIRMED: 3, TESTING: 2, WAITING: 1, INVALIDATED: 0, NO_TRADE: 0 };
  return (rank[engine] ?? 1) >= (rank[gemini] ?? 1) ? engine : gemini;
}

const opportunityHistory = new Map();
const ACTIVE_OPPORTUNITY_STATES = new Set(['WATCHING','CONFIRMED']);

/** Track per-symbol setup-family transitions across scanner refreshes. This is observational only. */
export function applyOpportunityLifecycle(symbol, opportunityMap, now = Date.now()) {
  if (!opportunityMap || !Array.isArray(opportunityMap.candidates)) return opportunityMap || null;
  const candidates = opportunityMap.candidates.map(candidate => {
    const key = `${String(symbol || '').toUpperCase()}:${candidate.id || candidate.family}`;
    const state = String(candidate.state || 'NOT_PRESENT').toUpperCase();
    const previous = opportunityHistory.get(key);
    const active = ACTIVE_OPPORTUNITY_STATES.has(state);
    const previousActive = previous && ACTIVE_OPPORTUNITY_STATES.has(previous.state);
    let transition = 'UNCHANGED';
    if (active && !previousActive) transition = 'DETECTED';
    else if (state === 'CONFIRMED' && previous?.state === 'WATCHING') transition = 'CONFIRMED';
    else if (state === 'WATCHING' && previous?.state === 'CONFIRMED') transition = 'REGRESSED_TO_WATCHING';
    else if (!active && previousActive) transition = 'NO_LONGER_PRESENT';
    else if (active && previous?.state === state) transition = 'PERSISTING';
    const firstSeenAt = active ? (previousActive ? previous.firstSeenAt : now) : null;
    const record = { state, firstSeenAt, lastSeenAt:now, transition };
    opportunityHistory.set(key, record);
    return { ...candidate, lifecycleTracking: { ...record, ageMs:firstSeenAt == null ? 0 : Math.max(0, now-firstSeenAt), observationalOnly:true } };
  });
  // Bound memory if the scanner universe changes over time.
  for (const [key, value] of opportunityHistory) if (now-value.lastSeenAt > 24*60*60*1000) opportunityHistory.delete(key);
  return { ...opportunityMap, candidates, lifecycleTrackingEnabled:true };
}
