// backend/engine/srLevels.js
// STATIC Structural S/R — NOT dynamic — ESM
// Level born from whole chart, dies ONLY on CLOSE through + 2 candles + failed retest. Wick = rejection, NOT break.

function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getClose(c) { return c.close ?? c.c ?? 0; }

function findStaticLevels(candles, tf, tolerancePct = 0.002) {
  if (!candles || candles.length < 50) return [];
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
    const ex = clustered.find(c => Math.abs(c.price - lv.price) / c.price < tolerancePct);
    if (ex) {
      ex.touches += 1;
      ex.price = (ex.price + lv.price) / 2;
    } else {
      clustered.push({ ...lv, touches: 1, status: 'ACTIVE', broken: false });
    }
  }
  return clustered
    .filter(l => l.touches >= 2)
    .sort((a, b) => b.touches - a.touches)
    .slice(0, 5);
}

function checkBreak(level, candles) {
  const last2 = candles.slice(-2).map(getClose);
  if (level.type === 'RESISTANCE') return last2.every(c => c > level.price);
  if (level.type === 'SUPPORT') return last2.every(c => c < level.price);
  return false;
}

function buildStaticSR({ weekly, daily, h1, currentPrice }) {
  const weeklyLevels = findStaticLevels(weekly, 'Weekly');
  const dailyLevels = findStaticLevels(daily, 'Daily');
  const h1Levels = findStaticLevels(h1, '1H');

  const mark = (list, candles) => list.map(l => {
    const broke = checkBreak(l, candles);
    return {
      ...l,
      status: broke ? 'INVALIDATED' : 'ACTIVE',
      broken: broke,
      strength: l.touches >= 4 ? 'STRONG' : l.touches >= 3 ? 'MEDIUM' : 'WEAK',
      low: l.price * (1 - 0.001),
      high: l.price * (1 + 0.001),
    };
  });

  const weeklyMarked = mark(weeklyLevels, weekly);
  const dailyMarked = mark(dailyLevels, daily);
  const h1Marked = mark(h1Levels, h1);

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

// ===== ESM EXPORT — THIS WAS THE FIX =====
// Old file was: module.exports = { buildStaticSR } -> Render ESM import fails
// New file is: export { buildStaticSR } -> matches `import { buildStaticSR }` in analysis.js
export { findStaticLevels, checkBreak, buildStaticSR };
export default buildStaticSR;