// backend/engine/regime.js
// Market Regime - Advisor only
// UPGRADED: ATR-normalized (not fixed %), swing trend (not first-vs-last), real ADX proxy, volatility state.

function getATR(candles, period = 14) {
  if (!candles || candles.length < 2) return 0;
  let sum = 0;
  for (let i = Math.max(1, candles.length - period); i < candles.length; i++) {
    const h = candles[i].high ?? candles[i].h ?? 0;
    const l = candles[i].low ?? candles[i].l ?? 0;
    const pc = candles[i - 1].close ?? candles[i - 1].c ?? 0;
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / Math.max(1, candles.length - 1);
}

// ADX proxy: |+DM - -DM| / (+DM + -DM) smoothed. 0-100, same scale as real ADX.
function adxProxy(candles, period = 14) {
  if (!candles || candles.length < period + 2) return 0;
  let plusDM = 0, minusDM = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const up = (candles[i].high - candles[i - 1].high);
    const down = (candles[i - 1].low - candles[i].low);
    if (up > down && up > 0) plusDM += up;
    if (down > up && down > 0) minusDM += down;
  }
  const total = plusDM + minusDM;
  if (total === 0) return 0;
  return Math.abs(plusDM - minusDM) / total * 100;
}

// Swing trend: HH/HL = up, LL/LH = down, else range. Same logic as structure.js.
function swingTrend(candles) {
  if (!candles || candles.length < 20) return 'RANGE';
  const highs = [], lows = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const h = candles[i].high, l = candles[i].low;
    if (h > candles[i - 1].high && h > candles[i - 2].high && h > candles[i + 1].high && h > candles[i + 2].high) highs.push(h);
    if (l < candles[i - 1].low && l < candles[i - 2].low && l < candles[i + 1].low && l < candles[i + 2].low) lows.push(l);
  }
  if (highs.length < 2 || lows.length < 2) return 'RANGE';
  const hh = highs[highs.length - 1] > highs[highs.length - 2];
  const hl = lows[lows.length - 1] > lows[lows.length - 2];
  const ll = lows[lows.length - 1] < lows[lows.length - 2];
  const lh = highs[highs.length - 1] < highs[highs.length - 2];
  if (hh && hl) return 'UPTREND';
  if (ll && lh) return 'DOWNTREND';
  return 'RANGE';
}

export function runRegimeEngine({ candles1H = [], candles4H = [], candles1D = [] } = {}) {
  const candles = candles4H.length >= 30 ? candles4H : candles1H;
  if (!candles || candles.length < 30) return { regime: 'UNKNOWN', geminiHint: 'Regime unknown' };

  const closes = candles.map(c => c.close);
  const first = closes[0], last = closes[closes.length - 1];
  const atr = getATR(candles, 14);
  const adx = adxProxy(candles, 14);
  const trend = swingTrend(candles);

  // FIXED: was movePct > 0.04. Now move in ATRs — 4 ATRs of net move = real trend on any pair.
  const netMoveATR = atr > 0 ? Math.abs(last - first) / atr : 0;
  const movePct = first !== 0 ? Math.abs(last - first) / first : 0;

  // Volatility: recent ATR vs older ATR. Expanding = breakout likely, contracting = chop likely.
  const recentATR = getATR(candles.slice(-14), 14);
  const olderATR = getATR(candles.slice(-30, -14), 14);
  const volRatio = olderATR > 0 ? recentATR / olderATR : 1;
  const volatility = volRatio > 1.2 ? 'EXPANDING' : volRatio < 0.8 ? 'CONTRACTING' : 'NORMAL';

  const bias = last > first ? 'BULLISH' : 'BEARISH';
  // Recent bias for a RANGE trend: the last close vs the close about 20 bars back (roughly 3 days on 4H).
  // A RANGE used to fall back to the whole-window endpoints, so a 20-day decline could read bearish during a rally.
  const recentRef = closes.length >= 21 ? closes[closes.length - 21] : first;
  const recentBias = last > recentRef ? 'BULLISH' : 'BEARISH';

  // FIXED: was first-vs-last only. Now ADX + swing trend + net ATR move must agree.
  let regime = 'RANGING';
  if (trend === 'UPTREND' && adx >= 20 && netMoveATR >= 2) regime = 'TRENDING_BULLISH';
  else if (trend === 'DOWNTREND' && adx >= 20 && netMoveATR >= 2) regime = 'TRENDING_BEARISH';
  else if (trend === 'RANGE' && adx < 20 && netMoveATR < 1) regime = 'CONSOLIDATING';
  else if (volatility === 'EXPANDING' && adx >= 15) regime = 'EXPANSION_' + bias;
  else if (trend === 'RANGE') regime = 'RANGING';

  // Reversal: FIXED — was last 5 vs prior 20 closes. Now needs swing break AGAINST trend + ADX falling.
  // A pullback in a trend is not a reversal.
  const recent = closes.slice(-5), prior = closes.slice(-25, -5);
  const recentDir = recent[recent.length - 1] > recent[0] ? 'BULLISH' : 'BEARISH';
  const priorDir = prior[prior.length - 1] > prior[0] ? 'BULLISH' : 'BEARISH';
  const trendDir = trend === 'UPTREND' ? 'BULLISH' : trend === 'DOWNTREND' ? 'BEARISH' : null;
  if (trendDir && recentDir !== trendDir && recentDir !== priorDir && movePct > 0.015 && adx < 25) {
    regime = 'REVERSAL_' + recentDir;
  }

  const directional = trend === 'UPTREND' ? 'BULLISH' : trend === 'DOWNTREND' ? 'BEARISH' : null;
  const lowerCloses = (candles1H || []).map(c => Number(c.close ?? c.c)).filter(Number.isFinite);
  const lowerAtr = getATR(candles1H || [], 14);
  const lowerMove = lowerCloses.length >= 8 ? lowerCloses.at(-1) - lowerCloses.at(-8) : 0;
  const lowerTimeframeRetracement = directional === 'BEARISH'
    ? lowerMove > lowerAtr * 0.35
    : directional === 'BULLISH' ? lowerMove < -lowerAtr * 0.35 : false;
  const recentMove = closes.length >= 8 ? closes.at(-1) - closes.at(-8) : 0;
  const pullback = directional === 'BEARISH' ? recentMove > atr * 0.35 : directional === 'BULLISH' ? recentMove < -atr * 0.35 : false;
  const recentWindow = candles.slice(-30);
  const rangeHigh = Math.max(...recentWindow.map(c => Number(c.high ?? c.h ?? 0)));
  const rangeLow = Math.min(...recentWindow.map(c => Number(c.low ?? c.l ?? 0)));
  const rangePosition = rangeHigh > rangeLow ? (last - rangeLow) / (rangeHigh - rangeLow) : 0.5;
  const phase = regime.startsWith('TRENDING_')
    ? ((pullback || lowerTimeframeRetracement) ? 'TREND_PULLBACK' : 'TREND_CONTINUATION')
    : regime.startsWith('REVERSAL_') ? 'POTENTIAL_REVERSAL'
      : regime.startsWith('EXPANSION_') ? 'VOLATILITY_EXPANSION'
        : regime === 'CONSOLIDATING' || regime === 'RANGING'
          ? (rangePosition <= 0.35 ? 'ACCUMULATION_CANDIDATE' : rangePosition >= 0.65 ? 'DISTRIBUTION_CANDIDATE' : 'CONSOLIDATION')
          : 'UNCLEAR';
  const trendStrength = adx >= 30 ? 'STRONG' : adx >= 20 ? 'MODERATE' : 'WEAK';
  const regimeClass = directional
    ? `${trendStrength}_${directional}`
    : regime.startsWith('REVERSAL_') ? regime : phase;

  return {
    regime,
    regimeClass,
    phase,
    rangePosition: +rangePosition.toFixed(2),
    directionalBias: directional || (trend === 'RANGE' ? recentBias : bias),
    trendStrength,
    pullback: !!pullback,
    lowerTimeframeRetracement: !!lowerTimeframeRetracement,
    lowerTimeframeMoveATR: lowerAtr > 0 ? +(Math.abs(lowerMove) / lowerAtr).toFixed(2) : 0,
    bias,
    trend,
    adx: +adx.toFixed(1),
    atr: +atr.toFixed(5),
    volatility,
    volRatio: +volRatio.toFixed(2),
    netMoveATR: +netMoveATR.toFixed(2),
    movePct: +movePct.toFixed(4),
    summary: `Regime: ${regime} Bias: ${bias} ADX: ${adx.toFixed(0)} Vol: ${volatility}`,
    geminiHint: `Regime=${regime} ADX=${adx.toFixed(0)} Vol=${volatility}. ${regime.includes('RANGING') || regime.includes('CONSOLIDATING') ? 'Do NOT take breakout, require extra confirmation.' : ''} ${regime.includes('TRENDING') ? 'Trend continuation favoured.' : ''} ${volatility === 'CONTRACTING' ? 'Volatility contracting — breakout coming, wait for confirmation.' : ''} ${volatility === 'EXPANDING' ? 'Volatility expanding — breakouts more reliable.' : ''}`,
  };
}
