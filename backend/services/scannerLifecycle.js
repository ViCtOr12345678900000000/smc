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
