// backend/engine/priceAction.js
// Proper SMC Price Action: Structure + Displacement + Sweep + Engulfing + Rejection
// UPGRADED: reuses zones.js / structure.js — no more duplicate swing logic.
// FVG / OB / Displacement now search recent history, not just last 2 candles.

// ---------- Helpers (kept for callers that import them) ----------
function getClose(c) { return c.close ?? c.c ?? 0; }
function getOpen(c) { return c.open ?? c.o ?? 0; }
function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getVolume(c) { return c.volume ?? c.v ?? 0; }
function getTime(c) { return c.time ?? c.timestamp ?? c.t ?? 0; }

import { findFVG, findOrderBlocks, calcATR } from './zones.js';
import { detectBOS_CHOCH, findSwings, getSession as getSessionFromStructure } from './structure.js';

// ---------- ATR ----------
function getATR(candles, period = 14) {
  return calcATR(candles, period);
}

function atrSLTP(candles, entry, direction, atrMultSL = 1.5, atrMultTP1 = 1.5, atrMultTP2 = 3) {
  const atr = getATR(candles, 14);
  if (!atr || !entry) return { atr, sl: null, tp1: null, tp2: null };
  const isLong = direction === 'LONG' || direction === 'BUY' || direction === 'Bullish';
  const sl = isLong ? entry - atr * atrMultSL : entry + atr * atrMultSL;
  const tp1 = isLong ? entry + atr * atrMultTP1 : entry - atr * atrMultTP1;
  const tp2 = isLong ? entry + atr * atrMultTP2 : entry - atr * atrMultTP2;
  return { atr, sl, tp1, tp2 };
}

// ---------- Session ----------
// FIXED: use NOW, not last candle time. A stale candle used to give you the wrong session.
// UTC hours: Asia 0-8, London 8-16, NY 13-21
function getSession(timestamp) {
  let ts = timestamp;
  if (!ts) ts = Date.now();
  else {
    const ms = typeof ts === 'number' && ts < 1e12 ? ts * 1000 : ts;
    if (Date.now() - ms > 15 * 60 * 1000) ts = Date.now();
    else ts = ms;
  }
  const date = new Date(ts);
  const h = date.getUTCHours();
  if (h >= 8 && h < 13) return { name: 'LONDON', weight: 1.0, isHighQuality: true };
  if (h >= 13 && h < 17) return { name: 'LONDON_NY_OVERLAP', weight: 1.0, isHighQuality: true };
  if (h >= 17 && h < 21) return { name: 'NEW_YORK', weight: 0.9, isHighQuality: true };
  if (h >= 0 && h < 8) return { name: 'ASIA', weight: 0.4, isHighQuality: false };
  return { name: 'OFF_HOURS', weight: 0.5, isHighQuality: false };
}

function sessionFilter(candles) {
  const last = candles?.[candles.length - 1];
  if (!last) return { name: 'UNKNOWN', weight: 0.5, isHighQuality: false, reason: 'No candles' };
  const s = getSession(getTime(last));
  return {
    ...s,
    reason: s.isHighQuality ? `${s.name} session — high quality PA` : `${s.name} session — chop likely, need stronger confirmation`,
  };
}

// ---------- Volume ----------
function avgVolume(candles, period = 20) {
  if (!candles || !candles.length) return 0;
  const vols = candles.slice(-period).map(getVolume).filter(v => v > 0);
  if (!vols.length) return 0;
  return vols.reduce((a, b) => a + b, 0) / vols.length;
}

function volumeConfirmation(candles, opts = {}) {
  const isForex = !!opts.isForex;
  if (!candles || candles.length < 21) {
    return { confirmed: false, ratio: 0, neutral: true, reason: 'Not enough candles for volume' };
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const avg = avgVolume(candles.slice(0, -1), 20);
  const lastVol = getVolume(last);
  const prevVol = getVolume(prev);
  if (!avg || !lastVol) {
    return { confirmed: false, ratio: 0, neutral: true, reason: 'No volume data from feed — neutral' };
  }
  const ratio = lastVol / avg;
  const rising = lastVol > prevVol;
  const threshold = isForex ? 1.0 : 1.2;
  const confirmed = ratio >= threshold && rising;
  return {
    confirmed,
    ratio: Number(ratio.toFixed(2)),
    avgVolume: avg,
    lastVolume: lastVol,
    rising,
    neutral: false,
    reason: confirmed
      ? `Volume ${ratio.toFixed(2)}x avg + rising — real displacement`
      : isForex
        ? `Volume ${ratio.toFixed(2)}x avg (forex tick volume) — soft, not a kill`
        : `Volume ${ratio.toFixed(2)}x avg — weak, possible fake move`,
  };
}

// ---------- Swings — now reuses structure.js ----------
function getSwings(candles, lookback = 5) {
  return findSwings(candles, lookback);
}

// ---------- Market Structure — FIXED: reuse structure.js, no duplicate logic ----------
function detectStructure(candles) {
  if (!candles || candles.length < 10) {
    return { type: 'UNKNOWN', direction: 'Neutral', trend: 'RANGE', valid: false, bos: false, choch: false };
  }
  const bosChoch = detectBOS_CHOCH(candles);
  const { highs, lows } = getSwings(candles, 5);
  const prevHigh = highs.length ? highs[highs.length - 1].price : Math.max(...candles.slice(-20, -1).map(getHigh));
  const prevLow = lows.length ? lows[lows.length - 1].price : Math.min(...candles.slice(-20, -1).map(getLow));
  const prevHigh2 = highs.length > 1 ? highs[highs.length - 2].price : prevHigh;
  const prevLow2 = lows.length > 1 ? lows[lows.length - 2].price : prevLow;

  let trend = 'RANGE';
  if (prevHigh > prevHigh2 && prevLow > prevLow2) trend = 'UPTREND';
  else if (prevHigh < prevHigh2 && prevLow < prevLow2) trend = 'DOWNTREND';

  // Map BOS/CHoCH result to the shape callers expect
  const type = bosChoch.valid ? (bosChoch.type.includes('BOS') ? 'BOS' : 'CHOCH') : 'RANGE';
  const direction = bosChoch.valid ? bosChoch.direction : (trend === 'UPTREND' ? 'Bullish' : trend === 'DOWNTREND' ? 'Bearish' : 'Neutral');
  return {
    type,
    direction,
    trend,
    valid: bosChoch.valid,
    bos: type === 'BOS',
    choch: type === 'CHOCH',
    prevHigh,
    prevLow,
    swingHigh: prevHigh,
    swingLow: prevLow,
    price: bosChoch.price,
  };
}

// ---------- Displacement — FIXED: search last 5 candles, not just last one ----------
function detectDisplacement(candles, opts = {}) {
  if (!candles || candles.length < 5) {
    return { isDisplacement: false, confirmed: false, size: 0, reason: 'Not enough candles' };
  }
  const atr = getATR(candles, 14);
  // FIXED: was only last candle. Displacement 2-3 candles ago at the OB still counts.
  for (let i = candles.length - 1; i >= Math.max(0, candles.length - 5); i--) {
    const c = candles[i];
    const prev = candles[i - 1];
    if (!prev) continue;
    const body = Math.abs(getClose(c) - getOpen(c));
    const range = getHigh(c) - getLow(c);
    const prevBody = Math.abs(getClose(prev) - getOpen(prev));
    const isDisp = atr > 0 && body > atr * 0.7 && range > atr * 1.0 && body > prevBody * 1.2;
    if (!isDisp) continue;
    const vol = volumeConfirmation(candles.slice(0, i + 1), opts);
    const confirmed = opts.isForex ? true : (vol.confirmed || vol.neutral);
    return {
      isDisplacement: true,
      confirmed,
      size: body,
      atr,
      volume: vol,
      index: i,
      reason: confirmed ? `Displacement + volume ${vol.ratio}x — real impulse` : `Displacement but volume weak (${vol.ratio}x) — possible fake`,
    };
  }
  return { isDisplacement: false, confirmed: false, size: 0, atr, reason: 'No displacement — small / shrinking body in last 5 candles' };
}

// ---------- Engulfing — FIXED ----------
function detectEngulfing(candles) {
  if (!candles || candles.length < 2) return { type: null, bullish: false, bearish: false };
  const prev = candles[candles.length - 2];
  const last = candles[candles.length - 1];
  const prevBull = getClose(prev) > getOpen(prev);
  const lastBull = getClose(last) > getOpen(last);
  const prevBear = !prevBull;
  const lastBear = !lastBull;
  const prevBody = Math.abs(getClose(prev) - getOpen(prev));
  const lastBody = Math.abs(getClose(last) - getOpen(last));
  if (lastBody <= prevBody) return { type: null, bullish: false, bearish: false };
  const bullishEngulf = prevBear && lastBull && getClose(last) > getOpen(prev) && getOpen(last) < getClose(prev);
  const bearishEngulf = prevBull && lastBear && getClose(last) < getOpen(prev) && getOpen(last) > getClose(prev);
  if (bullishEngulf) return { type: 'Bullish Engulfing', bullish: true, bearish: false };
  if (bearishEngulf) return { type: 'Bearish Engulfing', bullish: false, bearish: true };
  return { type: null, bullish: false, bearish: false };
}

// ---------- Rejection / Wick — FIXED ----------
function detectRejection(candles) {
  if (!candles || candles.length < 1) return { bullish: false, bearish: false, type: null };
  const last = candles[candles.length - 1];
  const body = Math.abs(getClose(last) - getOpen(last));
  const range = getHigh(last) - getLow(last);
  const upperWick = getHigh(last) - Math.max(getOpen(last), getClose(last));
  const lowerWick = Math.min(getOpen(last), getClose(last)) - getLow(last);
  const bullish = range > 0 && lowerWick > range * 0.55 && lowerWick > upperWick * 1.5;
  const bearish = range > 0 && upperWick > range * 0.55 && upperWick > lowerWick * 1.5;
  return {
    bullish,
    bearish,
    type: bullish ? 'Bullish Rejection' : bearish ? 'Bearish Rejection' : null,
    upperWick,
    lowerWick,
    body,
    range,
  };
}

// ---------- Liquidity Sweep — FIXED: recent swing, not whole history ----------
function detectSweep(candles) {
  if (!candles || candles.length < 5) return { swept: null, isSweep: false };
  const last = candles[candles.length - 1];
  // FIXED: was swings of whole history. Now last 30 candles only — prevHigh is recent, not 200 candles ago.
  const recent = candles.slice(-30, -1);
  const { highs, lows } = getSwings([...recent, last], 2);
  const prevHigh = highs.length ? highs[highs.length - 1].price : Math.max(...recent.map(getHigh));
  const prevLow = lows.length ? lows[lows.length - 1].price : Math.min(...recent.map(getLow));
  const sweptHigh = getHigh(last) > prevHigh && getClose(last) < prevHigh;
  const sweptLow = getLow(last) < prevLow && getClose(last) > prevLow;
  if (sweptHigh) return { swept: 'Buy-side Liquidity Swept', isSweep: true, side: 'SELL', prevHigh, prevLow };
  if (sweptLow) return { swept: 'Sell-side Liquidity Swept', isSweep: true, side: 'BUY', prevHigh, prevLow };
  return { swept: null, isSweep: false, prevHigh, prevLow };
}

// ---------- FVG — FIXED: search history via zones.js, not just last 3 candles ----------
function detectFVG(candles) {
  if (!candles || candles.length < 3) return { hasFVG: false, type: null, mitigated: false };
  const fvgs = findFVG(candles); // already filters mitigated, newest 5
  if (!fvgs.length) return { hasFVG: false, type: null, mitigated: false };
  const f = fvgs[fvgs.length - 1]; // nearest to price
  return { hasFVG: true, type: f.type, top: f.top, bottom: f.bottom, low: f.low, high: f.high, midpoint: f.midpoint, index: f.index, time: f.time, mitigated: false, all: fvgs };
}

// ---------- Order Block — FIXED: search history via zones.js ----------
function detectOrderBlock(candles) {
  if (!candles || candles.length < 3) return { hasOB: false, type: null, mitigated: false };
  const structure = detectStructure(candles);
  // Direction from structure, not just last candle — OB must be in structure direction
  const dir = structure.direction === 'Bearish' ? 'Bearish' : 'Bullish';
  const obs = findOrderBlocks(candles, { valid: true, direction: dir });
  if (!obs.length) return { hasOB: false, type: null, mitigated: false };
  const ob = obs[0]; // nearest fresh OB
  return { hasOB: true, type: ob.type, high: ob.high, low: ob.low, midpoint: ob.midpoint, index: ob.index, time: ob.time, mitigated: false, touches: ob.touches || 0, all: obs };
}

// ---------- Main — Used By analysis.js ----------
function analyzePriceAction(candles, opts = {}) {
  const structure = detectStructure(candles);
  const displacement = detectDisplacement(candles, opts);
  const engulfing = detectEngulfing(candles);
  const rejection = detectRejection(candles);
  const sweep = detectSweep(candles);
  const volume = volumeConfirmation(candles, opts);
  const session = sessionFilter(candles);
  const atr = getATR(candles, 14);
  const fvg = detectFVG(candles);
  const orderBlock = detectOrderBlock(candles);

  const sweepReversal = {
    isReversal: sweep.isSweep && !!(engulfing.type || rejection.type),
    type: sweep.isSweep ? sweep.side : null,
    reason: !sweep.isSweep
      ? 'No sweep'
      : (engulfing.type || rejection.type)
        ? `Sweep + ${engulfing.type || rejection.type} — reversal confirmed`
        : 'Sweep but no reversal candle yet — wait',
  };

  const gates = {
    bos: structure.bos || structure.choch,
    displacement: displacement.isDisplacement,
    displacementConfirmed: displacement.confirmed,
    sweepReversal: sweepReversal.isReversal,
    volumeConfirmed: volume.confirmed,
    sessionOk: session.isHighQuality,
    session: session.name,
    atr,
    hasFVG: fvg.hasFVG,
    hasOB: orderBlock.hasOB,
  };

  return {
    structure,
    displacement,
    engulfing,
    rejection,
    liquidity: sweep,
    sweepReversal,
    volume,
    session,
    atr,
    gates,
    fvg,
    orderBlock,
    slimHints: {
      structure: `${structure.type} ${structure.direction} (${structure.trend})`,
      bos: structure.bos,
      choch: structure.choch,
      displacement: displacement.isDisplacement ? `Yes (${displacement.reason})` : 'No',
      displacementVolume: volume.neutral ? 'Volume neutral (no feed)' : volume.confirmed ? `Volume ${volume.ratio}x — confirmed` : `Volume ${volume.ratio}x — weak`,
      sweep: sweep.swept || 'None',
      sweepReversal: sweepReversal.isReversal ? 'Yes' : 'No',
      engulfing: engulfing.type || 'None',
      rejection: rejection.type || 'None',
      session: `${session.name} (${session.weight}) — ${session.reason}`,
      atr: atr ? atr.toFixed(5) : '—',
      fvg: fvg.hasFVG ? fvg.type : 'None',
      orderBlock: orderBlock.hasOB ? orderBlock.type : 'None',
    },
  };
}

export {
  getATR,
  atrSLTP,
  getSession,
  sessionFilter,
  avgVolume,
  volumeConfirmation,
  detectStructure,
  detectDisplacement,
  detectEngulfing,
  detectRejection,
  detectSweep,
  analyzePriceAction,
  detectFVG,
  detectOrderBlock,
  getSwings,
};
export default analyzePriceAction;
