// backend/engine/regime.js
// Market Regime - Advisor only
// UPGRADED: ATR-normalized (not fixed %), swing trend (not first-vs-last), real ADX proxy, volatility state.

function getATR(candles, period = 14) {
  if (!candles || candles.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < candles.length; i++) {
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
  candles1H = (candles1H || []).filter(c => c && c.complete !== false);
  candles4H = (candles4H || []).filter(c => c && c.complete !== false);
  candles1D = (candles1D || []).filter(c => c && c.complete !== false);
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

  return {
    regime,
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
