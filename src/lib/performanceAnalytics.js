// Professional performance analytics computed from R-multiples.
// Pure functions with no React imports so they can be unit-tested with `node --test`.
// Inputs are normalised trade rows: { result, pnlR, date (Date|null), symbol }.
// Conventions match tradeStats.js: cancelled trades are excluded by the caller,
// BE trades count toward R totals and expectancy but not win rate, and BE neither
// extends nor breaks a win/loss streak.
import { computeTradeStats } from './tradeStats.js';

const CLOSED = ['WIN', 'LOSS', 'BE'];
const finite = v => Number.isFinite(v);
const r2 = v => (finite(v) ? +v.toFixed(2) : null);

export const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);

// Sample standard deviation (n - 1 denominator).
export const sampleStdev = a => {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
};

export const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// Closed trades only, oldest first. Every closed-trade statistic is built on this list.
export function closedChronological(trades) {
  return (trades || [])
    .map(t => ({ ...t, result: String(t?.result || '').toUpperCase(), pnlR: Number(t?.pnlR) || 0 }))
    .filter(t => CLOSED.includes(t.result))
    .sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
}

// Longest run of `target` results. BE is skipped: it neither extends nor breaks a run.
function longestRun(closed, target) {
  const opposite = target === 'WIN' ? 'LOSS' : 'WIN';
  let run = 0;
  let best = 0;
  for (const t of closed) {
    if (t.result === target) { run += 1; best = Math.max(best, run); }
    else if (t.result === opposite) run = 0;
  }
  return best;
}

// Per-trade risk and quality metrics on closed trades.
export function riskMetrics(closed) {
  const r = closed.map(t => t.pnlR);
  const n = r.length;
  const wins = closed.filter(t => t.result === 'WIN').map(t => t.pnlR);
  const losses = closed.filter(t => t.result === 'LOSS').map(t => t.pnlR);
  const expectancy = mean(r);
  const sd = sampleStdev(r);
  const avgWin = mean(wins);
  const avgLoss = mean(losses);
  const decided = wins.length + losses.length;
  const winRate = decided ? wins.length / decided : null;
  const payoff = avgWin !== null && avgLoss !== null && avgLoss < 0 ? avgWin / Math.abs(avgLoss) : null;
  // Kelly fraction: W - (1 - W) / payoff. Shown as a reference only, never as position sizing advice.
  const kelly = winRate !== null && payoff ? winRate - (1 - winRate) / payoff : null;
  const hasSpread = n >= 2 && sd > 0;
  return {
    n,
    expectancy: r2(expectancy),
    median: r2(median(r)),
    stdev: r2(sd),
    // Van Tharp System Quality Number: sqrt(N) × mean R ÷ stdev of R.
    sqn: hasSpread ? r2(Math.sqrt(n) * expectancy / sd) : null,
    sharpePerTrade: hasSpread ? r2(expectancy / sd) : null,
    payoff: r2(payoff),
    kellyPct: kelly === null ? null : r2(kelly * 100),
    avgWin: r2(avgWin),
    avgLoss: r2(avgLoss),
    largestWin: n ? r2(Math.max(...r)) : null,
    largestLoss: n ? r2(Math.min(...r)) : null,
    maxConsecLosses: longestRun(closed, 'LOSS'),
    maxConsecWins: longestRun(closed, 'WIN'),
  };
}

// Van Tharp SQN bands.
export function sqnRating(sqn) {
  if (!finite(sqn)) return '—';
  if (sqn < 1.6) return 'Poor';
  if (sqn < 2.0) return 'Below average';
  if (sqn < 2.5) return 'Average';
  if (sqn < 3.0) return 'Good';
  if (sqn < 5.1) return 'Excellent';
  if (sqn < 7.0) return 'Superb';
  return 'Holy grail';
}

// Cumulative R, running peak and drawdown (<= 0) for each closed trade in close order.
export function equityAndDrawdown(closed) {
  let cum = 0;
  let peak = 0;
  return closed.map((t, i) => {
    cum = +(cum + t.pnlR).toFixed(2);
    peak = Math.max(peak, cum);
    return {
      n: i + 1,
      cumR: cum,
      ddR: +(cum - peak).toFixed(2),
      symbol: t.symbol,
      result: t.result,
      when: t.date || null,
    };
  });
}

// Summary of the underwater curve: deepest point and longest stretch spent below a prior peak.
export function drawdownSummary(series) {
  let longest = 0;
  let run = 0;
  let maxDD = 0;
  for (const p of series) {
    if (p.ddR < 0) { run += 1; longest = Math.max(longest, run); }
    else run = 0;
    maxDD = Math.min(maxDD, p.ddR);
  }
  const underwaterNow = series.length ? series[series.length - 1].ddR < 0 : false;
  return { maxDD: r2(maxDD), longestTrades: longest, underwaterNow };
}

// Rolling mean R over a fixed window of closed trades. Starts once the window is full.
export function rollingExpectancy(closed, window = 20) {
  const out = [];
  for (let end = window; end <= closed.length; end += 1) {
    const slice = closed.slice(end - window, end).map(t => t.pnlR);
    out.push({ n: end, exp: r2(mean(slice)) });
  }
  return out;
}

// Histogram of R-multiples in fixed-width bins. Empty bins between the extremes are kept
// so the shape of the distribution is not distorted.
export function rDistribution(closed, step = 0.5) {
  if (!closed.length) return [];
  const counts = new Map();
  let minIdx = Infinity;
  let maxIdx = -Infinity;
  for (const t of closed) {
    const idx = Math.floor(t.pnlR / step);
    counts.set(idx, (counts.get(idx) || 0) + 1);
    minIdx = Math.min(minIdx, idx);
    maxIdx = Math.max(maxIdx, idx);
  }
  const bins = [];
  for (let idx = minIdx; idx <= maxIdx; idx += 1) {
    const lo = +(idx * step).toFixed(2);
    bins.push({
      lo,
      hi: +(lo + step).toFixed(2),
      count: counts.get(idx) || 0,
      label: `${lo > 0 ? '+' : ''}${lo.toFixed(1)}`,
    });
  }
  return bins;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Performance by the weekday each trade was opened. Only weekdays with trades are returned.
export function byWeekday(trades) {
  const buckets = WEEKDAYS.map(label => []);
  for (const t of trades) {
    if (!t.date) continue;
    buckets[(t.date.getDay() + 6) % 7].push(t);
  }
  return WEEKDAYS.map((label, i) => ({ label, ...computeTradeStats(buckets[i]) }))
    .filter(row => row.signals > 0);
}

const monthKeyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabelOf = key => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
};

// One row per calendar month that has a dated trade, oldest first, with a running total.
export function monthlyStats(trades) {
  const groups = new Map();
  for (const t of trades) {
    if (!t.date) continue;
    const key = monthKeyOf(t.date);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  let cum = 0;
  return [...groups.keys()].sort().map(key => {
    const s = computeTradeStats(groups.get(key));
    cum = +(cum + s.netR).toFixed(2);
    return { key, label: monthLabelOf(key), ...s, cumR: cum };
  });
}

// Week-level consistency. `weeks` is the array of weekly rows with { closed, netR }.
export function weeklyConsistency(weeks) {
  const nets = weeks.filter(w => w.closed > 0).map(w => w.netR);
  const m = mean(nets);
  const sd = sampleStdev(nets);
  let longestLosing = 0;
  let run = 0;
  for (const v of nets) {
    if (v < 0) { run += 1; longestLosing = Math.max(longestLosing, run); }
    else if (v > 0) run = 0;
  }
  return {
    weeks: nets.length,
    mean: r2(m),
    stdev: r2(sd),
    // Annualised Sharpe-style ratio on weekly net R. Only meaningful with a few weeks of history.
    sharpeAnnual: nets.length >= 4 && sd > 0 ? r2(m / sd * Math.sqrt(52)) : null,
    longestLosingWeeks: longestLosing,
  };
}

// How much weight the statistics can carry, based on the closed-trade count.
export function sampleConfidence(n) {
  if (n < 30) return { level: 'Low', tone: 'amber', note: `${n} closed trades. Below 30, so these statistics are indicative only.` };
  if (n < 100) return { level: 'Moderate', tone: 'blue', note: `${n} closed trades. Useful for direction, but results can still swing with a few trades.` };
  return { level: 'High', tone: 'green', note: `${n} closed trades. Sample size is large enough for the statistics to be meaningful.` };
}
