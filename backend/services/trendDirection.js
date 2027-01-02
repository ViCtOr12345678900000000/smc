// Direction rules: the 4H trend decides which side a setup may take. Pure functions, no I/O.
//  - 4H BULLISH: longs only. 4H BEARISH: shorts only.
//  - 4H NEUTRAL: the best high-probability setup on either side (Gemini selected).
//  - Unknown 4H reading: no setups.
//  - Every setup with an entry must sit inside a saved zone (retracement).
//  - Counter-trend (against the 4H trend) is off unless enabled in settings. When enabled it needs a 4H CHoCH,
//    a retracement into a fresh zone touched at most once and near a daily/weekly level, a closed 30m/1H
//    displacement candle beyond the 4H lower high (or higher low), score 18+ and RR 2R+.

export const COUNTER_MIN_SCORE = 18;
export const COUNTER_MIN_RR = 2;
export const COUNTER_TOUCH_MAX = 1;
export const COUNTER_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const PIVOT_N = 2;
const CHOCH_LOOKBACK = 30;
const NEAR_LEVEL_ATR = 0.5;
const DISPLACEMENT_BODY_RATIO = 0.6;

const num = v => Number(v);
const complete = c => (Array.isArray(c) ? c : []).filter(x => x && x.complete !== false
  && [x.open, x.high, x.low, x.close].every(v => Number.isFinite(num(v))));

// Fractal pivots: a high (low) higher (lower) than PIVOT_N candles on each side.
export function pivots(candles, n = PIVOT_N) {
  const c = complete(candles);
  const highs = [];
  const lows = [];
  for (let i = n; i < c.length - n; i += 1) {
    const h = num(c[i].high);
    const l = num(c[i].low);
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= n; k += 1) {
      if (num(c[i - k].high) >= h || num(c[i + k].high) >= h) isHigh = false;
      if (num(c[i - k].low) <= l || num(c[i + k].low) <= l) isLow = false;
    }
    if (isHigh) highs.push({ i, price: h });
    if (isLow) lows.push({ i, price: l });
  }
  return { highs, lows, candles: c };
}

// 4H change of character. BUY (counter to a bearish trend): lower highs and lower lows, then a close above the
// last lower high within the lookback. SELL (counter to a bullish trend): mirror image.
export function detectFourHChoch(candles, side, lookback = CHOCH_LOOKBACK) {
  const none = reason => ({ confirmed: false, level: null, breakIndex: null, reason });
  const { highs, lows, candles: c } = pivots(candles);
  if (c.length < 10 || highs.length < 2 || lows.length < 2) return none('not enough 4H structure for a CHoCH');
  const [h1, h2] = highs.slice(-2);
  const [l1, l2] = lows.slice(-2);
  const from = Math.max(0, c.length - 1 - lookback);
  if (side === 'BUY') {
    if (!(h2.price < h1.price && l2.price < l1.price)) return none('no bearish 4H structure (lower highs and lower lows)');
    const level = h2.price;
    const brk = c.findIndex((x, idx) => idx > h2.i && num(x.close) > level);
    if (brk < 0 || brk < from) return none('no 4H CHoCH up through the last lower high in the lookback');
    return { confirmed: true, level, breakIndex: brk, reason: `4H CHoCH up through lower high ${level}` };
  }
  if (side === 'SELL') {
    if (!(h2.price > h1.price && l2.price > l1.price)) return none('no bullish 4H structure (higher highs and higher lows)');
    const level = l2.price;
    const brk = c.findIndex((x, idx) => idx > l2.i && num(x.close) < level);
    if (brk < 0 || brk < from) return none('no 4H CHoCH down through the last higher low in the lookback');
    return { confirmed: true, level, breakIndex: brk, reason: `4H CHoCH down through higher low ${level}` };
  }
  return none('unknown side');
}

// Daily and weekly reference prices used for the "near a daily or weekly level" test.
export function referenceLevels(dailyCandles, weeklyCandles = []) {
  const take = cs => { const p = pivots(cs); return [...p.highs, ...p.lows].map(x => x.price); };
  return [...take(dailyCandles), ...take(weeklyCandles)];
}

export function averageTrueRange(candles, n = 14) {
  const c = complete(candles);
  if (c.length < n + 1) return null;
  let sum = 0;
  for (let i = c.length - n; i < c.length; i += 1) {
    const h = num(c[i].high);
    const l = num(c[i].low);
    const pc = num(c[i - 1].close);
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / n;
}

// Pullback sequence on the confirmation timeframe: price leaves the zone in the trend direction, comes back
// into it, and the last closed candle closes beyond the zone in the trade direction. Applies to every setup with an entry.
export function retraceSequence(candles, zone, side, lookback = 60) {
  if (!zone) return { ok: false, reason: 'no zone for the pullback check' };
  const c = complete(candles);
  const n = c.length;
  const lo = Math.min(num(zone.low), num(zone.high));
  const hi = Math.max(num(zone.low), num(zone.high));
  const start = Math.max(0, n - lookback);
  if (n < 3) return { ok: false, reason: 'not enough closed confirmation candles for the pullback check' };
  const inside = x => num(x.high) >= lo && num(x.low) <= hi;
  let touch = -1;
  for (let i = n - 2; i >= start; i -= 1) { if (inside(c[i])) { touch = i; break; } }
  if (touch < 0) return { ok: false, reason: 'price has not pulled back into the zone' };
  const departed = c.slice(start, touch).some(x => (side === 'BUY' ? num(x.close) > hi : num(x.close) < lo));
  if (!departed) return { ok: false, reason: 'no move away from the zone before the pullback' };
  const conf = c[n - 1];
  const confirmed = side === 'BUY'
    ? num(conf.close) > num(conf.open) && num(conf.close) > hi
    : side === 'SELL' && num(conf.close) < num(conf.open) && num(conf.close) < lo;
  if (!confirmed) return { ok: false, reason: 'no closed confirmation candle beyond the zone after the pullback' };
  return { ok: true, reason: 'pullback into the zone with a closed confirmation candle' };
}

export function zoneContaining(entry, zones) {
  const e = num(entry);
  if (!Number.isFinite(e)) return null;
  return (Array.isArray(zones) ? zones : []).find(z => {
    const lo = Math.min(num(z?.low), num(z?.high));
    const hi = Math.max(num(z?.low), num(z?.high));
    return Number.isFinite(lo) && Number.isFinite(hi) && e >= lo && e <= hi;
  }) || null;
}

export function nearReferenceLevel(zone, levels, atr) {
  const tol = Number.isFinite(atr) ? atr * NEAR_LEVEL_ATR : 0;
  const lo = Math.min(num(zone.low), num(zone.high)) - tol;
  const hi = Math.max(num(zone.low), num(zone.high)) + tol;
  return (levels || []).some(p => num(p) >= lo && num(p) <= hi);
}

// Closed 30m/1H candle showing displacement beyond the 4H level. A wick-only rejection does not count.
export function counterTrendConfirmation(candles, side, level) {
  const c = complete(candles);
  const last = c[c.length - 1];
  if (!last || !Number.isFinite(num(level))) return { ok: false, reason: 'no closed confirmation candle or 4H level' };
  const o = num(last.open);
  const h = num(last.high);
  const l = num(last.low);
  const cl = num(last.close);
  const range = h - l;
  const displacement = range > 0 && Math.abs(cl - o) >= DISPLACEMENT_BODY_RATIO * range;
  if (side === 'BUY') {
    return cl > level && cl > o && displacement
      ? { ok: true, reason: 'closed bullish displacement beyond the 4H lower high' }
      : { ok: false, reason: 'no closed bullish displacement beyond the 4H lower high' };
  }
  if (side === 'SELL') {
    return cl < level && cl < o && displacement
      ? { ok: true, reason: 'closed bearish displacement beyond the 4H higher low' }
      : { ok: false, reason: 'no closed bearish displacement beyond the 4H higher low' };
  }
  return { ok: false, reason: 'unknown side' };
}

export function counterTrendGate({ score20, calculatedRR, zone, touches, referenceLevels: levels, atr, choch, confirmation, retrace = null }) {
  const failures = [];
  if (retrace && !retrace.ok) failures.push(retrace.reason);
  if (!(num(score20) >= COUNTER_MIN_SCORE)) failures.push(`score ${score20 ?? 'n/a'} below ${COUNTER_MIN_SCORE}`);
  if (!(num(calculatedRR) >= COUNTER_MIN_RR)) failures.push(`RR ${calculatedRR ?? 'n/a'} below ${COUNTER_MIN_RR}R`);
  if (!choch?.confirmed) failures.push(choch?.reason || 'no 4H CHoCH');
  if (!zone) {
    failures.push('entry is not inside a saved zone (no retracement)');
  } else {
    if (!(num(touches) <= COUNTER_TOUCH_MAX)) failures.push(`zone touched ${touches} times (max ${COUNTER_TOUCH_MAX})`);
    if (!nearReferenceLevel(zone, levels, atr)) failures.push('zone is not near a daily or weekly level');
  }
  if (!confirmation?.ok) failures.push(confirmation?.reason || 'no confirmation');
  return { ok: failures.length === 0, failures };
}

// One counter-trend setup per symbol, and a cooldown after one is invalidated.
export function counterTrendBlock({ openCounterTrend = false, invalidatedAt = null, now = Date.now(), cooldownMs = COUNTER_COOLDOWN_MS } = {}) {
  if (openCounterTrend) return 'a counter-trend setup is already open for this symbol';
  if (invalidatedAt && now - num(invalidatedAt) < cooldownMs) return 'counter-trend cooldown after an invalidated setup';
  return null;
}

// Decides whether a candidate side is allowed. `counterEval` is the result of counterTrendGate for this candidate.
export function candidateVerdict({ side, htfDir, htfUnknown = false, counterTrendEnabled = false, rangeMode = false, hasEntry = false, inZone = false, retrace = null, counterEval = null, counterBlock = null }) {
  if (htfUnknown || !['BULLISH', 'BEARISH', 'NEUTRAL'].includes(htfDir)) {
    return { keep: false, counter: false, reason: 'no reliable 4H trend reading' };
  }
  if (side !== 'BUY' && side !== 'SELL') return { keep: false, counter: false, reason: 'no side' };
  if (htfDir === 'NEUTRAL' && !rangeMode) return { keep: false, counter: false, reason: '4H neutral: no trade (range mode is off)' };
  const allowed = htfDir === 'NEUTRAL' ? ['BUY', 'SELL'] : htfDir === 'BULLISH' ? ['BUY'] : ['SELL'];
  if (allowed.includes(side)) {
    if (hasEntry && !inZone) return { keep: false, counter: false, reason: 'no retracement into a saved zone yet' };
    if (hasEntry && retrace && !retrace.ok) return { keep: false, counter: false, reason: retrace.reason };
    return { keep: true, counter: false, reason: htfDir === 'NEUTRAL' ? 'range mode (4H neutral), labelled RANGE' : `with 4H ${htfDir}` };
  }
  if (!counterTrendEnabled) return { keep: false, counter: true, reason: 'counter-trend setups are off' };
  if (counterBlock) return { keep: false, counter: true, reason: `counter-trend blocked: ${counterBlock}` };
  if (!counterEval) return { keep: false, counter: true, reason: 'counter-trend rules not evaluated' };
  if (!counterEval.ok) return { keep: false, counter: true, reason: `counter-trend: ${counterEval.failures.join('; ')}` };
  return { keep: true, counter: true, reason: `counter-trend to 4H ${htfDir}, all rules met` };
}

// Applies a verdict function to each candidate. Returns kept candidates (annotated) and dropped ones with reasons.
export function filterCandidatesByTrend(candidates, verdictFor) {
  const kept = [];
  const dropped = [];
  for (const c of Array.isArray(candidates) ? candidates : []) {
    const v = verdictFor(c);
    if (v.keep) kept.push({ ...c, counterTrend: v.counter, counterTrendApproved: v.counter === true, trendReason: v.reason });
    else dropped.push({ id: c?.id ?? null, side: c?.side ?? null, reason: v.reason });
  }
  return { kept, dropped };
}
