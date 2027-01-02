// 4H bias from confirmed structure, computed in code. Pure, no I/O.
// A swing is confirmed only after PIVOT_N closed candles on each side (fractal), so noise cannot flip bias.
// Bias is set by a close beyond the last swing (BOS). It flips only on a close beyond the protected level:
// the higher low that caused the last higher high (bullish), or the lower high that caused the last lower low (bearish).
// Pullbacks that do not close through the protected level keep the bias.
import { pivots } from './trendDirection.js';

const PIVOT_N = 2;

function register(st, p) {
  if (p.type === 'H') {
    if (st.bias === 'BULLISH' && st.lastHigh && p.price > st.lastHigh.price && st.lastLow) st.protectedLow = st.lastLow.price;
    st.lastHigh = p;
  } else {
    if (st.bias === 'BEARISH' && st.lastLow && p.price < st.lastLow.price && st.lastHigh) st.protectedHigh = st.lastHigh.price;
    st.lastLow = p;
  }
}

function flip(st, bias, event, index, close) {
  st.bias = bias;
  st.flips += 1;
  st.lastEvent = { type: event, index, close };
}

export function fourHStructure(candles, minCandles = 30) {
  const { highs, lows, candles: c } = pivots(candles);
  if (c.length < minCandles) return { available: false, bias: 'UNAVAILABLE', reason: `only ${c.length} closed 4H candles` };
  const pv = [...highs.map(p => ({ ...p, type: 'H' })), ...lows.map(p => ({ ...p, type: 'L' }))].sort((a, b) => a.i - b.i);
  const st = { bias: 'NEUTRAL', protectedLow: null, protectedHigh: null, lastHigh: null, lastLow: null, lastEvent: null, flips: 0 };
  let k = 0;
  for (let t = 0; t < c.length; t += 1) {
    while (k < pv.length && pv[k].i + PIVOT_N <= t) { register(st, pv[k]); k += 1; }
    const close = Number(c[t].close);
    if (st.bias === 'BULLISH' && st.protectedLow != null && close < st.protectedLow) {
      flip(st, 'BEARISH', 'CHOCH_DOWN', t, close);
      st.protectedHigh = st.lastHigh?.price ?? null;
      st.protectedLow = null;
    } else if (st.bias === 'BEARISH' && st.protectedHigh != null && close > st.protectedHigh) {
      flip(st, 'BULLISH', 'CHOCH_UP', t, close);
      st.protectedLow = st.lastLow?.price ?? null;
      st.protectedHigh = null;
    } else if (st.bias !== 'BULLISH' && st.lastHigh && close > st.lastHigh.price) {
      flip(st, 'BULLISH', 'BOS_UP', t, close);
      st.protectedLow = st.lastLow?.price ?? null;
    } else if (st.bias !== 'BEARISH' && st.lastLow && close < st.lastLow.price) {
      flip(st, 'BEARISH', 'BOS_DOWN', t, close);
      st.protectedHigh = st.lastHigh?.price ?? null;
    }
  }
  return {
    available: true,
    bias: st.bias,
    protectedLow: st.protectedLow,
    protectedHigh: st.protectedHigh,
    lastEvent: st.lastEvent,
    flips: st.flips,
    regime: st.bias === 'NEUTRAL' ? 'RANGE' : 'TREND',
    reason: st.lastEvent ? `${st.lastEvent.type} at candle ${st.lastEvent.index}` : 'no confirmed break of structure',
  };
}
