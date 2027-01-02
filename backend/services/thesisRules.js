// Deterministic thesis rules for an open trade. Code decides the verdict; Gemini only explains it.
const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);

export function sideOf(trade = {}) {
  const s = String(trade.side || trade.direction || '').toUpperCase();
  if (s.startsWith('S')) return 'SELL';
  if (s.startsWith('B') || s.startsWith('L')) return 'BUY';
  return null;
}

// Zone bounds saved when the trade was recorded (or the live zone on older records).
export function zoneOf(trade = {}) {
  const z = trade.thesis?.zone || trade.activeZone;
  const low = num(z?.low), high = num(z?.high);
  return low != null && high != null && high > low ? { low, high } : null;
}

// Snapshot of the setup at entry, saved with the trade so later reviews judge the original thesis.
export function buildThesis(trade = {}) {
  const z = trade.activeZone;
  const low = num(z?.low), high = num(z?.high);
  return {
    zone: low != null && high != null && high > low ? { low, high } : null,
    tf: trade.tf || trade.entryTf || null,
    openedAt: trade.createdAt || trade.timestamp || null,
    reactionTime: trade.reactionEvent?.time ?? trade.triggerEvidence?.candleTime ?? null,
  };
}

// Average true range over the last n closed candles.
export function atr(candles = [], n = 14) {
  const c = candles.slice(-(n + 1));
  if (c.length < 2) return null;
  let sum = 0, k = 0;
  for (let i = 1; i < c.length; i++) {
    const h = +c[i].high, l = +c[i].low, pc = +c[i - 1].close;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    if (Number.isFinite(tr)) { sum += tr; k++; }
  }
  return k ? sum / k : null;
}

// FAILED: a closed candle beyond the stop or outside the original zone, the 4H trend against a with-trend trade,
// or a counter-trend trade losing its 4H CHoCH level.
// WEAKENED: a closed candle on the wrong side of the zone midpoint, or three closes in a row against the trade.
// STILL_VALID: neither. UNKNOWN: not enough closed candles or unknown side.
export function evaluateThesis({ trade = {}, candles = [], htfBias = null } = {}) {
  const side = sideOf(trade);
  const sl = num(trade.sl);
  const closed = (candles || []).filter(c => c && c.complete !== false);
  const zone = zoneOf(trade);
  const a = atr(closed, 14);
  if (!side || sl == null || closed.length < 3) {
    return { rule: 'UNKNOWN', reasons: ['not enough closed candles to judge'], nearStop: false, atr: a, zone };
  }
  const buy = side === 'BUY';
  const close = +closed[closed.length - 1].close;
  const c1 = +closed[closed.length - 1].close, c2 = +closed[closed.length - 2].close, c3 = +closed[closed.length - 3].close;
  const beyondStop = buy ? close < sl : close > sl;
  const mid = zone ? (zone.low + zone.high) / 2 : null;
  const outsideZone = zone ? (buy ? close < zone.low : close > zone.high) : false;
  const htfAgainst = !trade.counterTrend && ((buy && htfBias === 'BEARISH') || (!buy && htfBias === 'BULLISH'));
  const chochLevel = num(trade.chochLevel);
  const chochLost = !!trade.counterTrend && chochLevel != null && (buy ? close < chochLevel : close > chochLevel);
  const wrongSideOfMid = mid != null && (buy ? close < mid : close > mid);
  const momentum = buy ? (c3 < c2 && c2 < c1) : (c3 > c2 && c2 > c1);
  const nearStop = a != null && Math.abs(close - sl) <= 0.5 * a;

  const failed = [];
  if (beyondStop) failed.push(`last closed candle closed beyond the stop (${close})`);
  if (outsideZone) failed.push(`last closed candle closed outside the original zone (${zone.low}–${zone.high})`);
  if (htfAgainst) failed.push('the 4H trend is against the trade');
  if (chochLost) failed.push(`last closed candle lost the 4H CHoCH level (${chochLevel})`);
  if (failed.length) return { rule: 'FAILED', reasons: failed, nearStop, atr: a, zone };

  const weak = [];
  if (wrongSideOfMid) weak.push(`last closed candle is on the wrong side of the zone midpoint (${mid.toFixed(5)})`);
  if (momentum) weak.push('three closes in a row against the trade');
  if (weak.length) return { rule: 'WEAKENED', reasons: weak, nearStop, atr: a, zone };

  return { rule: 'STILL_VALID', reasons: ['price is holding the zone and no close has broken the stop'], nearStop, atr: a, zone };
}
