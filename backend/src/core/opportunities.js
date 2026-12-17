import { findSwings, detectFairValueGaps, detectLiquiditySweeps, detectStructureBreak, classifyStructure, calculateDisplacement, detectOrderBlock } from './structure.js';
import { calculateATR } from './candles.js';

const DIR = { BULLISH: 'BULLISH', BEARISH: 'BEARISH' };
const ok = (x) => Number.isFinite(x);
const latest = (xs, predicate) => [...xs].reverse().find(predicate) ?? null;

function candidate(strategy, direction, candle, details, requirements = []) {
  return { id: `${strategy}:${direction}:${candle.time}`, strategy, direction, status: 'CANDIDATE_NOT_AUTHORIZED', detectedAt: candle.time, referencePrice: candle.close, evidence: details, unmetOrUnverifiedRequirements: requirements, probability: null, tradeLevels: null, note: 'Opportunity discovery only. No entry, stop, target, or win probability is authorized by this detector.' };
}

/** Detects setup-family candidates from completed candles only. This module never issues trade signals. */
export function discoverOpportunities(candles, { regime = null, minCandles = 30, swingWindow = { left: 2, right: 2 }, atrPeriod = 14, retestAtrTolerance = 0.2, breakoutLookback = 20 } = {}) {
  if (!Array.isArray(candles) || candles.length < minCandles) return { status: 'INSUFFICIENT_DATA', candidates: [], rejected: [], diagnostics: { candleCount: candles?.length ?? 0, requiredCandles: minCandles }, reasons: ['INSUFFICIENT_COMPLETED_CANDLES'] };
  if (candles.some((c, i) => !c || !['time','open','high','low','close'].every(k => ok(c[k])) || c.high < Math.max(c.open,c.close) || c.low > Math.min(c.open,c.close) || c.low > c.high || (i && c.time <= candles[i-1].time))) return { status: 'INVALID_DATA', candidates: [], rejected: [], diagnostics: {}, reasons: ['INVALID_OR_UNORDERED_CANDLES'] };

  const last = candles.at(-1), atr = calculateATR(candles, atrPeriod);
  if (!atr || !ok(atr)) return { status: 'INSUFFICIENT_DATA', candidates: [], rejected: [], diagnostics: { candleCount: candles.length }, reasons: ['ATR_UNAVAILABLE'] };
  const swings = findSwings(candles, swingWindow);
  const gaps = detectFairValueGaps(candles);
  const sweeps = detectLiquiditySweeps(candles, swings);
  const breakEvent = detectStructureBreak(candles, swings);
  const structure = classifyStructure(swings, breakEvent);
  const displacement = calculateDisplacement(candles, atr);
  const ob = detectOrderBlock(candles, displacement);
  const candidates = [];
  const rejected = [];
  const add = (c) => { if (c) candidates.push(c); };
  const recent = (time, bars = 5) => candles.findIndex(x => x.time === time) >= candles.length - bars;

  // 1. Liquidity sweep reversal: wick through confirmed swing and close back inside.
  const sweep = sweeps.at(-1);
  if (sweep && recent(sweep.candleTime, 1)) add(candidate('LIQUIDITY_SWEEP_REVERSAL', sweep.direction, last, { sweepType: sweep.type, sweptLevel: sweep.level, wickBeyond: sweep.wickBeyond, closeBackInside: true }, ['Follow-through or lower-timeframe trigger not evaluated', 'Opposing liquidity and reward space not evaluated']));

  // 2. BOS retest: prior completed close-based break, followed by a retest of broken level.
  const breakAt = latest(candles.slice(0, -1).map((c, i) => ({ c, i })), ({ c, i }) => {
    const sub = candles.slice(0, i + 1); if (sub.length < minCandles) return false;
    const sw = findSwings(sub, swingWindow); return detectStructureBreak(sub, sw).event === 'BOS';
  });
  if (breakAt) {
    const sub = candles.slice(0, breakAt.i + 1), sw = findSwings(sub, swingWindow), be = detectStructureBreak(sub, sw);
    const level = be.level, touched = last.low <= level + atr * retestAtrTolerance && last.high >= level - atr * retestAtrTolerance;
    const held = be.direction === 'BULLISH' ? last.close > level : last.close < level;
    if (touched && held) add(candidate('BOS_RETEST', be.direction, last, { brokenLevel: level, breakTime: be.candleTime, retestToleranceAtr: retestAtrTolerance, retestHeld: true }, ['Retest rejection confirmation on execution timeframe not evaluated', 'Breakout quality and nearby opposing structure not evaluated']));
  }

  // 3. CHoCH/MSS reversal candidate: latest break runs counter to pre-break swing sequence.
  if (breakEvent.event === 'BOS' && structure.event === 'CHoCH_CANDIDATE') add(candidate('CHOCH_MSS_REVERSAL', breakEvent.direction, last, { breakLevel: breakEvent.level, priorStructuralBias: structure.bias, closeBasedBreak: true }, ['Higher-timeframe reversal context not evaluated', 'Retest/acceptance confirmation not evaluated']));

  // 4. FVG retracement: price trades into a recent unexpired gap and closes directionally within/through its boundary.
  const gap = latest(gaps, g => candles.length - 1 - g.candleIndex <= 30 && (g.direction === 'BULLISH' ? last.low <= g.upper && last.low >= g.lower - atr * 0.1 : last.high >= g.lower && last.high <= g.upper + atr * 0.1));
  if (gap) add(candidate('FVG_RETRACEMENT', gap.direction, last, { zone: { lower: gap.lower, upper: gap.upper, midpoint: gap.midpoint }, gapFormedAt: gap.formedAt, ageBars: candles.length - 1 - gap.candleIndex }, ['Mitigation depth and reaction confirmation not fully evaluated', 'Regime compatibility requires strategy validation']));

  // 5. Order-block retest: detected opposing candle zone is revisited after displacement.
  if (ob && candles.length - 1 - (ob.sourceIndex ?? 0) <= 20) {
    const touched = last.low <= ob.upper && last.high >= ob.lower;
    if (touched) add(candidate('ORDER_BLOCK_RETEST', ob.direction, last, { zone: { lower: ob.lower, upper: ob.upper }, sourceTime: ob.formedAt, displacementTime: ob.confirmationTime }, ['Zone freshness and prior mitigation history not fully tracked', 'Reaction trigger not evaluated']));
  }

  // 6. Breaker block: failed swing level reclaimed/lost on a completed close, then retested.
  const prev = candles.at(-2);
  const priorHigh = swings.highs.filter(s => s.index < candles.length - 2).at(-1);
  const priorLow = swings.lows.filter(s => s.index < candles.length - 2).at(-1);
  if (priorLow && prev.close < priorLow.price && last.low <= priorLow.price + atr * retestAtrTolerance && last.close > priorLow.price) add(candidate('BREAKER_BLOCK_RETEST', 'BULLISH', last, { failedSupportLevel: priorLow.price, reclaimClose: last.close }, ['Prior breakdown context and full breaker zone not independently confirmed']));
  if (priorHigh && prev.close > priorHigh.price && last.high >= priorHigh.price - atr * retestAtrTolerance && last.close < priorHigh.price) add(candidate('BREAKER_BLOCK_RETEST', 'BEARISH', last, { failedResistanceLevel: priorHigh.price, rejectionClose: last.close }, ['Prior breakout context and full breaker zone not independently confirmed']));

  // 7. Trend continuation: regime trend + pullback toward recent structure + directional close.
  const bias = regime?.directionalBias;
  if (['BULLISH','BEARISH'].includes(bias) && regime?.status === 'OK') {
    const directional = bias === 'BULLISH' ? last.close > last.open : last.close < last.open;
    const pullback = bias === 'BULLISH' ? last.low <= Math.min(...candles.slice(-6,-1).map(c=>c.close)) + atr * 0.25 : last.high >= Math.max(...candles.slice(-6,-1).map(c=>c.close)) - atr * 0.25;
    if (directional && pullback) add(candidate('TREND_CONTINUATION', bias, last, { regime: regime.regime, volatility: regime.volatility, directionalClose: true, pullbackDetected: true }, ['Higher-timeframe alignment and execution trigger not evaluated', 'Trend persistence is not a win probability']));
  }

  // 8. Range breakout: close beyond prior N-bar boundary with ATR-scaled expansion.
  const rangeBars = candles.slice(-(breakoutLookback + 1), -1);
  if (rangeBars.length === breakoutLookback) {
    const rangeHigh = Math.max(...rangeBars.map(c=>c.high)), rangeLow = Math.min(...rangeBars.map(c=>c.low));
    const bodyAtr = Math.abs(last.close-last.open)/atr;
    if (last.close > rangeHigh && bodyAtr >= 0.5) add(candidate('RANGE_BREAKOUT', 'BULLISH', last, { rangeHigh, rangeLow, bodyAtr, breakoutClose: last.close }, ['Retest/acceptance and false-breakout risk not evaluated', 'Volume confirmation unavailable unless supplied']));
    if (last.close < rangeLow && bodyAtr >= 0.5) add(candidate('RANGE_BREAKOUT', 'BEARISH', last, { rangeHigh, rangeLow, bodyAtr, breakoutClose: last.close }, ['Retest/acceptance and false-breakout risk not evaluated', 'Volume confirmation unavailable unless supplied']));
  }

  const unique = [...new Map(candidates.map(c => [c.id,c])).values()];
  return { status: 'ANALYZED', methodologyVersion: 'pti-opportunity-0.5.0', symbol: null, timeframe: null, evaluatedAt: last.time, candleCount: candles.length, candidates: unique, rejected, diagnostics: { atr, swingHighCount: swings.highs.length, swingLowCount: swings.lows.length, fvgCount: gaps.length, sweepCount: sweeps.length, breakEvent: breakEvent.event, regime: regime?.regime ?? 'NOT_SUPPLIED', strategyFamiliesEvaluated: ['LIQUIDITY_SWEEP_REVERSAL','BOS_RETEST','CHOCH_MSS_REVERSAL','FVG_RETRACEMENT','ORDER_BLOCK_RETEST','BREAKER_BLOCK_RETEST','TREND_CONTINUATION','RANGE_BREAKOUT'] }, limitations: ['Candidates are hypotheses, not trade signals.', 'No entry, stop-loss, take-profit, or win probability is generated.', 'Strategy rules are initial deterministic heuristics and require historical/out-of-sample validation.', 'Multi-timeframe alignment, spread, execution costs and news risk are not evaluated here.', 'Absence of a candidate does not imply absence of a market opportunity.'] };
}
