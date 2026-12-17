import { calculateATR } from './candles.js';

const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function regressionSlope(values) {
  const n = values.length;
  if (n < 2) return null;
  const xMean = (n - 1) / 2, yMean = mean(values);
  let numerator = 0, denominator = 0;
  for (let i = 0; i < n; i += 1) {
    numerator += (i - xMean) * (values[i] - yMean);
    denominator += (i - xMean) ** 2;
  }
  return denominator ? numerator / denominator : 0;
}

function efficiencyRatio(candles) {
  if (candles.length < 2) return null;
  const net = Math.abs(candles.at(-1).close - candles[0].close);
  let path = 0;
  for (let i = 1; i < candles.length; i += 1) path += Math.abs(candles[i].close - candles[i - 1].close);
  return path ? net / path : 0;
}

/** Deterministic regime context. Labels are classifications, NOT win probabilities. */
export function classifyMarketRegime(candles, options = {}) {
  const lookback = options.lookback ?? 40;
  const atrPeriod = options.atrPeriod ?? 14;
  const minCandles = Math.max(lookback, atrPeriod + 2);
  if (!Array.isArray(candles) || candles.length < minCandles) {
    return { status: 'INSUFFICIENT_DATA', regime: 'UNKNOWN', directionalBias: 'NONE', volatility: 'UNKNOWN', transition: null,
      metrics: { candleCount: candles?.length ?? 0, requiredCandles: minCandles }, reasons: ['INSUFFICIENT_COMPLETED_CANDLES'] };
  }
  const window = candles.slice(-lookback);
  const closes = window.map(c => c.close);
  const atr = calculateATR(candles, atrPeriod);
  if (!Number.isFinite(atr) || atr <= 0) return { status: 'INVALID_DATA', regime: 'UNKNOWN', directionalBias: 'NONE', volatility: 'UNKNOWN', transition: null, metrics: {}, reasons: ['ATR_UNAVAILABLE_OR_ZERO'] };

  const slope = regressionSlope(closes);
  const normalizedSlope = slope / atr;
  const er = efficiencyRatio(window);
  const ranges = [];
  for (let i = Math.max(1, candles.length - 5); i < candles.length; i += 1) {
    const c = candles[i], p = candles[i - 1].close;
    ranges.push(Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p)));
  }
  const recentAtr = mean(ranges);
  const atrSamples = [];
  const sampleStart = Math.max(atrPeriod + 1, candles.length - 5 * atrPeriod);
  for (let end = sampleStart; end <= candles.length; end += 1) {
    const value = calculateATR(candles.slice(0, end), atrPeriod);
    if (Number.isFinite(value) && value > 0) atrSamples.push(value);
  }
  const baselineAtr = median(atrSamples);
  const volRatio = baselineAtr ? recentAtr / baselineAtr : null;
  let volatility = 'NORMAL';
  if (volRatio !== null && volRatio >= (options.expansionThreshold ?? 1.5)) volatility = 'EXPANSION';
  else if (volRatio !== null && volRatio <= (options.compressionThreshold ?? 0.65)) volatility = 'COMPRESSION';

  const trendThreshold = options.trendSlopeThreshold ?? 0.12;
  const directional = Math.abs(normalizedSlope) >= trendThreshold && er >= (options.trendEfficiencyThreshold ?? 0.28);
  let regime = 'SIDEWAYS';
  let directionalBias = 'NEUTRAL';
  if (directional && normalizedSlope > 0) { regime = 'BULLISH_TREND'; directionalBias = 'BULLISH'; }
  else if (directional && normalizedSlope < 0) { regime = 'BEARISH_TREND'; directionalBias = 'BEARISH'; }
  else {
    const firstHalf = closes.slice(0, Math.floor(closes.length / 2));
    const secondHalf = closes.slice(Math.floor(closes.length / 2));
    const firstMean = mean(firstHalf), secondMean = mean(secondHalf);
    const drift = (secondMean - firstMean) / atr;
    if (drift > 0.15) { regime = 'BULLISH_CONSOLIDATION'; directionalBias = 'BULLISH_LEAN'; }
    else if (drift < -0.15) { regime = 'BEARISH_CONSOLIDATION'; directionalBias = 'BEARISH_LEAN'; }
  }
  const confidence = clamp(Math.round((directional ? 55 + er * 35 : 45 + (1 - er) * 20)), 0, 90);
  const reasons = [
    directional ? 'DIRECTIONAL_SLOPE_AND_EFFICIENCY_AGREE' : 'NO_STRONG_DIRECTIONAL_TREND',
    `VOLATILITY_${volatility}`,
    'CLASSIFICATION_IS_RULE_BASED_NOT_A_STATISTICAL_WIN_PROBABILITY',
  ];
  return {
    status: 'OK', regime, directionalBias, volatility,
    transition: null,
    confidence, // heuristic classification confidence; explicitly not trade probability
    metrics: {
      lookback, atr, normalizedSlope: Number(normalizedSlope.toFixed(4)),
      efficiencyRatio: Number(er.toFixed(4)), recentAtr,
      baselineAtr, volatilityRatio: volRatio === null ? null : Number(volRatio.toFixed(4)),
    }, reasons,
  };
}

/** Compare two independently classified windows to detect a regime change. */
export function detectRegimeTransition(previous, current) {
  if (!previous || previous.status !== 'OK' || !current || current.status !== 'OK') return null;
  if (previous.regime === current.regime && previous.volatility === current.volatility) return { changed: false, from: previous.regime, to: current.regime };
  return { changed: true, from: previous.regime, to: current.regime, volatilityFrom: previous.volatility, volatilityTo: current.volatility };
}
