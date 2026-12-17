import { timeframeMs, filterCompletedCandles } from '../timeframes.js';
import { normalizeCandles, assessCandleSeries } from '../../core/candles.js';

const DEFAULT_MAX_AGE_INTERVALS = 2;

/** Build a common as-of view from completed candles only. This does not treat a higher-TF
 * candle as current until its close time has passed. */
export function synchronizeTimeframes(input, { now = Date.now(), maxAgeIntervals = DEFAULT_MAX_AGE_INTERVALS, requiredTimeframes = [] } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('TIMEFRAME_SNAPSHOTS_MUST_BE_AN_OBJECT');
  const timeframes = Object.keys(input);
  if (!timeframes.length) throw new Error('NO_TIMEFRAMES_PROVIDED');
  const frames = {};
  const issues = [];
  for (const timeframe of timeframes) {
    const intervalMs = timeframeMs(timeframe);
    const snapshot = input[timeframe] ?? {};
    const rawCandles = Array.isArray(snapshot) ? snapshot : snapshot.candles;
    const normalized = normalizeCandles(rawCandles ?? []);
    const completed = filterCompletedCandles(normalized, timeframe, now);
    const latest = completed.at(-1) ?? null;
    const ageMs = latest ? now - (latest.time + intervalMs) : null;
    const freshnessLimitMs = intervalMs * maxAgeIntervals;
    const seriesHealth = assessCandleSeries(completed, { expectedIntervalMs: intervalMs, now, maxAgeMs: freshnessLimitMs + intervalMs });
    const frameIssues = [...seriesHealth.issues];
    if (!latest) frameIssues.push('NO_COMPLETED_CANDLE');
    if (ageMs !== null && ageMs > freshnessLimitMs) frameIssues.push('TIMEFRAME_STALE');
    if (snapshot?.publicationAllowed === false) frameIssues.push('SOURCE_PUBLICATION_BLOCKED');
    if (snapshot?.feed?.healthy === false) frameIssues.push('SOURCE_FEED_UNHEALTHY');
    frames[timeframe] = {
      timeframe, intervalMs, candleCount: completed.length,
      latestOpenTime: latest?.time ?? null,
      latestCloseTime: latest ? latest.time + intervalMs : null,
      ageMs, freshnessLimitMs,
      healthy: frameIssues.length === 0,
      issues: [...new Set(frameIssues)],
      latestCandle: latest,
    };
    if (frameIssues.length) issues.push(...frameIssues.map(code => `${timeframe}:${code}`));
  }
  const missingRequired = requiredTimeframes.filter(tf => !frames[tf]);
  for (const tf of missingRequired) issues.push(`${tf}:REQUIRED_TIMEFRAME_MISSING`);
  const closeTimes = Object.values(frames).map(f => f.latestCloseTime).filter(Number.isFinite);
  const asOf = closeTimes.length ? Math.min(...closeTimes) : null;
  const healthy = issues.length === 0 && Object.values(frames).every(f => f.healthy);
  return {
    synchronized: healthy,
    publicationAllowed: healthy,
    asOf,
    generatedAt: now,
    timeframes: frames,
    missingRequiredTimeframes: missingRequired,
    issues: [...new Set(issues)],
    policy: 'COMPLETED_CANDLES_ONLY_ALL_REQUIRED_TIMEFRAMES_FRESH_AND_HEALTHY',
  };
}
