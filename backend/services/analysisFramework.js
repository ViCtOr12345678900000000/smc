const clean = (v) => Array.isArray(v) ? v.filter(x => x != null && String(x).trim()).map(x => String(x).trim()).slice(0, 12) : [];
const sideOf = (v) => { const s=String(v||'').toUpperCase(); return s.includes('BUY')||s.includes('BULL')||s.includes('LONG')?'BUY':s.includes('SELL')||s.includes('BEAR')||s.includes('SHORT')?'SELL':null; };
const statusOf = (v) => String(v?.validatedStatus || v?.status || 'WAITING').toUpperCase();
const normalizeClassification = (value, fallback) => { const s=String(value||fallback||'NOT READY').toUpperCase().replaceAll('_',' '); if (['EXCEPTIONAL','STRONG','READY'].includes(s)) return 'READY'; if (['DEVELOPING','TESTING'].includes(s)) return 'DEVELOPING'; if (['INVALIDATED','EXPIRED'].includes(s)) return 'INVALIDATED'; return 'NOT READY'; };

export function buildEngineFramework(engine = {}, { symbol, tf, livePrice, status: statusOverride } = {}) {
  const a = engine.analysis || {};
  const legacyEngineTotal = engine.score?.total != null && (Number(engine.score?.max) === 20 || (engine.score?.max == null && Number(engine.score.total) <= 20)) ? Number(engine.score.total) * 5 : null;
  const score = Number(engine.score100 ?? (engine.score20 != null ? Number(engine.score20) * 5 : null) ?? legacyEngineTotal ?? engine.score?.total ?? a.score?.total ?? 0);
  const reportStatus = String(statusOverride || statusOf(engine)).toUpperCase();
  const decision = reportStatus === 'CONFIRMED' ? String(engine.decision || a.decision || sideOf(engine.direction) || 'WAIT').toUpperCase() : 'WAIT';
  const side = sideOf(engine.direction || decision);
  const zones = (a.keyZones || engine.keyZones || []).slice(0, 12).map(z => ({
    type: z.type || z.category || 'ZONE', low: z.low ?? z.price ?? null, high: z.high ?? z.price ?? null,
    timeframe: z.timeframe || z.tf || tf || null, status: z.status || 'MAPPED', source: z.source || z.id || null,
  }));
  const confirmed = clean(a.confirmation?.observed || engine.confirmation?.observed);
  const missing = clean(a.confirmation?.missing || engine.confirmation?.missing || engine.rejectionDiagnostics?.rejectedAt);
  const classification = normalizeClassification(a.classification || engine.classification, reportStatus==='CONFIRMED'?'READY':score>=50?'DEVELOPING':'NOT READY');
  const tp3 = engine.tp3 ?? a.tp3 ?? null;
  return {
    version: '12-SECTION-V1', analyst: 'SMC_ENGINE', symbol: symbol || engine.symbol, timeframe: tf || engine.tf || engine.entryTf,
    marketBias: a.marketBias || engine.bias || engine.trend || engine.direction || 'NEUTRAL',
    keyZones: zones,
    setup: a.setup || engine.setupCategory || engine.entryModel || engine.candidateModels?.find(x=>x.state!=='NOT_PRESENT')?.model || 'No qualified setup identified',
    confirmation: { confirmed, missing, timeframe: engine.confirmTf || null },
    score: { total: score, max: 100, breakdown: engine.scoreBreakdown || engine.score?.breakdown || a.score?.breakdown || {} },
    classification: reportStatus === 'CONFIRMED' ? classification : (classification === 'READY' ? 'DEVELOPING' : classification), decision: ['BUY','SELL','WAIT'].includes(decision) ? decision : 'WAIT',
    entry: reportStatus === 'CONFIRMED' ? (engine.entry ?? a.entry ?? null) : null, sl: reportStatus === 'CONFIRMED' ? (engine.sl ?? a.sl ?? null) : null,
    tp1: reportStatus === 'CONFIRMED' ? (engine.tp1 ?? a.tp1 ?? null) : null, tp2: reportStatus === 'CONFIRMED' ? (engine.tp2 ?? a.tp2 ?? null) : null, tp3: reportStatus === 'CONFIRMED' ? tp3 : null,
    riskToReward: reportStatus === 'CONFIRMED' ? (engine.rr ?? a.riskReward ?? null) : null,
    invalidation: engine.invalidation ?? a.invalidation ?? engine.sl ?? null,
    rationale: engine.reason || engine.rationale || a.rationale || '', currentPrice: livePrice ?? engine.price ?? a.currentPrice ?? null,
    status: reportStatus, side,
  };
}

export function buildGeminiFramework(gemini = {}, { symbol, tf, livePrice } = {}) {
  const status = statusOf(gemini);
  const side = sideOf(gemini.side || gemini.direction || gemini.finalDecision);
  const hasGeometry = [gemini.entry, gemini.sl, gemini.tp1].every(v => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0);
  const rawBreakdown = { ...(gemini.scoreBreakdown || {}) };
  const hasBreakdown = ['htfContext','srLocation','structure','liquidity','obFvg','displacement','candleConfirmation','ltfConfirmation','targetSpace','rrQuality'].some(k => rawBreakdown[k] !== undefined);
  // RR quality cannot be credited until executable entry, stop and first target exist.
  if (!hasGeometry && hasBreakdown) rawBreakdown.rrQuality = 0;
  const scoreKeys = ['htfContext','srLocation','structure','liquidity','obFvg','displacement','candleConfirmation','ltfConfirmation','targetSpace','rrQuality'];
  const breakdown = Object.fromEntries(scoreKeys.map(k => [k, Math.max(0, Math.min(2, Math.round(Number(rawBreakdown[k]) || 0)))]));
  const legacyGeminiTotal = gemini.score?.total != null && (Number(gemini.score?.max) === 20 || (gemini.score?.max == null && Number(gemini.score.total) <= 20)) ? Number(gemini.score.total) * 5 : null;
  const score = hasBreakdown ? Object.values(breakdown).reduce((a, b) => a + b, 0) * 5 : Number(gemini.score100 ?? (gemini.score20 != null ? Number(gemini.score20) * 5 : null) ?? legacyGeminiTotal ?? 0);
  const zones = [ ...(gemini.reactionZones || []), ...(gemini.geminiSR || []), ...(gemini.orderBlocks || []), ...(gemini.fvgs || []) ].slice(0, 12).map(z => ({
    type: z.type || z.category || 'ZONE', low: z.low ?? z.price ?? null, high: z.high ?? z.price ?? null,
    timeframe: z.timeframe || z.tf || tf || null, status: z.status || 'MAPPED', source: z.source || z.id || null,
  }));
  const requestedClass = normalizeClassification(gemini.classification, score>=50?'DEVELOPING':'NOT READY');
  const classification = status === 'INVALIDATED' ? 'INVALIDATED' : status === 'CONFIRMED' && hasGeometry ? 'READY' : (status === 'TESTING' || requestedClass === 'READY' || score >= 50 ? 'DEVELOPING' : 'NOT READY');
  return {
    version: '12-SECTION-V1', analyst: 'GEMINI', symbol: symbol || gemini.symbol, timeframe: tf || gemini.tf || gemini.entryTf,
    marketBias: gemini.marketBias || gemini.direction || 'NEUTRAL', candidateDirection: side, keyZones: zones,
    setup: gemini.setup || gemini.setupCategory || gemini.entryModel || 'No qualified setup identified',
    confirmation: { confirmed: clean(gemini.confirmation?.confirmed || gemini.independentEvidence || gemini.smcEvidence || gemini.priceActionEvidence), missing: clean(gemini.confirmation?.missing || gemini.missingConditions), timeframe: gemini.confirmTf || null },
    score: { total: score, max: 100, breakdown },
    classification, decision: status === 'CONFIRMED' && hasGeometry ? (side || 'WAIT') : 'WAIT',
    entry: status === 'CONFIRMED' && hasGeometry ? gemini.entry : null, sl: status === 'CONFIRMED' && hasGeometry ? gemini.sl : null, tp1: status === 'CONFIRMED' && hasGeometry ? gemini.tp1 : null, tp2: status === 'CONFIRMED' && hasGeometry ? (gemini.tp2 ?? null) : null, tp3: status === 'CONFIRMED' && hasGeometry ? (gemini.tp3 ?? null) : null,
    riskToReward: status === 'CONFIRMED' && hasGeometry ? (gemini.rr ?? null) : null, invalidation: gemini.invalidation ?? null,
    rationale: gemini.aiExplanation || gemini.reasoningFor || '', currentPrice: livePrice ?? gemini.livePrice ?? null,
    status, side,
  };
}

// Deliberately advisory: confluence classifies independent opinions but never
// overwrites either analyst's status or blocks a valid single-system setup.
export function buildConfluence(engine, gemini) {
  const es = statusOf(engine), gs = statusOf(gemini);
  const ed = sideOf(engine?.side || engine?.direction || engine?.decision);
  const gd = sideOf(gemini?.side || gemini?.direction || gemini?.decision);
  let classification = 'NO-TRADE / BOTH WAITING';
  let note = 'Neither analyst currently has a confirmed directional setup.';
  let finalDecision = 'WAIT';
  if (es === 'CONFIRMED' && gs === 'CONFIRMED' && ed && ed === gd) {
    classification = 'HIGH CONFLUENCE'; finalDecision = ed; note = `Both independent analysts confirm ${ed}. Risk and evidence checks still apply.`;
  } else if (es === 'CONFIRMED' && gs === 'CONFIRMED' && ed && gd && ed !== gd) {
    classification = 'DIRECTIONAL CONFLICT'; finalDecision = 'WAIT'; note = 'The analysts have confirmed opposing directions. Do not combine these signals; review the evidence and risk.';
  } else if ((es === 'CONFIRMED' || gs === 'CONFIRMED') && ed && gd && ed !== gd) {
    classification = 'CONFIRMED SIGNAL / OPPOSING VIEW'; finalDecision = 'WAIT'; note = `One analyst has a confirmed ${es === 'CONFIRMED' ? ed : gd} setup while the other currently leans ${es === 'CONFIRMED' ? gd : ed}. Keep the confirmed signal separate and review the opposing evidence before execution.`;
  } else if (es === 'CONFIRMED' && ed) {
    classification = 'ENGINE-ONLY VALIDATED'; finalDecision = ed; note = `SMC Engine has a confirmed ${ed} setup; Gemini has not independently confirmed it.`;
  } else if (gs === 'CONFIRMED' && gd) {
    classification = 'GEMINI-ONLY VALIDATED'; finalDecision = gd; note = `Gemini has a confirmed ${gd} setup; SMC Engine has not independently confirmed it.`;
  } else if (ed && gd && ed !== gd) {
    classification = 'DIRECTIONAL DIVERGENCE'; note = 'The analysts currently lean in opposite directions; wait for clearer evidence.';
  } else if (es === 'TESTING' || gs === 'TESTING') {
    classification = 'SETUP DEVELOPING'; note = 'At least one analyst is tracking a developing setup, but confirmation is incomplete.';
  }
  return { classification, finalDecision, note, engine: { status: es, side: ed }, gemini: { status: gs, side: gd }, agreement: !!(ed && gd && ed === gd), generatedAt: new Date().toISOString() };
}
