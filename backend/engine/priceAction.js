// backend/engine/priceAction.js
// Proper SMC Price Action: Structure + Displacement + Sweep + Engulfing + Rejection
// UPGRADED: reuses zones.js / structure.js — no more duplicate swing logic.
// FVG / OB / Displacement now search recent history, not just last 2 candles.
// INTEGRATED v2: sweep excludes last candle, OB Neutral = no OB, session matches App.jsx.

function getClose(c) { return c.close ?? c.c ?? 0; }
function getOpen(c) { return c.open ?? c.o ?? 0; }
function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getVolume(c) { return c.volume ?? c.v ?? 0; }
function getTime(c) { return c.time ?? c.timestamp ?? c.t ?? 0; }

import { findFVG, findOrderBlocks, calcATR } from './zones.js';
import { detectBOS_CHOCH, findSwings, getSession as getSessionFromStructure } from './structure.js';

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

// INTEGRATED FIX: was London 8-13 / Overlap 13-17. App.jsx uses London 7-16 / Overlap 12-16.
// Same candle got different sessions in different files, so ltfConfirmation flipped. Now aligned.
function getSession(timestamp) {
  let ts = timestamp;
  if (!ts) ts = Date.now();
  else {
    const ms = typeof ts === 'number' && ts < 1e12 ? ts * 1000 : ts;
    if (Date.now() - ms > 15 * 60 * 1000) ts = Date.now();
    else ts = ms;
  }
  const date = new Date(ts);
  const h = date.getUTCHours() + date.getUTCMinutes() / 60;
  const inRange = (s, e) => s < e ? (h >= s && h < e) : (h >= s || h < e);
  if (inRange(12, 16)) return { name: 'LONDON_NY_OVERLAP', weight: 1.0, isHighQuality: true };
  if (inRange(7, 16)) return { name: 'LONDON', weight: 1.0, isHighQuality: true };
  if (inRange(12, 21)) return { name: 'NEW_YORK', weight: 0.9, isHighQuality: true };
  if (inRange(0, 9)) return { name: 'TOKYO', weight: 0.6, isHighQuality: false };
  if (inRange(22, 7)) return { name: 'SYDNEY', weight: 0.5, isHighQuality: false };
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

function getSwings(candles, lookback = 5) {
  return findSwings(candles, lookback);
}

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

function detectDisplacement(candles, opts = {}) {
  if (!candles || candles.length < 5) {
    return { isDisplacement: false, confirmed: false, size: 0, reason: 'Not enough candles' };
  }
  const atr = getATR(candles, 14);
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

// INTEGRATED FIX: was getSwings([...recent, last]) — last candle could be its own prevHigh/prevLow.
// Now swings are computed on recent ONLY (excluding last), last is only tested against them.
function detectSweep(candles) {
  if (!candles || candles.length < 5) return { swept: null, isSweep: false };
  const last = candles[candles.length - 1];
  const recent = candles.slice(-31, -1); // last 30 closed candles, last (live) excluded
  if (!recent.length) return { swept: null, isSweep: false };
  const { highs, lows } = getSwings(recent, 2);
  const prevHigh = highs.length ? highs[highs.length - 1].price : Math.max(...recent.map(getHigh));
  const prevLow = lows.length ? lows[lows.length - 1].price : Math.min(...recent.map(getLow));
  const sweptHigh = getHigh(last) > prevHigh && getClose(last) < prevHigh;
  const sweptLow = getLow(last) < prevLow && getClose(last) > prevLow;
  if (sweptHigh) return { swept: 'Buy-side Liquidity Swept', isSweep: true, side: 'SELL', prevHigh, prevLow };
  if (sweptLow) return { swept: 'Sell-side Liquidity Swept', isSweep: true, side: 'BUY', prevHigh, prevLow };
  return { swept: null, isSweep: false, prevHigh, prevLow };
}

function detectFVG(candles) {
  if (!candles || candles.length < 3) return { hasFVG: false, type: null, mitigated: false };
  const fvgs = findFVG(candles);
  if (!fvgs.length) return { hasFVG: false, type: null, mitigated: false };
  const f = fvgs[fvgs.length - 1];
  return { hasFVG: true, type: f.type, top: f.top, bottom: f.bottom, low: f.low, high: f.high, midpoint: f.midpoint, index: f.index, time: f.time, mitigated: false, all: fvgs };
}

// INTEGRATED FIX: was dir = Bearish ? Bearish : Bullish — Neutral became Bullish OB.
// Now Neutral / RANGE = no OB. OB must be in structure direction, not forced.
function detectOrderBlock(candles) {
  if (!candles || candles.length < 3) return { hasOB: false, type: null, mitigated: false };
  const structure = detectStructure(candles);
  if (structure.direction !== 'Bullish' && structure.direction !== 'Bearish') {
    return { hasOB: false, type: null, mitigated: false, reason: 'Structure Neutral / RANGE — no directional OB' };
  }
  const dir = structure.direction;
  const obs = findOrderBlocks(candles, { valid: true, direction: dir });
  if (!obs.length) return { hasOB: false, type: null, mitigated: false };
  const ob = obs[0];
  return { hasOB: true, type: ob.type, high: ob.high, low: ob.low, midpoint: ob.midpoint, index: ob.index, time: ob.time, mitigated: false, touches: ob.touches || 0, all: obs };
}

function detectCandlePatterns(candles) {
  if (!Array.isArray(candles) || candles.length < 3) return { patterns: [], insideBar: false, outsideBar: false, pinBar: null, closeLocation: null };
  const c = candles[candles.length - 1], p = candles[candles.length - 2];
  const o = getOpen(c), cl = getClose(c), h = getHigh(c), l = getLow(c);
  const range = Math.max(0, h - l), body = Math.abs(cl - o);
  const upper = h - Math.max(o, cl), lower = Math.min(o, cl) - l;
  const patterns = [];
  const insideBar = h <= getHigh(p) && l >= getLow(p);
  const outsideBar = h > getHigh(p) && l < getLow(p);
  if (insideBar) patterns.push('Inside Bar');
  if (outsideBar) patterns.push('Outside Bar');
  if (range > 0 && lower >= range * 0.60 && lower >= upper * 1.5) patterns.push('Hammer / Bullish Pin Bar');
  if (range > 0 && upper >= range * 0.60 && upper >= lower * 1.5) patterns.push('Shooting Star / Bearish Pin Bar');
  const closeLocation = range > 0 ? Number(((cl - l) / range).toFixed(2)) : null;
  const pinBar = patterns.includes('Hammer / Bullish Pin Bar') ? 'BULLISH' : patterns.includes('Shooting Star / Bearish Pin Bar') ? 'BEARISH' : null;
  return { patterns, insideBar, outsideBar, pinBar, closeLocation, bodyToRange: range > 0 ? Number((body / range).toFixed(2)) : null };
}

function detectFollowThrough(candles) {
  if (!Array.isArray(candles) || candles.length < 3) return { confirmed: false, direction: null, reason: 'Need at least 3 completed candles' };
  const a = candles[candles.length - 3], b = candles[candles.length - 2], c = candles[candles.length - 1];
  const bull = getClose(c) > getOpen(c) && getClose(b) > getOpen(b) && getClose(c) > getClose(b) && getClose(b) > getClose(a);
  const bear = getClose(c) < getOpen(c) && getClose(b) < getOpen(b) && getClose(c) < getClose(b) && getClose(b) < getClose(a);
  const direction = bull ? 'BULLISH' : bear ? 'BEARISH' : null;
  return { confirmed: !!direction, direction, reason: bull ? 'Two consecutive bullish closes with higher follow-through' : bear ? 'Two consecutive bearish closes with lower follow-through' : 'No sustained two-candle directional follow-through' };
}

function detectFailedBreakout(candles) {
  if (!Array.isArray(candles) || candles.length < 8) return { detected: false, direction: null, level: null, reason: 'Insufficient candles' };
  const last = candles[candles.length - 1];
  const prior = candles.slice(-8, -1);
  const priorHigh = Math.max(...prior.map(getHigh));
  const priorLow = Math.min(...prior.map(getLow));
  if (getHigh(last) > priorHigh && getClose(last) < priorHigh) return { detected: true, direction: 'BEARISH', level: priorHigh, reason: 'Wick broke prior range high but candle closed back below' };
  if (getLow(last) < priorLow && getClose(last) > priorLow) return { detected: true, direction: 'BULLISH', level: priorLow, reason: 'Wick broke prior range low but candle closed back above' };
  return { detected: false, direction: null, level: null, reason: 'No failed range breakout on latest completed candle' };
}

function analyzePriceAction(candles, opts = {}) {
  // Final PA evidence must be based on completed candles only. A forming candle can repaint.
  const inputCandleCount = Array.isArray(candles) ? candles.length : 0;
  candles = Array.isArray(candles) ? candles.filter(c => c && c.complete !== false) : [];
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
  const candlePatterns = detectCandlePatterns(candles);
  const followThrough = detectFollowThrough(candles);
  const failedBreakout = detectFailedBreakout(candles);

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
    inputCandleCount,
    closedCandleCount: candles.length,
    lastClosedCandleTime: candles.length ? getTime(candles[candles.length - 1]) : null,
    displacement,
    engulfing,
    rejection,
    candlePatterns,
    followThrough,
    failedBreakout,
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
      candlePatterns: candlePatterns.patterns.join(', ') || 'None',
      followThrough: followThrough.confirmed ? followThrough.direction : 'None',
      failedBreakout: failedBreakout.detected ? `${failedBreakout.direction} @ ${failedBreakout.level}` : 'None',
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
  detectCandlePatterns,
  detectFollowThrough,
  detectFailedBreakout,
  detectSweep,
  analyzePriceAction,
  detectFVG,
  detectOrderBlock,
  getSwings,
};
export default analyzePriceAction;
