// backend/engine/priceAction.js
// Proper SMC Price Action: Structure + Displacement + Sweep + Engulfing + Rejection
// NEW: Volume Confirmation + Session Weight + ATR for SL/TP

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
// UTC hours: Asia 0-8, London 8-16, NY 13-21
function getSession(timestamp) {
  if (!timestamp) return { name: 'UNKNOWN', weight: 0.5, isHighQuality: false };
  const d = new Date(timestamp * 1000 > 4102444800000 ? timestamp : timestamp * 1000);
  // Handle both seconds and ms
  const date = new Date(typeof timestamp === 'number' && timestamp < 1e12 ? timestamp * 1000 : timestamp);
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

function volumeConfirmation(candles) {
  if (!candles || candles.length < 21) {
    return { confirmed: false, ratio: 0, reason: 'Not enough candles for volume' };
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const avg = avgVolume(candles.slice(0, -1), 20);
  const lastVol = getVolume(last);
  const prevVol = getVolume(prev);
  if (!avg || !lastVol) {
    return { confirmed: false, ratio: 0, reason: 'No volume data from feed' };
  }
  const ratio = lastVol / avg;
  const rising = lastVol > prevVol;
  const confirmed = ratio >= 1.2 && rising;
  return {
    confirmed,
    ratio: Number(ratio.toFixed(2)),
    avgVolume: avg,
    lastVolume: lastVol,
    rising,
    reason: confirmed
      ? `Volume ${ratio.toFixed(2)}x avg + rising — real displacement`
      : `Volume ${ratio.toFixed(2)}x avg — weak, possible fake move`,
  };
}

// ---------- Market Structure ----------
function detectStructure(candles) {
  if (!candles || candles.length < 10) {
    return { type: 'UNKNOWN', direction: 'Neutral', trend: 'RANGE', valid: false };
  }
  const closes = candles.map(getClose);
  const last = closes[closes.length - 1];
  const prevHigh = Math.max(...candles.slice(-20, -1).map(getHigh));
  const prevLow = Math.min(...candles.slice(-20, -1).map(getLow));
  const mid = (prevHigh + prevLow) / 2;

  let type = 'RANGE';
  let direction = 'Neutral';
  let trend = 'RANGE';
  let bos = false;
  let choch = false;

  if (last > prevHigh) {
    type = 'BOS';
    direction = 'Bullish';
    trend = 'UPTREND';
    bos = true;
  } else if (last < prevLow) {
    type = 'BOS';
    direction = 'Bearish';
    trend = 'DOWNTREND';
    bos = true;
  } else if (last > mid) {
    type = 'CHoCH';
    direction = 'Bullish';
    trend = 'UPTREND';
    choch = true;
  } else if (last < mid) {
    type = 'CHoCH';
    direction = 'Bearish';
    trend = 'DOWNTREND';
    choch = true;
  }

  return { type, direction, trend, valid: bos || choch, bos, choch, prevHigh, prevLow };
}

// ---------- Displacement ----------
function detectDisplacement(candles) {
  if (!candles || candles.length < 5) {
    return { isDisplacement: false, size: 0, reason: 'Not enough candles' };
  }
  const last3 = candles.slice(-3);
  const bodySizes = last3.map(c => Math.abs(getClose(c) - getOpen(c)));
  const avgBody = bodySizes.reduce((a, b) => a + b, 0) / bodySizes.length;
  const atr = getATR(candles, 14);
  const isDisplacement = atr > 0 && avgBody > atr * 0.8;
  // NEW: Volume must confirm displacement
  const vol = volumeConfirmation(candles);
  const confirmed = isDisplacement && vol.confirmed;
  return {
    isDisplacement,
    confirmed,
    size: avgBody,
    atr,
    volume: vol,
    reason: !isDisplacement
      ? 'No displacement — small bodies'
      : !vol.confirmed
        ? `Displacement but volume weak (${vol.ratio}x) — possible fake`
        : `Displacement + volume ${vol.ratio}x — real impulse`,
  };
}

// ---------- Engulfing ----------
function detectEngulfing(candles) {
  if (!candles || candles.length < 2) return { type: null, bullish: false, bearish: false };
  const prev = candles[candles.length - 2];
  const last = candles[candles.length - 1];
  const prevBull = getClose(prev) > getOpen(prev);
  const lastBull = getClose(last) > getOpen(last);
  const prevBear = !prevBull;
  const lastBear = !lastBull;
  const bullishEngulf = prevBear && lastBull && getClose(last) > getOpen(prev) && getOpen(last) < getClose(prev);
  const bearishEngulf = prevBull && lastBear && getClose(last) < getOpen(prev) && getOpen(last) > getClose(prev);
  if (bullishEngulf) return { type: 'Bullish Engulfing', bullish: true, bearish: false };
  if (bearishEngulf) return { type: 'Bearish Engulfing', bullish: false, bearish: true };
  return { type: null, bullish: false, bearish: false };
}

// ---------- Rejection / Wick ----------
function detectRejection(candles) {
  if (!candles || candles.length < 1) return { bullish: false, bearish: false, type: null };
  const last = candles[candles.length - 1];
  const body = Math.abs(getClose(last) - getOpen(last));
  const upperWick = getHigh(last) - Math.max(getOpen(last), getClose(last));
  const lowerWick = Math.min(getOpen(last), getClose(last)) - getLow(last);
  const bullish = lowerWick > body * 1.5 && lowerWick > upperWick;
  const bearish = upperWick > body * 1.5 && upperWick > lowerWick;
  return {
    bullish,
    bearish,
    type: bullish ? 'Bullish Rejection' : bearish ? 'Bearish Rejection' : null,
    upperWick,
    lowerWick,
    body,
  };
}

// ---------- Liquidity Sweep ----------
function detectSweep(candles) {
  if (!candles || candles.length < 5) return { swept: null, isSweep: false };
  const last = candles[candles.length - 1];
  const prevHigh = Math.max(...candles.slice(-10, -1).map(getHigh));
  const prevLow = Math.min(...candles.slice(-10, -1).map(getLow));
  const sweptHigh = getHigh(last) > prevHigh && getClose(last) < prevHigh;
  const sweptLow = getLow(last) < prevLow && getClose(last) > prevLow;
  if (sweptHigh) return { swept: 'Buy-side Liquidity Swept', isSweep: true, side: 'SELL', prevHigh, prevLow };
  if (sweptLow) return { swept: 'Sell-side Liquidity Swept', isSweep: true, side: 'BUY', prevHigh, prevLow };
  return { swept: null, isSweep: false, prevHigh, prevLow };
}

// ---------- Main — Used By analysis.js ----------
function analyzePriceAction(candles, opts = {}) {
  const structure = detectStructure(candles);
  const displacement = detectDisplacement(candles);
  const engulfing = detectEngulfing(candles);
  const rejection = detectRejection(candles);
  const sweep = detectSweep(candles);
  const volume = volumeConfirmation(candles);
  const session = sessionFilter(candles);
  const atr = getATR(candles, 14);

  // Sweep + Reversal = Sweep + Opposite Engulfing / Rejection
  const sweepReversal = {
    isReversal: sweep.isSweep && (engulfing.type || rejection.type),
    type: sweep.isSweep ? sweep.side : null,
    reason: !sweep.isSweep
      ? 'No sweep'
      : (engulfing.type || rejection.type)
        ? `Sweep + ${engulfing.type || rejection.type} — reversal confirmed`
        : 'Sweep but no reversal candle yet — wait',
  };

  // Gates for Gemini — now includes volume + session + ATR
  const gates = {
    bos: structure.bos || structure.choch,
    displacement: displacement.isDisplacement,
    displacementConfirmed: displacement.confirmed,
    sweepReversal: sweepReversal.isReversal,
    volumeConfirmed: volume.confirmed,
    sessionOk: session.isHighQuality,
    session: session.name,
    atr,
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
    // For Gemini slimHints — short, quota-friendly
    slimHints: {
      structure: `${structure.type} ${structure.direction}`,
      bos: structure.bos,
      choch: structure.choch,
      displacement: displacement.isDisplacement ? `Yes (${displacement.reason})` : 'No',
      displacementVolume: volume.confirmed ? `Volume ${volume.ratio}x — confirmed` : `Volume ${volume.ratio}x — weak`,
      sweep: sweep.swept || 'None',
      sweepReversal: sweepReversal.isReversal ? 'Yes' : 'No',
      engulfing: engulfing.type || 'None',
      rejection: rejection.type || 'None',
      session: `${session.name} (${session.weight}) — ${session.reason}`,
      atr: atr ? atr.toFixed(5) : '—',
    },
  };
}

module.exports = {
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
};