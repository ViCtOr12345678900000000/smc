/**
 * Offline probability calibration utilities. Only resolved, independently tracked
 * trades should be supplied. Do not call these outputs a live probability until
 * sample-size and out-of-sample validation requirements have been met.
 */
function wilsonInterval(wins, total, z = 1.96) {
  if (!total) return { low: null, high: null };
  const p = wins / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / total) + (z2 / (4 * total * total))) / denominator;
  return { low: Math.max(0, centre - margin), high: Math.min(1, centre + margin) };
}

export function evaluateProbabilityCalibration(observations = [], { minSamples = 100, bins = 10 } = {}) {
  const valid = observations.filter(row => Number.isFinite(Number(row.predictedProbability)) && Number(row.predictedProbability) >= 0 && Number(row.predictedProbability) <= 1 && (row.outcome === true || row.outcome === false));
  if (!valid.length) return { available: false, reason: 'No resolved observations with valid predicted probabilities', sampleSize: 0, bins: [], brierScore: null };
  const brierScore = valid.reduce((sum, row) => sum + (Number(row.predictedProbability) - (row.outcome ? 1 : 0)) ** 2, 0) / valid.length;
  const groups = Array.from({ length: Math.max(2, Math.min(20, bins)) }, (_, index) => ({ index, count: 0, wins: 0, predictedTotal: 0 }));
  for (const row of valid) {
    const p = Number(row.predictedProbability);
    const index = Math.min(groups.length - 1, Math.floor(p * groups.length));
    groups[index].count++;
    groups[index].wins += row.outcome ? 1 : 0;
    groups[index].predictedTotal += p;
  }
  const calibrationBins = groups.filter(group => group.count).map(group => {
    const interval = wilsonInterval(group.wins, group.count);
    return { range: [group.index / groups.length, (group.index + 1) / groups.length], count: group.count, observedWinRate: group.wins / group.count, meanPredicted: group.predictedTotal / group.count, confidence95: interval };
  });
  return { available: valid.length >= minSamples, reason: valid.length >= minSamples ? null : `Insufficient sample: ${valid.length}/${minSamples} resolved observations`, sampleSize: valid.length, brierScore: Number(brierScore.toFixed(5)), bins: calibrationBins, minSamples };
}

/**
 * Stratified calibration prevents a healthy aggregate score from hiding weak
 * setup families or regimes. Results remain research-only until independently
 * validated on a chronological holdout set.
 */
export function evaluateStratifiedCalibration(observations = [], options = {}) {
  const minSamples = Math.max(20, Number(options.minSamples ?? 50));
  const valid = observations.filter(row =>
    Number.isFinite(Number(row.predictedProbability)) && Number(row.predictedProbability) >= 0 && Number(row.predictedProbability) <= 1 &&
    (row.outcome === true || row.outcome === false) && row.resolved !== false && row.isOutOfSample !== false
  );
  const groupBy = (key) => {
    const groups = new Map();
    for (const row of valid) {
      const label = String(row[key] ?? 'UNCLASSIFIED').trim().toUpperCase() || 'UNCLASSIFIED';
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(row);
    }
    return [...groups.entries()].map(([label, rows]) => {
      const report = evaluateProbabilityCalibration(rows, { minSamples, bins: options.bins ?? 10 });
      return { label, ...report, eligibleForCalibration: report.available && rows.every(r => r.isOutOfSample === true) };
    }).sort((a,b) => b.sampleSize-a.sampleSize);
  };
  return {
    available: valid.length >= minSamples,
    sampleSize: valid.length,
    minSamples,
    scope: 'RESOLVED_OUTCOME_OBSERVATIONS_ONLY',
    bySetupFamily: groupBy('setupFamily'),
    byMarketRegime: groupBy('marketRegime'),
    warning: 'Subgroup rates are descriptive. Do not convert them into live trade probabilities unless each subgroup has sufficient chronological out-of-sample observations and execution costs are included.',
  };
}

/** Returns a historical observed rate only when a caller explicitly supplies a
 * sufficiently large, out-of-sample subgroup. Never falls back to a model score. */
export function getValidatedHistoricalRate(observations = [], { setupFamily, marketRegime, minSamples = 50 } = {}) {
  const rows = observations.filter(row => row?.isOutOfSample === true && row?.resolved === true &&
    row.outcome !== null && row.outcome !== undefined &&
    String(row.setupFamily ?? '').toUpperCase() === String(setupFamily ?? '').toUpperCase() &&
    String(row.marketRegime ?? '').toUpperCase() === String(marketRegime ?? '').toUpperCase());
  if (rows.length < minSamples) return { available: false, rate: null, sampleSize: rows.length, required: minSamples, reason: 'Insufficient out-of-sample subgroup sample.' };
  const wins = rows.filter(row => row.outcome === true).length;
  const interval = wilsonInterval(wins, rows.length);
  return { available: true, rate: wins / rows.length, wins, losses: rows.length-wins, sampleSize: rows.length, confidence95: interval, source: 'HISTORICAL_OUT_OF_SAMPLE_OBSERVED_RATE' };
}
