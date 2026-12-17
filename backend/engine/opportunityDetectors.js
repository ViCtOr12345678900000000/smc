const upper = value => String(value ?? '').toUpperCase();
const finite = value => Number.isFinite(Number(value));
const validBand = zone => zone && finite(zone.low) && finite(zone.high) && Number(zone.high) > Number(zone.low);
const sideFor = value => /BULL|BUY|DEMAND/.test(upper(value)) ? 'Bullish' : /BEAR|SELL|SUPPLY/.test(upper(value)) ? 'Bearish' : null;
const invalid = zone => ['BROKEN','INVALIDATED','EXPIRED','MITIGATED'].includes(upper(zone?.status || zone?.lifecycle));
const intersects = (c, z) => validBand(z) && Number(c.low) <= Number(z.high) && Number(c.high) >= Number(z.low);
const closeInDirection = (c, side) => side === 'Bullish' ? Number(c.close) > Number(c.open) : Number(c.close) < Number(c.open);
const make = (family, side, state, location, evidence, extra = {}) => ({
  id: `${family}:${location?.id || location?.idx || 'MARKET'}`, family, model: family, side: side || null,
  state, triggerConfirmed: state === 'CONFIRMED', location: location && validBand(location) ? { ...location } : null,
  locationId: location?.id || null, evidence: (evidence || []).filter(Boolean), owner: 'SMC_ENGINE', ...extra,
});

/** Deterministic opportunity discovery. Candidates are observations, never trade permissions. */
export function detectOpportunityFamilies({ candles = [], reactionZones = [], orderBlocks = [], liveOrderBlocks = [], fairValueGaps = [], liveFvgs = [], breakout = {}, regime = {}, structure = {}, liquidity = {}, atr = 0, htfBias = 'Neutral', reactionConfirmed = false, reactionDirection = null, sweepSide = null, triggeredOB = null, triggeredFVG = null, failedBreakoutEvent = null, breakoutEvent = null, displacement = false } = {}) {
  const rows = (candles || []).filter(c => c && c.complete !== false && c.closed !== false && c._stale !== true);
  const last = rows.at(-1), prev = rows.at(-2);
  const candidates = [];
  const add = c => candidates.push(c);
  const activeReactions = (reactionZones || []).filter(z => validBand(z) && !invalid(z));
  const reaction = activeReactions.find(z => (reactionConfirmed && sideFor(z.direction || z.type) === reactionDirection) || intersects(last || {}, z));
  if (reactionConfirmed && reaction) add(make('REACTION_ZONE', reactionDirection, 'CONFIRMED', reaction, ['Engine-owned 4H reaction zone interaction', 'Completed-candle rejection confirmed']));
  else if (reaction) add(make('REACTION_ZONE', sideFor(reaction.direction || reaction.type), 'WATCHING', reaction, ['Price is testing or intersecting an Engine reaction zone']));
  else add(make('REACTION_ZONE', null, 'NOT_PRESENT', null, ['No active reaction-zone interaction']));

  const events = breakout?.events || [];
  const br = breakoutEvent || events.find(e => e.status === 'RETEST_HELD') || null;
  const failed = failedBreakoutEvent || events.find(e => ['FAILED_BREAKOUT','FAILED_BREAKDOWN'].includes(e.type)) || null;
  const structureSide = /BOS_UP|BULL/.test(upper(structure.type || structure.label || structure.bias)) ? 'Bullish' : /BOS_DOWN|BEAR/.test(upper(structure.type || structure.label || structure.bias)) ? 'Bearish' : null;
  if (br) {
    const side = sideFor(br.type || br.direction) || structureSide;
    const level = Number(br.level);
    const band = finite(level) && Number(atr) > 0 ? { id: `BREAKOUT:${level}`, low: level - Number(atr)*0.1, high: level + Number(atr)*0.1, type: 'BREAKOUT_RETEST', timeframe: br.timeframe || 'ENTRY' } : null;
    add(make('BOS_BREAKOUT_RETEST', side, 'CONFIRMED', band, [br.type || 'Structural breakout retest', br.note || 'Retest held', 'Engine breakout event']));
  } else if (failed) add(make('BOS_BREAKOUT_RETEST', sideFor(failed.direction || failed.type), 'NOT_PRESENT', null, ['A failed breakout is tracked separately from a successful BOS retest']));
  else if (structureSide && displacement) add(make('BOS_BREAKOUT_RETEST', structureSide, 'WATCHING', null, ['Directional BOS and displacement observed; acceptance and retest still required']));
  else add(make('BOS_BREAKOUT_RETEST', null, 'NOT_PRESENT', null, ['No confirmed BOS/retest sequence']));

  // Failed breaks are a separate reversal family, not a successful BOS retest.
  if (failed) {
    const failedType = upper(failed.type);
    const failedSide = sideFor(failed.direction) || (failedType.includes('FAILED_BREAKOUT') ? 'Bearish' : failedType.includes('FAILED_BREAKDOWN') ? 'Bullish' : null);
    const reclaimed = !!(last && failedSide && closeInDirection(last, failedSide));
    add(make('FAILED_BREAKOUT_REVERSAL', failedSide, reclaimed ? 'CONFIRMED' : 'WATCHING', null,
      [failed.type || 'Failed structural break', reclaimed ? 'Completed candle closed in the reversal direction' : 'Waiting for completed directional reclaim/rejection'],
      { triggerConfirmed: reclaimed, reversalLevel: Number.isFinite(Number(failed.level)) ? Number(failed.level) : null }));
  } else add(make('FAILED_BREAKOUT_REVERSAL', null, 'NOT_PRESENT', null, ['No failed breakout or breakdown event']));

  const fvgs = [...(liveFvgs || fairValueGaps || [])].filter(z => validBand(z) && !invalid(z));
  const fvg = triggeredFVG || fvgs.find(z => last && intersects(last, z));
  if (fvg && last && closeInDirection(last, sideFor(fvg.type))) add(make('FVG_RETRACEMENT', sideFor(fvg.type), 'CONFIRMED', fvg, ['Price retested an unmitigated Engine FVG', 'Completed candle closed in the FVG direction']));
  else if (fvg) add(make('FVG_RETRACEMENT', sideFor(fvg.type), 'WATCHING', fvg, ['Unmitigated FVG is being tested; confirmation pending']));
  else add(make('FVG_RETRACEMENT', null, 'NOT_PRESENT', null, ['No eligible FVG retest']));

  const sweep = sweepSide || (liquidity?.sweepReversal?.isReversal === true ? sideFor(liquidity.sweepReversal.direction) : null);
  if (sweep && last && closeInDirection(last, sweep)) add(make('LIQUIDITY_SWEEP_REVERSAL', sweep, 'CONFIRMED', { id: `SWEEP:${last.time ?? rows.length}`, low: Number(last.low), high: Number(last.high), type: 'LIQUIDITY_SWEEP' }, ['Liquidity beyond a prior swing was raided', 'Completed candle reclaimed/rejected the swept level']));
  else if (liquidity?.liquiditySwept || sweep) add(make('LIQUIDITY_SWEEP_REVERSAL', sweep, 'WATCHING', null, ['Liquidity raid detected; directional reclaim not confirmed']));
  else add(make('LIQUIDITY_SWEEP_REVERSAL', null, 'NOT_PRESENT', null, ['No qualifying liquidity sweep']));

  const obs = [...(liveOrderBlocks || orderBlocks || [])].filter(z => validBand(z) && !invalid(z));
  const ob = triggeredOB || obs.find(z => last && intersects(last, z) && closeInDirection(last, sideFor(z.type || z.direction)));
  let breaker = null;
  for (const origin of (orderBlocks || []).filter(validBand).slice().reverse()) {
    const originSide = sideFor(origin.type || origin.direction);
    const after = rows.slice(Number(origin.idx ?? -1) + 1, -1);
    if (originSide === 'Bearish' && after.some(c => Number(c.close) > Number(origin.high)) && last && Number(last.low) <= Number(origin.high) && Number(last.close) > Number(origin.high)) {
      breaker = { ...origin, id: `BULLISH_BREAKER:${origin.id || origin.idx}`, type: 'BULLISH_BREAKER', direction: 'Bullish' }; break;
    }
    if (originSide === 'Bullish' && after.some(c => Number(c.close) < Number(origin.low)) && last && Number(last.high) >= Number(origin.low) && Number(last.close) < Number(origin.low)) {
      breaker = { ...origin, id: `BEARISH_BREAKER:${origin.id || origin.idx}`, type: 'BEARISH_BREAKER', direction: 'Bearish' }; break;
    }
  }
  if (breaker) add(make('ORDER_BLOCK_BREAKER_RETEST', breaker.direction, 'CONFIRMED', breaker, ['Prior Engine order block was decisively broken by a completed close', 'Broken block retested and held as a breaker']));
  else if (ob && last && closeInDirection(last, sideFor(ob.type || ob.direction))) add(make('ORDER_BLOCK_BREAKER_RETEST', sideFor(ob.type || ob.direction), 'CONFIRMED', ob, ['Fresh Engine order block retested', 'Completed candle rejected the block']));
  else if (ob) add(make('ORDER_BLOCK_BREAKER_RETEST', sideFor(ob.type || ob.direction), 'WATCHING', ob, ['Order block is being tested; confirmation pending']));
  else add(make('ORDER_BLOCK_BREAKER_RETEST', null, 'NOT_PRESENT', null, ['No qualifying order-block or breaker retest']));

  const trendSide = upper(regime.regime).includes('BULL') ? 'Bullish' : upper(regime.regime).includes('BEAR') ? 'Bearish' : structureSide;
  const alignedHTF = !htfBias || upper(htfBias).includes('NEUTRAL') || sideFor(htfBias) === trendSide;
  const continuationLocation = [...obs, ...fvgs].find(z => trendSide && sideFor(z.type || z.direction) === trendSide && last && intersects(last, z));
  const lastRange = last ? Math.max(Number(last.high) - Number(last.low), Number.EPSILON) : 0;
  const lastBody = last ? Math.abs(Number(last.close) - Number(last.open)) : 0;
  const closePosition = lastRange ? (Number(last.close) - Number(last.low)) / lastRange : 0.5;
  const decisiveContinuationClose = !!(last && closeInDirection(last, trendSide) && lastBody >= Math.max(Number(atr || 0) * 0.3, Number.EPSILON) && (trendSide === 'Bullish' ? closePosition >= 0.65 : closePosition <= 0.35) && (trendSide === 'Bullish' ? Number(last.close) > (Number(continuationLocation?.low) + Number(continuationLocation?.high)) / 2 : Number(last.close) < (Number(continuationLocation?.low) + Number(continuationLocation?.high)) / 2));
  if (trendSide && alignedHTF && continuationLocation && decisiveContinuationClose) add(make('TREND_CONTINUATION', trendSide, 'CONFIRMED', continuationLocation, ['Higher-timeframe trend alignment', 'Pullback into a fresh Engine OB/FVG', 'Strong completed candle closed away from the POI in trend direction']));
  else if (trendSide && alignedHTF && continuationLocation) add(make('TREND_CONTINUATION', trendSide, 'WATCHING', continuationLocation, ['Trend aligned; pullback location is being tested; decisive continuation close pending']));
  else add(make('TREND_CONTINUATION', trendSide, 'NOT_PRESENT', null, [trendSide ? 'No qualifying pullback and continuation trigger' : 'No established directional trend']));

  // Context-adaptive ranking: regime alignment changes opportunity priority, never
  // fabricates a trigger or silently upgrades WATCHING to CONFIRMED.
  const regimeName = upper(regime.regime);
  const regimeSide = regimeName.includes('BULL') ? 'Bullish' : regimeName.includes('BEAR') ? 'Bearish' : null;
  const trendRegime = regimeName.includes('TRENDING');
  const rangingRegime = regimeName.includes('RANGING') || regimeName.includes('COMPRESSION');
  const enriched = candidates.map(candidate => {
    const aligned = !!(candidate.side && regimeSide && candidate.side === regimeSide);
    const opposed = !!(candidate.side && regimeSide && candidate.side !== regimeSide);
    let score = candidate.state === 'CONFIRMED' ? 55 : candidate.state === 'WATCHING' ? 30 : 0;
    const reasons = [];
    if (candidate.state === 'CONFIRMED') { score += 15; reasons.push('Model-specific trigger confirmed'); }
    if (candidate.side && htfBias && !/NEUTRAL/i.test(String(htfBias))) {
      if (sideFor(htfBias) === candidate.side) { score += 10; reasons.push('Aligned with higher-timeframe bias'); }
      else { score -= 12; reasons.push('Conflicts with higher-timeframe bias'); }
    }
    if (aligned) { score += 10; reasons.push('Aligned with primary market regime'); }
    if (opposed) { score -= 15; reasons.push('Counter-regime opportunity; require exceptional location and confirmation'); }
    if (trendRegime && candidate.family === 'TREND_CONTINUATION') { score += 8; reasons.push('Continuation model favoured in directional regime'); }
    if (trendRegime && ['LIQUIDITY_SWEEP_REVERSAL','FAILED_BREAKOUT_REVERSAL'].includes(candidate.family)) { score -= 5; reasons.push('Countertrend reversal requires stronger evidence'); }
    if (rangingRegime && ['BOS_BREAKOUT_RETEST','TREND_CONTINUATION'].includes(candidate.family)) { score -= 8; reasons.push('Breakout/continuation less favoured in range or compression'); }
    if (regime.higherTimeframeConflict) { score -= 8; reasons.push('Higher-timeframe regime conflict'); }
    if (regime.confidence === 'LOW') { score -= 5; reasons.push('Regime confidence is low'); }
    return { ...candidate, contextEvaluation: { score: Math.max(0, Math.min(100, score)), regime: regimeName || 'UNKNOWN', regimeAligned: aligned, higherTimeframeAligned: candidate.side && htfBias ? sideFor(htfBias) === candidate.side : null, reasons, meaning: 'Contextual priority score only; not a probability and not trade authorization.' } };
  }).sort((a,b) => b.contextEvaluation.score - a.contextEvaluation.score);
  const confirmed = enriched.filter(c => c.state === 'CONFIRMED');
  const watching = enriched.filter(c => c.state === 'WATCHING');
  return {
    owner: 'SMC_ENGINE', version: 2, evaluatedOn: last?.time ?? last?.timestamp ?? null,
    candidates: enriched, confirmed, watching,
    bestConfirmed: confirmed[0] || null,
    regimeContext: { regime: regimeName || 'UNKNOWN', confidence: regime.confidence || 'UNKNOWN', higherTimeframeConflict: !!regime.higherTimeframeConflict, rankingOnly: true },
    summary: confirmed.length ? `${confirmed.length} confirmed opportunity family/families; execution gates still apply.` : watching.length ? `${watching.length} opportunity family/families under observation; no confirmed entry trigger.` : 'No qualifying opportunity currently detected.',
    rules: { candleSource: 'COMPLETED_CANDLES_ONLY', candidateIsTradePermission: false, minimumRiskReward: 2, requiresHybridConfirmation: true },
  };
}
