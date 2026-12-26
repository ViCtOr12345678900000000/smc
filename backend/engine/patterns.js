// Trend, trendline and chart-pattern detection on closed candles (oldest first).
// Pure functions: no network, no state. Used for context on signals and as a score input.

const H = c => Number(c?.high ?? c?.h ?? 0);
const L = c => Number(c?.low ?? c?.l ?? 0);
const C = c => Number(c?.close ?? c?.c ?? 0);

// Swing points: a high (low) that is the highest (lowest) of the 2k+1 candles around it.
export function findSwings(candles, k = 2) {
  const out = [];
  for (let i = k; i < candles.length - k; i++) {
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (H(candles[j]) >= H(candles[i])) isH = false;
      if (L(candles[j]) <= L(candles[i])) isL = false;
    }
    if (isH) out.push({ index: i, price: H(candles[i]), type: 'H' });
    if (isL) out.push({ index: i, price: L(candles[i]), type: 'L' });
  }
  return out.sort((a, b) => a.index - b.index);
}

// UP = higher highs and higher lows; DOWN = lower highs and lower lows; otherwise RANGE.
export function trendFromSwings(swings) {
  const highs = swings.filter(s => s.type === 'H'), lows = swings.filter(s => s.type === 'L');
  const h = highs.slice(-3), l = lows.slice(-3);
  if (h.length < 2 || l.length < 2) return { trend: 'RANGE', strength: 'NONE' };
  const up = h.every((p, i) => i === 0 || p.price > h[i - 1].price) && l.every((p, i) => i === 0 || p.price > l[i - 1].price);
  const down = h.every((p, i) => i === 0 || p.price < h[i - 1].price) && l.every((p, i) => i === 0 || p.price < l[i - 1].price);
  if (up) return { trend: 'UP', strength: h.length === 3 && l.length === 3 ? 'STRONG' : 'MODERATE' };
  if (down) return { trend: 'DOWN', strength: h.length === 3 && l.length === 3 ? 'STRONG' : 'MODERATE' };
  return { trend: 'RANGE', strength: 'NONE' };
}

// Trendline through the last two swing lows (uptrend support) or highs (downtrend resistance).
export function trendlineFrom(candles, swings, trend) {
  const n = candles.length;
  if (trend !== 'UP' && trend !== 'DOWN') return null;
  const pts = swings.filter(s => s.type === (trend === 'UP' ? 'L' : 'H')).slice(-2);
  if (pts.length < 2) return null;
  const [p0, p1] = pts;
  const slope = (p1.price - p0.price) / (p1.index - p0.index);
  const value = slope * (n - 1 - p0.index) + p0.price;
  const last = candles[n - 1];
  let status = 'INTACT';
  if (trend === 'UP') {
    if (C(last) < value) status = 'BROKEN';
    else if (L(last) <= value * 1.001) status = 'TESTING';
    return { type: 'SUPPORT', status, value: Number(value.toFixed(6)) };
  }
  if (C(last) > value) status = 'BROKEN';
  else if (H(last) >= value * 0.999) status = 'TESTING';
  return { type: 'RESISTANCE', status, value: Number(value.toFixed(6)) };
}

function minLow(candles, a, b) { let m = Infinity; for (let i = a; i <= b; i++) m = Math.min(m, L(candles[i])); return m; }
function maxHigh(candles, a, b) { let m = -Infinity; for (let i = a; i <= b; i++) m = Math.max(m, H(candles[i])); return m; }

function doubleTopBottom(candles, swings) {
  const n = candles.length, out = [];
  const highs = swings.filter(s => s.type === 'H').slice(-2), lows = swings.filter(s => s.type === 'L').slice(-2);
  if (highs.length === 2) {
    const [a, b] = highs;
    if (b.index - a.index >= 5 && Math.abs(a.price - b.price) / a.price <= 0.005 && b.index >= n - 30) {
      const neck = minLow(candles, a.index, b.index);
      out.push({ name: 'Double top', bias: 'BEARISH', status: C(candles[n - 1]) < neck ? 'CONFIRMED' : 'FORMING', level: Number(neck.toFixed(6)) });
    }
  }
  if (lows.length === 2) {
    const [a, b] = lows;
    if (b.index - a.index >= 5 && Math.abs(a.price - b.price) / a.price <= 0.005 && b.index >= n - 30) {
      const neck = maxHigh(candles, a.index, b.index);
      out.push({ name: 'Double bottom', bias: 'BULLISH', status: C(candles[n - 1]) > neck ? 'CONFIRMED' : 'FORMING', level: Number(neck.toFixed(6)) });
    }
  }
  return out;
}

function headAndShoulders(candles, swings) {
  const n = candles.length, out = [];
  const h = swings.filter(s => s.type === 'H').slice(-3);
  if (h.length === 3) {
    const [a, b, c] = h;
    if (b.price > a.price * 1.01 && b.price > c.price * 1.01 && Math.abs(a.price - c.price) / a.price <= 0.02 && c.index >= n - 40) {
      const neck = minLow(candles, a.index, c.index);
      out.push({ name: 'Head and shoulders', bias: 'BEARISH', status: C(candles[n - 1]) < neck ? 'CONFIRMED' : 'FORMING', level: Number(neck.toFixed(6)) });
    }
  }
  const l = swings.filter(s => s.type === 'L').slice(-3);
  if (l.length === 3) {
    const [a, b, c] = l;
    if (b.price < a.price * 0.99 && b.price < c.price * 0.99 && Math.abs(a.price - c.price) / a.price <= 0.02 && c.index >= n - 40) {
      const neck = maxHigh(candles, a.index, c.index);
      out.push({ name: 'Inverse head and shoulders', bias: 'BULLISH', status: C(candles[n - 1]) > neck ? 'CONFIRMED' : 'FORMING', level: Number(neck.toFixed(6)) });
    }
  }
  return out;
}

// Flag: a strong impulse (>= 3%) followed by a shallow, tight pullback. Confirmed on a close beyond the flag.
function flag(candles) {
  const n = candles.length, out = [];
  for (const dir of ['UP', 'DOWN']) {
    let best = null;
    for (let s = Math.max(0, n - 30); s < n - 12; s++) {
      for (let e = s + 3; e <= Math.min(s + 10, n - 6); e++) {
        const move = (C(candles[e]) - C(candles[s])) / C(candles[s]);
        if ((dir === 'UP' && move >= 0.03) || (dir === 'DOWN' && move <= -0.03)) {
          if (!best || Math.abs(move) > Math.abs(best.move)) best = { s, e, move };
        }
      }
    }
    if (!best) continue;
    const { s, e } = best;
    const impulse = C(candles[e]) - C(candles[s]);
    if (n - 2 - (e + 1) < 2) continue; // need at least 3 flag candles before the breakout candle
    const hi = maxHigh(candles, e + 1, n - 2), lo = minLow(candles, e + 1, n - 2); // flag range excludes the latest candle
    const size = Math.abs(impulse);
    const shallow = dir === 'UP' ? lo >= C(candles[e]) - 0.5 * size : hi <= C(candles[e]) + 0.5 * size;
    const tight = (hi - lo) <= 0.6 * size;
    if (!shallow || !tight) continue;
    if (dir === 'UP') out.push({ name: 'Bull flag', bias: 'BULLISH', status: C(candles[n - 1]) > hi ? 'CONFIRMED' : 'FORMING', level: Number(hi.toFixed(6)) });
    else out.push({ name: 'Bear flag', bias: 'BEARISH', status: C(candles[n - 1]) < lo ? 'CONFIRMED' : 'FORMING', level: Number(lo.toFixed(6)) });
  }
  return out;
}

// Main entry: trend, trendline and patterns for one timeframe.
export function analyzeStructure(candles) {
  const list = Array.isArray(candles) ? candles : [];
  if (list.length < 20) return { trend: 'RANGE', strength: 'NONE', trendline: null, patterns: [] };
  const swings = findSwings(list, 2);
  const { trend, strength } = trendFromSwings(swings);
  const trendline = trendlineFrom(list, swings, trend);
  const patterns = [...doubleTopBottom(list, swings), ...headAndShoulders(list, swings), ...flag(list)];
  return { trend, strength, trendline, patterns };
}

// How the structure relates to a trade side ('BUY' | 'SELL').
export function structureAlignment(structure, side) {
  const want = side === 'BUY' ? 'BULLISH' : side === 'SELL' ? 'BEARISH' : null;
  const patterns = Array.isArray(structure?.patterns) ? structure.patterns : [];
  if (!want) return { aligned: false, conflict: false, patterns };
  const aligned = patterns.some(p => p.status === 'CONFIRMED' && p.bias === want);
  const conflict = patterns.some(p => p.status === 'CONFIRMED' && p.bias !== want);
  return { aligned, conflict, patterns };
}
