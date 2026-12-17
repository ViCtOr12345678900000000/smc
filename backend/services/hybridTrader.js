/** Gemini trader validation. Engine supplies deterministic structural intelligence;
 * Gemini owns 4H reaction-zone discovery, price-action interpretation and the final
 * analytical trade decision. System risk controls retain veto authority. No broker orders.
 */
import { scoreEngineZone, scoreGeminiConfirmation, scoreGeminiTrader, calculateHybridSetupScore } from './hybridScoring.js';
import { buildPriceZoneIntelligence } from './priceZoneIntelligence.js';
import { calculatePositionSize, evaluatePortfolioRisk } from '../engine/risk.js';
import { normalizeMinRR } from './riskRewardPolicy.js';
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const upper = value => String(value ?? '').toUpperCase();
const invalid = z => ['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(upper(z.status || z.lifecycle));
const bullish = z => {
  const d = upper(z.direction || z.type || z.side);
  return d.includes('BULL') || d.includes('SUPPORT') || d.includes('DEMAND');
};

export function buildEngineIntelligence({ engineContext = null, htfMap = null, livePrice = null, previousPrice = null, lastCompletedCandle = null, symbol = null, timeframe = '4H' } = {}) {
  const map = htfMap || engineContext?.htfMarketMap || engineContext?.engine4HZoneMap || null;
  const locations = map?.marketLocations || engineContext?.marketLocations || {};
  const rawZoneCandidates = [
    ...(Array.isArray(map?.displayReactionZones) ? map.displayReactionZones : []),
    ...(Array.isArray(map?.reactionZones) ? map.reactionZones : []),
    ...(Array.isArray(map?.zones) ? map.zones : []),
  ];
  // Reaction zones must come from the authoritative 4H map and carry an explicit
  // reaction taxonomy. Never promote generic support/resistance or a secondary
  // timeframe's legacy location into an institutional reaction zone.
  const rawZones = rawZoneCandidates.filter(z => ['BULLISH_REACTION','BEARISH_REACTION'].includes(upper(z?.type)));
  const unique = new Map();
  for (const z of rawZones) {
    if (!z || !finite(z.low) || !finite(z.high) || Number(z.high) <= Number(z.low)) continue;
    const id = String(z.id || `${z.type}:${z.low}:${z.high}`);
    if (!unique.has(id)) unique.set(id, { ...z, id, owner: 'SMC_ENGINE', source: z.source || 'SMC_ENGINE' });
  }
  const scoredZones = [...unique.values()].map(z => ({ ...z, engineZoneQuality: scoreEngineZone(z) }));
  const bullishZones = scoredZones.filter(z => bullish(z) && !invalid(z));
  const bearishZones = scoredZones.filter(z => !bullish(z) && upper(z.direction || z.type).match(/BEAR|RESIST|SUPPLY/) && !invalid(z));
  const rawSR = [
    ...(Array.isArray(map?.supportResistance) ? map.supportResistance : []),
    ...(Array.isArray(locations?.supportResistance) ? locations.supportResistance : []),
    ...(Array.isArray(engineContext?.srZonesHTF) ? engineContext.srZonesHTF : []),
  ];
  const srUnique = new Map();
  for (const z of rawSR) {
    if (!z || !(finite(z.price) || finite(z.level) || (finite(z.low) && finite(z.high)))) continue;
    const id = String(z.id || `${z.type}:${z.price ?? `${z.low}:${z.high}`}`);
    if (!srUnique.has(id)) srUnique.set(id, { ...z, id, owner: 'SMC_ENGINE', source: z.source || 'SMC_ENGINE' });
  }
  const supportResistance = [...srUnique.values()].map(z => {
    // A price-only S/R level is converted to a volatility-scaled band by the Engine,
    // never by Gemini. Prefer an explicit Engine ATR; otherwise use a conservative
    // 0.02% price-width fallback and retain the derivation in the evidence.
    const level = finite(z.price) ? Number(z.price) : finite(z.level) ? Number(z.level) : null;
    const atr = Number(z.atr || z.evidence?.atr || locations?.atr || map?.atr || 0);
    const halfWidth = finite(z.low) && finite(z.high) ? null : atr > 0 ? atr * 0.12 : level !== null ? Math.abs(level) * 0.0001 : null;
    const normalized = level !== null && halfWidth !== null
      ? { ...z, low: level - halfWidth, high: level + halfWidth, price: level, atr: atr || null, boundaryMethod: atr > 0 ? 'ENGINE_ATR_SCALED_S_R_BAND' : 'ENGINE_PRICE_SCALE_FALLBACK', evidence: { ...(z.evidence || {}), atr: atr || null, derivedBandHalfWidth: halfWidth } }
      : z;
    return { ...normalized, engineZoneQuality: scoreEngineZone(normalized) };
  });
  const opportunityLocations = (engineContext?.opportunityMap?.candidates || []).filter(c => c?.location && ['CONFIRMED','WATCHING'].includes(upper(c.state)) && finite(c.location.low) && finite(c.location.high) && Number(c.location.high) > Number(c.location.low)).map(c => ({ ...c.location, id: c.location.id || c.id, type: c.family, direction: c.side, status: c.state, owner: 'SMC_ENGINE', source: 'SMC_ENGINE', engineOpportunityId: c.id }));
  const orderBlocks = (engineContext?.orderBlocks || map?.orderBlocks || locations?.orderBlocks || []).slice(0,8);
  const breakerBlocks = (engineContext?.breakers || engineContext?.breakerBlocks || map?.breakerBlocks || locations?.breakerBlocks || []).slice(0,8);
  const fairValueGaps = (engineContext?.fvgs || engineContext?.fairValueGaps || map?.fairValueGaps || locations?.fairValueGaps || []).slice(0,8);
  const allZones = [...bullishZones, ...bearishZones, ...supportResistance, ...opportunityLocations, ...orderBlocks, ...breakerBlocks, ...fairValueGaps];
  const priceZoneIntelligence = buildPriceZoneIntelligence({ zones: allZones, livePrice, previousPrice, lastCompletedCandle, atr: engineContext?.atr || map?.atr || null });
  return {
    owner: 'SMC_ENGINE', independent: true, symbol, timeframe: '4H', livePrice,
    marketStructure: engineContext?.structure || null,
    opportunityMap: engineContext?.opportunityMap || engineContext?.analysis?.opportunityMap || null,
    opportunityLocations,
    candidateModels: engineContext?.candidateModels || [],
    confirmedSetupCandidates: engineContext?.confirmedSetupCandidates || [],
    liquidity: engineContext?.liquidity || null,
    displacement: engineContext?.displacement || null,
    orderBlocks,
    breakerBlocks,
    fairValueGaps,
    marketRegime: engineContext?.regime || null,
    supportResistance, marketLocations: locations,
    zoneDetection: map?.zoneDetection || engineContext?.htfMarketMap?.zoneDetection || null,
    breakout: engineContext?.breakout || null,
    htfLocationGate: engineContext?.htfLocationGate || null,
    bullishReactionZones: bullishZones, bearishReactionZones: bearishZones,
    zones: allZones, priceZoneIntelligence,
    activeZone: map?.activeZone || engineContext?.activeZone || null,
    interaction: map?.interaction || engineContext?.reactionEvent || null,
    sourceTimeframe: '4H',
    disclaimer: 'Engine findings are structured evidence, not trade instructions or confirmation.',
  };
}

// Shared fail-closed predicate for every scanner/API publication path. A raw
// Gemini CONFIRMED label is insufficient without an explicit Hybrid approval.
export function isHybridPublicationApproved(decision) {
  return decision?.finalDecision?.approved === true && decision?.finalDecision?.status === 'CONFIRMED' &&
    decision?.technicalValidation?.passed === true && decision?.riskApproval?.approved === true;
}

export function evaluateHybridTrade({ gemini = {}, engineIntelligence = {}, livePrice = null, minRR, engineWeight = 0.6, minHybridScore = 60, accountRisk = null } = {}) {
  minRR = normalizeMinRR(minRR);
  const status = upper(gemini.validatedStatus || gemini.status);
  const side = upper(gemini.side || gemini.direction);
  const entry = Number(gemini.entry), stop = Number(gemini.sl), target = Number(gemini.tp1);
  const isProposal = ['CONFIRMED', 'TESTING'].includes(status) && ['BUY', 'SELL', 'BULLISH', 'BEARISH'].includes(side);
  const isBuy = side === 'BUY' || side === 'BULLISH';
  const issues = [];
  const geminiScore = scoreGeminiConfirmation(gemini);
  if (isProposal) {
    if (![entry, stop, target].every(Number.isFinite)) issues.push('Entry, stop-loss and TP1 must all be finite numbers.');
    else {
      if (isBuy && !(stop < entry && target > entry)) issues.push('BUY geometry invalid: stop must be below entry and TP1 above entry.');
      if (!isBuy && !(stop > entry && target < entry)) issues.push('SELL geometry invalid: stop must be above entry and TP1 below entry.');
      const risk = Math.abs(entry - stop), reward = Math.abs(target - entry);
      const rr = risk > 0 ? reward / risk : 0;
      if (!(rr > 1) || rr < minRR) issues.push(`Risk/reward ${rr.toFixed(4)}R must be strictly above 1R and meet configured minimum ${minRR.toFixed(4)}R.`);
    }
  }
  const geminiReactionZones = (gemini.geminiReactionZones || gemini.reactionZones || []).filter(z => upper(z.owner || z.source) === 'GEMINI' && ['BULLISH_REACTION','BEARISH_REACTION'].includes(upper(z.type)));
  const zones = [
    ...(engineIntelligence.bullishReactionZones || []),
    ...(engineIntelligence.bearishReactionZones || []),
    ...geminiReactionZones,
    ...(engineIntelligence.supportResistance || []),
    ...(engineIntelligence.orderBlocks || []),
    ...(engineIntelligence.breakerBlocks || []),
    ...(engineIntelligence.fairValueGaps || []),
  ].filter(z => z && !invalid(z) && !z.candidateOnly && finite(z.low) && finite(z.high) && Number(z.high) > Number(z.low));
  const eligibleReactionZones = [...(engineIntelligence.bullishReactionZones || []), ...(engineIntelligence.bearishReactionZones || []), ...geminiReactionZones]
    .filter(z => z && !invalid(z) && !z.candidateOnly && finite(z.low) && finite(z.high) && Number(z.high) > Number(z.low));
  const eligibleEngineStructuralLocations = [
    ...(engineIntelligence.supportResistance || []), ...(engineIntelligence.orderBlocks || []),
    ...(engineIntelligence.breakerBlocks || []), ...(engineIntelligence.fairValueGaps || []),
  ].filter(z => z && !invalid(z) && !z.candidateOnly && finite(z.low) && finite(z.high) && Number(z.high) > Number(z.low))
    .map(z => ({ ...z, owner:'SMC_ENGINE', source:'SMC_ENGINE' }));
  const eligibleLocations = [...eligibleReactionZones, ...eligibleEngineStructuralLocations];
  const allOpportunityCandidates = (engineIntelligence.opportunityMap?.candidates || engineIntelligence.opportunityMap?.confirmed || [])
    .filter(c => c && ['Bullish','Bearish'].includes(c.side) && c.owner === 'SMC_ENGINE' && ['CONFIRMED','WATCHING'].includes(upper(c.state)) && c.location && finite(c.location.low) && finite(c.location.high) && Number(c.location.high) > Number(c.location.low));
  // WATCHING is useful dashboard intelligence, but it is never a selectable
  // Hybrid authority. Only an Engine-confirmed family can anchor a proposal.
  const opportunityCandidates = allOpportunityCandidates.filter(c => upper(c.state) === 'CONFIRMED' && c.triggerConfirmed === true);
  // A completed-candle rejection can close just beyond the selected Gemini or Engine location. Permit a
  // tightly bounded post-reaction entry only when Gemini supplies at least two
  // independently scored PA evidence items. This is not a free-form proximity
  // override: extension is capped at 50% of the selected location's own width.
  const entryAnchorsLocation = location => {
    if (!location || !finite(location.low) || !finite(location.high) || !finite(entry)) return false;
    const low = Number(location.low), high = Number(location.high), width = high - low;
    if (entry >= low && entry <= high) return true;
    if (!(isProposal && width > 0 && geminiScore.evidenceCount >= 2)) return false;
    const maxExtension = width * 0.5;
    return entry < low ? low - entry <= maxExtension : entry - high <= maxExtension;
  };
  const aligned = eligibleLocations.filter(z => bullish(z) === isBuy && isProposal && entryAnchorsLocation(z));
  const alignedOpportunities = opportunityCandidates.filter(c => (c.side === 'Bullish') === isBuy && isProposal && entryAnchorsLocation(c.location));
  const requestedZoneId = String(gemini.selectedLocationId || gemini.selectedEngineZoneId || gemini.selectedGeminiZoneId || gemini.selectedZoneId || '');
  const selectedZone = (requestedZoneId ? aligned.filter(z => String(z.id) === requestedZoneId) : aligned)
    .sort((a, b) => Number(b.engineZoneQuality?.total || 0) - Number(a.engineZoneQuality?.total || 0))[0] || null;
  const requestedOpportunityId = String(gemini.selectedEngineOpportunityId || gemini.selectedOpportunityId || '');
  const selectedOpportunity = (requestedOpportunityId ? alignedOpportunities.filter(c => String(c.id) === requestedOpportunityId) : alignedOpportunities)
    .sort((a, b) => Number(b.quality || b.score || 0) - Number(a.quality || a.score || 0))[0] || null;
  const selectedOpportunityLocation = selectedOpportunity ? { ...selectedOpportunity.location, id: selectedOpportunity.location.id || selectedOpportunity.id, type: selectedOpportunity.family, direction: selectedOpportunity.side, status: 'CONFIRMED', timeframe: selectedOpportunity.location.timeframe || 'ENTRY', owner: 'SMC_ENGINE', engineOpportunityFamily: selectedOpportunity.family } : null;
  const selectedLocation = selectedZone || selectedOpportunityLocation;
  const selectedLocationOwner = selectedLocation?.owner || selectedLocation?.source || (selectedOpportunityLocation ? 'SMC_ENGINE' : null);
  const locationMatch = selectedLocation ? { matched: true, owner:selectedLocationOwner, method: entry >= Number(selectedLocation.low) && entry <= Number(selectedLocation.high) ? `ENTRY_INSIDE_${selectedLocationOwner}_LOCATION` : 'COMPLETED_CANDLE_REACTION_EXTENSION', low: Number(selectedLocation.low), high: Number(selectedLocation.high), entry, maximumExtension: (Number(selectedLocation.high) - Number(selectedLocation.low)) * 0.5 } : { matched: false, method: 'NO_QUALIFYING_GEMINI_OR_ENGINE_LOCATION', entry };
  if (isProposal && !selectedLocation) issues.push(requestedZoneId || requestedOpportunityId
    ? 'Gemini selected a location/opportunity ID that is missing, direction-misaligned, invalid or outside the permitted location boundary.'
    : 'No active direction-aligned Gemini 4H reaction zone or eligible Engine structural location anchors the proposed entry.');
  const opposing = eligibleLocations.filter(z => bullish(z) !== isBuy && isProposal && entry >= Number(z.low) && entry <= Number(z.high));
  const opposingOpportunities = opportunityCandidates.filter(c => (c.side === 'Bullish') !== isBuy && isProposal && entry >= Number(c.location.low) && entry <= Number(c.location.high));
  if (opposing.length) issues.push('Gemini entry overlaps an active opposing Engine/Gemini location; review structural conflict.');
  // The dashboard always reports a live market-analysis score. When no trade
  // entry has selected a location, score the nearest valid Engine/Gemini location as
  // a reference; absence of a mapped location contributes 0.
  // This score is descriptive only and never bypasses the selected-zone gate.
  const reactionLocations = eligibleLocations;
  const opportunityReferenceLocations = allOpportunityCandidates.map(c => ({ ...c.location, id: c.location.id || c.id, direction: c.side, type: c.family, status: c.state, engineOpportunityId: c.id }));
  const referenceZone = selectedLocation || [...reactionLocations, ...opportunityReferenceLocations]
    .map(z => ({ ...z, _distance: finite(z.distanceToPrice) ? Number(z.distanceToPrice) : finite(livePrice)
      ? Math.max(0, Number(z.low) - Number(livePrice), Number(livePrice) - Number(z.high)) : Number.POSITIVE_INFINITY }))
    .sort((a, b) => a._distance - b._distance || Number(b.engineZoneQuality?.total || 0) - Number(a.engineZoneQuality?.total || 0))[0] || null;
  const engineScore = referenceZone?.engineZoneQuality?.total ?? (selectedOpportunityLocation ? scoreEngineZone(selectedOpportunityLocation).total : 0);
  const geminiTraderScore = scoreGeminiTrader({ ...gemini, selectedLocation }, minRR, { selectedLocation });
  const riskReward = finite(entry) && finite(stop) && finite(target) && Math.abs(entry - stop) > 0
    ? Math.abs(target - entry) / Math.abs(entry - stop) : null;
  const validationChecks = [
    { key:'geminiDecision', label:'Gemini directional decision', passed:isProposal },
    { key:'selectedLocation', label:'Gemini-selected valid location', passed:!!selectedLocation },
    { key:'completedPriceAction', label:'Completed-candle PA evidence', passed:geminiScore.evidenceCount >= 2 },
    { key:'independentCandleVerification', label:'Independent candle verification', passed:gemini.candleVerification?.passed === true },
    { key:'tradeGeometry', label:'Valid entry/SL/TP geometry', passed:[entry,stop,target].every(Number.isFinite) && (isBuy ? stop < entry && target > entry : stop > entry && target < entry) },
    { key:'riskReward', label:'TP1 risk/reward requirement', passed:Number.isFinite(riskReward) && riskReward > 1 && riskReward >= minRR },
    { key:'noStructuralConflict', label:'No opposing-location conflict', passed:opposing.length === 0 && opposingOpportunities.length === 0 },
  ];
  const validationScore = isProposal ? Math.round(validationChecks.filter(x => x.passed).length / validationChecks.length * 100) : null;
  const hybridValidation = { total:validationScore, max:100, grade:validationScore == null ? 'UNRATED' : validationScore >= 100 ? 'PASS' : validationScore >= 67 ? 'PARTIAL' : 'BLOCKED', checks:validationChecks, meaning:'Hybrid validation completeness; not a trading signal, win probability, or replacement for hard approval gates.' };
  // Retain the old weighted metric only as a compatibility diagnostic. It is no
  // longer the Hybrid authority score and must not be used for publication.
  const legacyWeightedScore = calculateHybridSetupScore({ engineZoneScore: engineScore, geminiConfirmationScore: geminiScore.total, engineWeight });
  if (isProposal && selectedZone && !['ACTIVE','VALID','WATCHING','REJECTED','TESTING','APPROACHING','BREAKOUT_RETEST_CONFIRMED','IN_ZONE','TOUCHING','REACTION_DETECTED','CONFIRMED'].includes(upper(selectedZone.status || selectedZone.lifecycle || 'ACTIVE'))) {
    issues.push(`Selected ${selectedLocationOwner || 'market'} location is ${upper(selectedZone.status || selectedZone.lifecycle || 'ACTIVE')}; only an active, valid location can anchor a setup.`);
  }
  // Gemini may select either its own validated reaction zone or an Engine structural location;
  // the selected location still requires completed-candle evidence and system risk approval.
  if (isProposal && geminiScore.evidenceCount === 0) issues.push('No explicit completed-candle price-action confirmation evidence was supplied.');
  if (isProposal && gemini.candleVerification?.passed !== true) issues.push('Independent completed-candle verification did not pass.');
  if (isProposal && geminiScore.total < Number(minHybridScore)) issues.push(`Gemini trader price-action score ${geminiScore.total}/100 is below the configured minimum ${Number(minHybridScore)}/100.`);
  const technicalApproval = status === 'CONFIRMED' && issues.length === 0;
  // Deterministic market-risk gate. Account-level position sizing/exposure cannot
  // be certified without broker/account data, so this approval is explicitly
  // limited to trade geometry, positive risk, minimum R:R and a valid selected location.
  const riskIssues = [];
  if (isProposal) {
    if (![entry, stop, target].every(Number.isFinite)) riskIssues.push('Risk gate: entry, stop and target must be finite.');
    if (!(Number.isFinite(riskReward) && riskReward > 1 && riskReward >= minRR)) riskIssues.push(`Risk gate: reward/risk must be strictly above 1R and meet configured minimum ${minRR.toFixed(4)}R.`);
    if (isBuy ? !(stop < entry && target > entry) : !(stop > entry && target < entry)) riskIssues.push('Risk gate: stop and target must be on the correct sides of entry.');
    if (!selectedLocation) riskIssues.push('Risk gate: no exact direction-aligned Gemini-owned 4H reaction zone or Engine-owned structural location validates this proposal.');
    if (opposing.length || opposingOpportunities.length) riskIssues.push('Risk gate: proposed entry conflicts with an opposing Engine or Gemini location.');
  }
  const marketRiskApproved = status === 'CONFIRMED' && isProposal && riskIssues.length === 0 && technicalApproval;
  let accountRiskResult = { status: 'NOT_ASSESSED', approved: null, scope: 'ACCOUNT_RISK_NOT_CONNECTED', issues: [], positionSize: null, portfolio: null };
  if (accountRisk && typeof accountRisk === 'object') {
    try {
      const positionSize = calculatePositionSize({
        equity: accountRisk.equity, riskPercent: accountRisk.riskPercent,
        entry, stop, tickSize: accountRisk.tickSize, tickValuePerLot: accountRisk.tickValuePerLot,
        minLot: accountRisk.minLot ?? 0, maxLot: accountRisk.maxLot ?? Infinity,
        lotStep: accountRisk.lotStep ?? 0.01,
      });
      const portfolio = evaluatePortfolioRisk({
        openPositions: accountRisk.openPositions || [],
        candidate: { symbol: gemini.symbol || accountRisk.symbol, riskPercent: accountRisk.riskPercent },
        maxOpenRiskPercent: accountRisk.maxOpenRiskPercent ?? 3,
        maxPositions: accountRisk.maxPositions ?? 5,
        maxSymbolPositions: accountRisk.maxSymbolPositions ?? 1,
      });
      const accountIssues = [];
      if (!positionSize.allowed) accountIssues.push(positionSize.reason || 'Account position sizing rejected.');
      if (!portfolio.allowed) accountIssues.push(portfolio.reason || 'Portfolio risk limit rejected.');
      accountRiskResult = { status: accountIssues.length ? 'BLOCKED' : 'PASSED', approved: accountIssues.length === 0, scope: 'ACCOUNT_POSITION_SIZE_AND_PORTFOLIO_EXPOSURE', issues: accountIssues, positionSize, portfolio };
    } catch (error) {
      accountRiskResult = { status: 'BLOCKED', approved: false, scope: 'ACCOUNT_POSITION_SIZE_AND_PORTFOLIO_EXPOSURE', issues: [error.message || 'Account risk inputs are invalid.'], positionSize: null, portfolio: null };
    }
  }
  const riskApproved = marketRiskApproved && accountRiskResult.approved !== false;
  const finalApproved = technicalApproval && riskApproved;
  const finalDecision = finalApproved ? 'CONFIRMED' : (status === 'INVALIDATED' || status === 'EXPIRED' ? status : 'WAITING');
  return {
    architecture: 'ENGINE_MARKET_INTELLIGENCE_GEMINI_AUTONOMOUS_TRADER',
    authority: { marketStructureAndOBFVGSR: 'SMC_ENGINE', reactionZoneDiscoveryAndTradeAnalysis: 'GEMINI', finalTradeDecision: 'GEMINI_SUBJECT_TO_SYSTEM_RISK_VETO', riskVeto: 'RISK_ENGINE', execution: 'MANUAL_USER' },
    scoring: {
      engineZoneQuality: referenceZone?.engineZoneQuality || (selectedOpportunityLocation ? scoreEngineZone(selectedOpportunityLocation) : null) || { total: 0, max: 100, owner: 'SMC_ENGINE', reason: 'No valid Engine 4H reaction zone is currently mapped; S/R is tracked separately.' },
      geminiConfirmation: geminiScore,
      geminiTraderScore,
      selectedLocation: selectedLocation ? { ...selectedLocation, timeframe:selectedLocation.timeframe || selectedLocation.tf || '4H' } : null,
      hybridValidation,
      finalHybrid: hybridValidation,
      legacyWeightedScore,
      selectedZoneId: selectedZone?.id || null,
      selectedEngineZoneId: selectedZone?.owner === 'SMC_ENGINE' ? selectedZone?.id || null : null,
      selectedGeminiZoneId: selectedZone?.owner === 'GEMINI' ? selectedZone?.id || null : null,
      selectedLocationOwner,
      selectedOpportunityId: selectedOpportunity?.id || null,
      selectedOpportunityFamily: selectedOpportunity?.family || null,
      referenceZoneId: referenceZone?.id || null,
      referenceZone: referenceZone ? { ...referenceZone, timeframe: referenceZone.timeframe || referenceZone.tf || '4H' } : null,
      authoritativeLocation: referenceZone ? { ...referenceZone, owner: referenceZone.owner || referenceZone.source || 'SMC_ENGINE', timeframe: referenceZone.timeframe || referenceZone.tf || '4H' } : null,
      scoreType: 'GEMINI_TRADER_PRICE_ACTION_SETUP_QUALITY_NOT_WIN_PROBABILITY',
      methodology: 'Gemini owns the trade assessment. The displayed Gemini score is derived from its explicit completed-candle evidence; Engine structural quality is separate supporting intelligence and does not weight or override Gemini approval.',
    },
    system: 'HYBRID', signalOrigin: 'HYBRID',
    trader: { system: 'GEMINI', status: status || 'WAITING', side: side || 'NEUTRAL', entry: finite(gemini.entry) ? entry : null, stopLoss: finite(gemini.sl) ? stop : null, takeProfit1: finite(gemini.tp1) ? target : null, riskReward },
    priceZoneIntelligence: engineIntelligence.priceZoneIntelligence || buildPriceZoneIntelligence({ zones, livePrice }),
    engine: { independent: true, role: 'DETERMINISTIC_REGIME_STRUCTURE_OB_BB_FVG_SR_INTELLIGENCE', opportunityMap: engineIntelligence.opportunityMap || null, zones: engineIntelligence.zones || [], structuralLocations:eligibleEngineStructuralLocations, bullishReactionZones: engineIntelligence.bullishReactionZones || [], bearishReactionZones: engineIntelligence.bearishReactionZones || [], supportResistance: engineIntelligence.supportResistance || [], structure: engineIntelligence.marketStructure || null, liquidity: engineIntelligence.liquidity || null, regime: engineIntelligence.marketRegime || null },
    technicalValidation: { passed: technicalApproval, issues, opposingZoneConflict: opposing.length > 0 || opposingOpportunities.length > 0, selectedEngineZoneId: selectedZone?.owner === 'SMC_ENGINE' ? selectedZone?.id || null : null, selectedGeminiZoneId: selectedZone?.owner === 'GEMINI' ? selectedZone?.id || null : null, selectedLocationOwner, selectedOpportunityId: selectedOpportunity?.id || null, selectedEngineOpportunityId: selectedOpportunity?.id || null, minimumGeminiEvidenceScore: Number(minHybridScore), hybridValidationScore: hybridValidation.total },
    riskApproval: { status: riskApproved ? (accountRiskResult.approved === true ? 'MARKET_AND_ACCOUNT_RISK_GATES_PASSED_MANUAL_EXECUTION' : 'MARKET_RISK_GATES_PASSED_ACCOUNT_RISK_NOT_ASSESSED') : 'BLOCKED', approved: riskApproved, scope: accountRiskResult.approved === true ? 'MARKET_AND_ACCOUNT_RISK_VALIDATION' : 'MARKET_TRADE_VALIDATION_ONLY', issues: [...riskIssues, ...accountRiskResult.issues], accountRiskSizing: accountRiskResult.status, accountRisk: accountRiskResult, reason: riskApproved ? 'Market trade geometry, selected location and configured R:R passed. Account-level checks are included only when verified account and instrument specifications are supplied; execution remains manual.' : 'Mandatory market or supplied account-risk checks did not pass, or no confirmed proposal was supplied.' },
    finalDecision: { status: finalDecision, approved: finalApproved, owner:'GEMINI', gates: { geminiConfirmed: status === 'CONFIRMED', technicalValidation: technicalApproval, marketRisk: marketRiskApproved, accountRisk: accountRiskResult.approved }, reason: finalApproved ? 'Gemini trader decision, selected location, completed-candle evidence, geometry and system risk safeguards passed.' : 'Gemini decision remains subject to completed-candle, location, geometry and system risk safeguards.' },
    locationValidation: { ...locationMatch, selectedLocationId: selectedLocation?.id || null, selectedLocationOwner, selectedLocationType: selectedLocation?.type || null, completedCandleEvidenceCount: geminiScore.evidenceCount, extensionRule: 'Outside-zone entry accepted only up to 50% of location width with at least two scored completed-candle PA evidence items.' },
    evaluationDiagnostics: { stages: [
      { stage: 'ENGINE_OPPORTUNITY', status: allOpportunityCandidates.some(c => upper(c.state) === 'CONFIRMED') ? 'CONFIRMED' : allOpportunityCandidates.length ? 'WATCHING' : 'NO_CANDIDATE', detail: `${opportunityCandidates.length} confirmed trade-authority opportunity candidate(s); ${allOpportunityCandidates.length} total eligible scanner candidate(s).`, candidates: allOpportunityCandidates.map(c => ({ id:c.id, family:c.family, side:c.side, state:c.state, triggerConfirmed:!!c.triggerConfirmed, locationId:c.location?.id || c.locationId || null })) },
      { stage: 'GEMINI', status: status === 'CONFIRMED' ? 'PASSED' : status || 'WAITING', detail: status === 'CONFIRMED' ? 'Gemini confirmed the proposal.' : `Gemini status: ${status || 'WAITING'}.` },
      { stage: 'ENGINE_LOCATION', status: selectedLocation ? 'PASSED' : isProposal ? 'BLOCKED' : 'PENDING', detail: selectedLocation ? `${locationMatch.method}; ${selectedLocation.id || 'market location'} selected.` : isProposal ? 'No qualifying direction-aligned Gemini reaction zone or Engine structural location anchored the entry.' : 'No confirmed trade proposal to validate.' },
      { stage: 'TECHNICAL_HYBRID', status: technicalApproval ? 'PASSED' : isProposal ? 'BLOCKED' : 'PENDING', detail: issues.join(' ') || (technicalApproval ? 'Gemini technical evidence and system validation gates passed.' : 'Awaiting a confirmed Gemini proposal.') },
      { stage: 'MARKET_RISK', status: marketRiskApproved ? 'PASSED' : isProposal ? 'BLOCKED' : 'PENDING', detail: riskIssues.join(' ') || (marketRiskApproved ? 'Trade geometry and configured minimum RR passed.' : 'Awaiting a confirmed proposal and technical approval.'), riskReward, minimumRRExclusive: minRR, rrPassed: Number.isFinite(riskReward) && riskReward > 1 && riskReward >= minRR },
      { stage: 'ACCOUNT_RISK', status: accountRiskResult.approved === true ? 'PASSED' : accountRiskResult.approved === false ? 'BLOCKED' : 'NOT_ASSESSED', detail: accountRiskResult.issues.join(' ') || 'Account-level risk is not assessed without verified account and instrument specifications.' },
      { stage: 'HYBRID_VALIDATION', status: validationScore === 100 ? 'PASSED' : validationScore == null ? 'PENDING' : 'PARTIAL', detail: `${validationChecks.filter(x => x.passed).length}/${validationChecks.length} validation checks passed.`, checks:validationChecks },
      { stage: 'PUBLICATION', status: finalApproved ? 'APPROVED' : 'BLOCKED', detail: finalApproved ? 'Gemini trader decision is approved for manual publication.' : 'Publication withheld; inspect preceding blocked/pending stages.' },
    ] },
    execution: { mode: 'MANUAL_USER_EXECUTION', orderSubmitted: false, reason: 'Analysis and Telegram delivery only; no broker order placement or account management.' },
    openTradeManagement: { owner: 'GEMINI_TRADE_ANALYSIS_ONLY', enabledForAnalysis: true, emergencyAuthority: 'RISK_ENGINE', brokerActionsEnabled: false },
    evaluatedAt: new Date().toISOString(),
  };
}
