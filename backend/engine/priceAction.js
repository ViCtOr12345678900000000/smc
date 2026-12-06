// backend/engine/priceAction.js
// Proper SMC Price Action: Structure + Displacement + Sweep + Engulfing + Rejection
// UPGRADED: Real swing BOS/CHoCH + FVG + OB + Volume-neutral for forex + Session from now

// ---------- Helpers ----------
function getClose(c) { return c.close ?? c.c ?? 0; }
function getOpen(c) { return c.open ?? c.o ?? 0; }
function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getVolume(c) { return c.volume ?? c.v ?? 0; }
function getTime(c) { return c.time ?? c.timestamp ?? c.t ?? 0; }

// ---------- ATR ----------
function getATR(candles, period = 14) {
  if (!candles || candles.length < 2) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const h = getHigh(candles[i]);
    const l = getLow(candles[i]);
    const pc = getClose(candles[i - 1]);
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    trs.push(tr);
  }
  const slice = trs.slice(-period);
  if (!slice.length) return 0;
  const atr = slice.reduce((a, b) => a + b, 0) / slice.length;
  return atr;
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
  // If no timestamp, use now. If candle is >15min stale, use now.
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
// UPGRADE: Forex tick volume != crypto real volume. Don't hard-fail forex on volume.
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
    // No volume feed — neutral, not a fail. Especially for forex.
    return { confirmed: false, ratio: 0, neutral: true, reason: 'No volume data from feed — neutral' };
  }
  const ratio = lastVol / avg;
  const rising = lastVol > prevVol;
  // Forex: tick volume is noisy, lower bar. Crypto: real volume, stricter.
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

// ---------- Swings — NEW ----------
// Real structure needs swing highs/lows, not max/min of last 20.
function getSwings(candles, lookback = 2) {
  const highs = [];
  const lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const h = getHigh(candles[i]);
    const l = getLow(candles[i]);
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (getHigh(candles[i - j]) >= h || getHigh(candles[i + j]) >= h) isHigh = false;
      if (getLow(candles[i - j]) <= l || getLow(candles[i + j]) <= l) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: h, time: getTime(candles[i]) });
    if (isLow) lows.push({ index: i, price: l, time: getTime(candles[i]) });
  }
  return { highs, lows };
}

// ---------- Market Structure — FIXED ----------
function detectStructure(candles) {
  if (!candles || candles.length < 10) {
    return { type: 'UNKNOWN', direction: 'Neutral', trend: 'RANGE', valid: false };
  }
  const closes = candles.map(getClose);
  const last = closes[closes.length - 1];
  const prevClose = closes[closes.length - 2];
  const { highs, lows } = getSwings(candles, 2);

  // Fallback if no clean swings yet
  const prevHigh = highs.length ? highs[highs.length - 1].price : Math.max(...candles.slice(-20, -1).map(getHigh));
  const prevLow = lows.length ? lows[lows.length - 1].price : Math.min(...candles.slice(-20, -1).map(getLow));
  const prevHigh2 = highs.length > 1 ? highs[highs.length - 2].price : prevHigh;
  const prevLow2 = lows.length > 1 ? lows[lows.length - 2].price : prevLow;

  // Trend from swing sequence: higher highs + higher lows = up, lower lows + lower highs = down
  let trend = 'RANGE';
  if (prevHigh > prevHigh2 && prevLow > prevLow2) trend = 'UPTREND';
  else if (prevHigh < prevHigh2 && prevLow < prevLow2) trend = 'DOWNTREND';

  let type = 'RANGE';
  let direction = 'Neutral';
  let bos = false;
  let choch = false;

  // BOS = break in trend direction. CHoCH = break against trend.
  // Must close beyond swing, not just wick beyond it.
  if (trend === 'UPTREND' || trend === 'RANGE') {
    if (last > prevHigh && prevClose <= prevHigh) {
      type = trend === 'UPTREND' ? 'BOS' : 'CHoCH';
      direction = 'Bullish';
      if (type === 'BOS') bos = true; else choch = true;
    }
  }
  if (trend === 'DOWNTREND' || trend === 'RANGE') {
    if (last < prevLow && prevClose >= prevLow) {
      // If both break (rare), the later close wins — handled by order, bullish checked first
      // Only override if not already BOS bullish on same candle
      if (!bos && !choch) {
        type = trend === 'DOWNTREND' ? 'BOS' : 'CHoCH';
        direction = 'Bearish';
        if (type === 'BOS') bos = true; else choch = true;
      }
    }
  }

  // If no break, direction = trend direction, not fake CHoCH
  if (!bos && !choch) {
    if (trend === 'UPTREND') direction = 'Bullish';
    else if (trend === 'DOWNTREND') direction = 'Bearish';
  }

  return { type, direction, trend, valid: bos || choch, bos, choch, prevHigh, prevLow, swingHigh: prevHigh, swingLow: prevLow };
}

// ---------- Displacement — FIXED ----------
function detectDisplacement(candles, opts = {}) {
  if (!candles || candles.length < 5) {
    return { isDisplacement: false, size: 0, reason: 'Not enough candles' };
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const body = Math.abs(getClose(last) - getOpen(last));
  const range = getHigh(last) - getLow(last);
  const prevBody = Math.abs(getClose(prev) - getOpen(prev));
  const atr = getATR(candles, 14);

  // UPGRADE: Need BOTH: big body AND big range AND bigger than prev candle.
  // Old code: avg of last 3 bodies > 0.8 ATR — chop passes.
  const isDisplacement = atr > 0 && body > atr * 0.7 && range > atr * 1.0 && body > prevBody * 1.2;
  const vol = volumeConfirmation(candles, opts);
  // Forex: volume is soft — don't let it veto displacement. Crypto: volume must confirm.
  const confirmed = opts.isForex ? isDisplacement : (isDisplacement && (vol.confirmed || vol.neutral));
  return {
    isDisplacement,
    confirmed,
    size: body,
    atr,
    volume: vol,
    reason: !isDisplacement
      ? 'No displacement — small / shrinking body'
      : !confirmed
        ? `Displacement but volume weak (${vol.ratio}x) — possible fake`
        : `Displacement + volume ${vol.ratio}x — real impulse`,
  };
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
  // UPGRADE: engulfing candle must be bigger than the one it engulfs, else it's noise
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
  // FIXED: wick must dominate the WHOLE candle, not just body. Old: wick > body*1.5
  // A doji with tiny body used to count as rejection.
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

// ---------- Liquidity Sweep — FIXED ----------
function detectSweep(candles) {
  if (!candles || candles.length < 5) return { swept: null, isSweep: false };
  const last = candles[candles.length - 1];
  const { highs, lows } = getSwings(candles.slice(0, -1), 2);
  const prevHigh = highs.length ? highs[highs.length - 1].price : Math.max(...candles.slice(-10, -1).map(getHigh));
  const prevLow = lows.length ? lows[lows.length - 1].price : Math.min(...candles.slice(-10, -1).map(getLow));
  // Sweep = wick beyond swing + close back INSIDE. Old code used max/min of last 10, which is any high.
  const sweptHigh = getHigh(last) > prevHigh && getClose(last) < prevHigh;
  const sweptLow = getLow(last) < prevLow && getClose(last) > prevLow;
  if (sweptHigh) return { swept: 'Buy-side Liquidity Swept', isSweep: true, side: 'SELL', prevHigh, prevLow };
  if (sweptLow) return { swept: 'Sell-side Liquidity Swept', isSweep: true, side: 'BUY', prevHigh, prevLow };
  return { swept: null, isSweep: false, prevHigh, prevLow };
}

// ---------- FVG — NEW ----------
function detectFVG(candles) {
  if (!candles || candles.length < 3) return { hasFVG: false, type: null };
  const a = candles[candles.length - 3];
  const b = candles[candles.length - 2];
  const c = candles[candles.length - 1];
  // Bullish FVG: low of c > high of a, with impulse in middle
  if (getLow(c) > getHigh(a) && getClose(b) > getOpen(b)) {
    return { hasFVG: true, type: 'Bullish FVG', top: getLow(c), bottom: getHigh(a), mitigated: false };
  }
  if (getHigh(c) < getLow(a) && getClose(b) < getOpen(b)) {
    return { hasFVG: true, type: 'Bearish FVG', top: getLow(a), bottom: getHigh(c), mitigated: false };
  }
  return { hasFVG: false, type: null };
}

// ---------- Order Block — NEW ----------
// Last down candle before bullish displacement = bullish OB, and vice versa
function detectOrderBlock(candles) {
  if (!candles || candles.length < 3) return { hasOB: false, type: null };
  const displacement = detectDisplacement(candles);
  if (!displacement.isDisplacement) return { hasOB: false, type: null };
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const lastBull = getClose(last) > getOpen(last);
  const prevBear = getClose(prev) < getOpen(prev);
  const prevBull = getClose(prev) > getOpen(prev);
  const lastBear = getClose(last) < getOpen(last);
  if (lastBull && prevBear) {
    return { hasOB: true, type: 'Bullish OB', high: getHigh(prev), low: getLow(prev), mitigated: false };
  }
  if (lastBear && prevBull) {
    return { hasOB: true, type: 'Bearish OB', high: getHigh(prev), low: getLow(prev), mitigated: false };
  }
  return { hasOB: false, type: null };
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
    // NEW: extra confluence for Gemini / engine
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
