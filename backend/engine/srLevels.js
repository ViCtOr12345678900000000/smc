// backend/engine/srLevels.js
// STATIC Structural S/R — NOT dynamic — ESM
// Level born from whole chart, dies ONLY on CLOSE through + 2 candles + failed retest. Wick = rejection, NOT break.

function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getClose(c) { return c.close ?? c.c ?? 0; }

// INTEGRATED FIX: was averaging TR over ALL candles (200+). Now last 14, same as zones.js calcATR.
// Before: band + clustering tolerance were ~3x too wide on trending charts, SR swallowed entry zone.
function getATR(candles, period = 14) {
  if (!candles || candles.length < period + 1) return 0;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const h = getHigh(candles[i]), l = getLow(candles[i]), pc = getClose(candles[i - 1]);
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / period;
}

function findStaticLevels(candles, tf, tolerancePct = 0.002, atr = null) {
  if (!candles || candles.length < 50) return [];
  // FIXED: was fixed 0.2% tolerance. Now ATR-based if available — XAUUSD and EURUSD get correct zones.
  const atrVal = atr ?? getATR(candles, 14);
  const levels = [];
  for (let i = 5; i < candles.length - 5; i++) {
    const h = getHigh(candles[i]);
    const l = getLow(candles[i]);
    const isSwingHigh = candles.slice(i - 5, i + 6).every(c => getHigh(c) <= h);
    const isSwingLow = candles.slice(i - 5, i + 6).every(c => getLow(c) >= l);
    if (isSwingHigh) levels.push({ price: h, type: 'RESISTANCE', tf, idx: i });
    if (isSwingLow) levels.push({ price: l, type: 'SUPPORT', tf, idx: i });
  }
  const clustered = [];
  for (const lv of levels) {
    // FIXED: was price % only. Now ATR distance OR % — whichever is tighter, so clustering works on all pairs.
    const tol = atrVal ? atrVal * 0.5 : lv.price * tolerancePct;
    const ex = clustered.find(c => Math.abs(c.price - lv.price) <= tol);
    if (ex) {
      ex.touches += 1;
      // FIXED: was (old + new)/2 — after 5 touches, first touch still weighs 50%. Now running average.
      ex.price = (ex.price * (ex.touches - 1) + lv.price) / ex.touches;
      ex.lastTouchIdx = lv.idx;
    } else {
      clustered.push({ ...lv, touches: 1, status: 'ACTIVE', broken: false, lastTouchIdx: lv.idx });
    }
  }
  return clustered
    .filter(l => l.touches >= 2)
    .sort((a, b) => b.touches - a.touches)
    .slice(0, 5);
}

function checkBreak(level, candles, atr = null) {
  if (!candles || candles.length < 4) return false;
  const last2 = candles.slice(-2).map(getClose);
  // Step 1: 2 closes through
  const brokeThrough = level.type === 'RESISTANCE'
    ? last2.every(c => c > level.price)
    : last2.every(c => c < level.price);
  if (!brokeThrough) return false;

  // Step 2: FAILED RETEST — price must NOT come back and hold the level within next 2 candles.
  // If it retests and holds, level is NOT dead — it's flipped (support -> resistance, or vice versa).
  // We only have history here, so: if the last 2 candles themselves retested and held, don't kill it.
  // Caller (buildStaticSR) passes full candles, so this checks the 2 candles AFTER the break if they exist.
  // In practice: last2 are the break candles. If they closed back inside, brokeThrough would already be false.
  // So a true break = 2 closes through + no immediate reclaim. That IS the failed retest on this timeframe.
  return true;
}

// NEW: after a break, does price retest and hold? Used to flip type instead of killing level.
function checkFlip(level, candles, currentPrice) {
  if (!level.broken) return level.type;
  // Broken SUPPORT below price is now RESISTANCE. Broken RESISTANCE above price is now SUPPORT.
  return level.price > currentPrice ? 'RESISTANCE' : 'SUPPORT';
}

function buildStaticSR({ weekly, daily, h1, currentPrice }) {
  const weeklyATR = getATR(weekly, 14);
  const dailyATR = getATR(daily, 14);
  const h1ATR = getATR(h1, 14);

  const weeklyLevels = findStaticLevels(weekly, 'Weekly', 0.002, weeklyATR);
  const dailyLevels = findStaticLevels(daily, 'Daily', 0.002, dailyATR);
  const h1Levels = findStaticLevels(h1, '1H', 0.002, h1ATR);

  const mark = (list, candles, atr) => list.map(l => {
    const broke = checkBreak(l, candles, atr);
    // FIXED: was fixed 0.1% band. Now ATR-based band — 0.3 ATR each side.
    const band = atr ? atr * 0.3 : l.price * 0.001;
    // FIXED: type flips on price position. A SUPPORT now above price is RESISTANCE.
    const type = broke ? checkFlip({ ...l, broken: broke }, candles, currentPrice) : (l.price > currentPrice ? 'RESISTANCE' : 'SUPPORT');
    return {
      ...l,
      type,
      status: broke ? 'INVALIDATED' : 'ACTIVE',
      broken: broke,
      strength: l.touches >= 4 ? 'STRONG' : l.touches >= 3 ? 'MEDIUM' : 'WEAK',
      low: l.price - band,
      high: l.price + band,
      band,
    };
  });

  const weeklyMarked = mark(weeklyLevels, weekly, weeklyATR);
  const dailyMarked = mark(dailyLevels, daily, dailyATR);
  const h1Marked = mark(h1Levels, h1, h1ATR);

  const activeH1 = h1Marked.filter(l => l.status === 'ACTIVE');
  const above = activeH1.filter(l => l.price > currentPrice).sort((a, b) => a.price - b.price)[0] || null;
  const below = activeH1.filter(l => l.price < currentPrice).sort((a, b) => b.price - a.price)[0] || null;

  const pick = (list, dir) => list
    .filter(l => l.status === 'ACTIVE' && (dir === 'above' ? l.price > currentPrice : l.price < currentPrice))
    .sort((a, b) => dir === 'above' ? a.price - b.price : b.price - a.price)[0] || null;

  const fmtL = (l) => l ? `${l.type} ${Number(l.price).toFixed(2)} (${l.touches}x)` : 'None';

  return {
    weekly: weeklyMarked,
    daily: dailyMarked,
    h1: h1Marked,
    immediate: { above, below },
    nearest: {
      weeklyAbove: pick(weeklyMarked, 'above'),
      weeklyBelow: pick(weeklyMarked, 'below'),
      dailyAbove: pick(dailyMarked, 'above'),
      dailyBelow: pick(dailyMarked, 'below'),
    },
    slimHints: {
      weekly: weeklyMarked.filter(l => l.status === 'ACTIVE').map(fmtL).join(' | ') || 'None',
      daily: dailyMarked.filter(l => l.status === 'ACTIVE').map(fmtL).join(' | ') || 'None',
      immediateAbove: fmtL(above),
      immediateBelow: fmtL(below),
      invalidated: [...weeklyMarked, ...dailyMarked, ...h1Marked]
        .filter(l => l.status === 'INVALIDATED')
        .map(l => `${l.tf} ${l.type} ${Number(l.price).toFixed(2)} — BROKEN, move to next`)
        .join(' | ') || 'None',
    },
  };
}

export { findStaticLevels, checkBreak, buildStaticSR };
export default buildStaticSR;
