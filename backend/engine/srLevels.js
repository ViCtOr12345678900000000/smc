// backend/engine/srLevels.js
// STATIC Structural S/R — NOT dynamic
// Level is born from whole chart history, dies only on break + retest

function getHigh(c) { return c.high ?? c.h ?? 0; }
function getLow(c) { return c.low ?? c.l ?? 0; }
function getClose(c) { return c.close ?? c.c ?? 0; }

// Find swing highs / lows that held 3+ times
function findStaticLevels(candles, tf, tolerancePct = 0.002) {
  if (!candles || candles.length < 50) return [];
  const levels = [];
  // Use swing points: high higher than 5 before + 5 after
  for (let i = 5; i < candles.length - 5; i++) {
    const h = getHigh(candles[i]);
    const l = getLow(candles[i]);
    const isSwingHigh = candles.slice(i - 5, i + 6).every(c => getHigh(c) <= h);
    const isSwingLow = candles.slice(i - 5, i + 6).every(c => getLow(c) >= l);
    if (isSwingHigh) levels.push({ price: h, type: 'RESISTANCE', tf, idx: i });
    if (isSwingLow) levels.push({ price: l, type: 'SUPPORT', tf, idx: i });
  }
  // Cluster: levels within tolerance = same level, count touches
  const clustered = [];
  for (const lv of levels) {
    const existing = clustered.find(c => Math.abs(c.price - lv.price) / c.price < tolerancePct);
    if (existing) {
      existing.touches += 1;
      existing.price = (existing.price + lv.price) / 2;
    } else {
      clustered.push({ ...lv, touches: 1, status: 'ACTIVE', broken: false });
    }
  }
  // Only keep levels touched 2+ times = real structure
  return clustered
    .filter(l => l.touches >= 2)
    .sort((a, b) => b.touches - a.touches)
    .slice(0, 5);
}

function checkBreak(level, candles, price) {
  // Level breaks only on CLOSE through + price stays beyond for 2 candles
  // Not on wick. Wick = rejection, not break.
  const last2 = candles.slice(-2).map(getClose);
  if (level.type === 'RESISTANCE') {
    const broke = last2.every(c => c > level.price);
    return broke;
  }
  if (level.type === 'SUPPORT') {
    const broke = last2.every(c => c < level.price);
    return broke;
  }
  return false;
}

function buildStaticSR({ weekly, daily, h1, currentPrice }) {
  const weeklyLevels = findStaticLevels(weekly, 'Weekly');
  const dailyLevels = findStaticLevels(daily, 'Daily');
  const h1Levels = findStaticLevels(h1, '1H');

  // Mark broken levels as INVALIDATED, move to next
  const mark = (list, candles) => list.map(l => {
    const broke = checkBreak(l, candles, currentPrice);
    return {
      ...l,
      status: broke ? 'INVALIDATED' : 'ACTIVE',
      broken: broke,
      strength: l.touches >= 4 ? 'STRONG' : l.touches >= 3 ? 'MEDIUM' : 'WEAK',
    };
  });

  const weeklyMarked = mark(weeklyLevels, weekly);
  const dailyMarked = mark(dailyLevels, daily);
  const h1Marked = mark(h1Levels, h1);

  // Immediate = nearest ACTIVE 1H above + below price
  const activeH1 = h1Marked.filter(l => l.status === 'ACTIVE');
  const above = activeH1.filter(l => l.price > currentPrice).sort((a, b) => a.price - b.price)[0] || null;
  const below = activeH1.filter(l => l.price < currentPrice).sort((a, b) => b.price - a.price)[0] || null;

  // Nearest Weekly / Daily active
  const nearestWeeklyAbove = weeklyMarked.filter(l => l.status === 'ACTIVE' && l.price > currentPrice).sort((a, b) => a.price - b.price)[0] || null;
  const nearestWeeklyBelow = weeklyMarked.filter(l => l.status === 'ACTIVE' && l.price < currentPrice).sort((a, b) => b.price - a.price)[0] || null;
  const nearestDailyAbove = dailyMarked.filter(l => l.status === 'ACTIVE' && l.price > currentPrice).sort((a, b) => a.price - b.price)[0] || null;
  const nearestDailyBelow = dailyMarked.filter(l => l.status === 'ACTIVE' && l.price < currentPrice).sort((a, b) => b.price - a.price)[0] || null;

  return {
    weekly: weeklyMarked,
    daily: dailyMarked,
    h1: h1Marked,
    immediate: { above, below },
    nearest: {
      weeklyAbove: nearestWeeklyAbove,
      weeklyBelow: nearestWeeklyBelow,
      dailyAbove: nearestDailyAbove,
      dailyBelow: nearestDailyBelow,
    },
    // For Gemini prompt — short, no dynamic noise
    slimHints: {
      weekly: weeklyMarked.filter(l => l.status === 'ACTIVE').map(l => `${l.type} ${l.price.toFixed(2)} (${l.touches}x)`).join(' | ') || 'None',
      daily: dailyMarked.filter(l => l.status === 'ACTIVE').map(l => `${l.type} ${l.price.toFixed(2)} (${l.touches}x)`).join(' | ') || 'None',
      immediateAbove: above ? `${above.type} ${above.price.toFixed(2)} (${above.touches}x)` : 'None',
      immediateBelow: below ? `${below.type} ${below.price.toFixed(2)} (${below.touches}x)` : 'None',
      invalidated: [...weeklyMarked, ...dailyMarked, ...h1Marked].filter(l => l.status === 'INVALIDATED').map(l => `${l.tf} ${l.type} ${l.price.toFixed(2)} — BROKEN, move to next`).join(' | ') || 'None',
    },
  };
}

module.exports = { findStaticLevels, buildStaticSR, checkBreak };