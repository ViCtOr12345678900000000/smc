const ENGINE_INSTITUTIONAL = [
  ['htfAlignment', 'HTF alignment', 3],
  ['regimeSuitability', 'Regime suitability', 2],
  ['structure', 'Structure', 2],
  ['liquiditySweep', 'Liquidity sweep', 2],
  ['zoneQuality', 'Zone quality', 2],
  ['fvgConfluence', 'FVG confluence', 2],
  ['displacement', 'Displacement', 2],
  ['entryConfirmation', 'Entry confirmation', 2],
  ['targetSpace', 'Target space', 1],
  ['riskReward', 'Risk/reward', 2],
];

// Compatibility for legacy scoreSetup() Engine payloads and Gemini's independent rubric.
const LEGACY = [
  ['htfContext', 'HTF context', 2],
  ['srLocation', 'S/R location', 2],
  ['structure', 'Structure', 2],
  ['liquidity', 'Liquidity', 2],
  ['obFvg', 'OB/FVG', 2],
  ['displacement', 'Displacement', 2],
  ['candleConfirmation', 'Candle confirmation', 2],
  ['ltfConfirmation', 'LTF confirmation', 2],
  ['targetSpace', 'Target space', 2],
  ['rrQuality', 'Risk/reward', 2],
];

const INSTITUTIONAL_ONLY_KEYS = [
  'htfAlignment', 'regimeSuitability', 'liquiditySweep', 'zoneQuality',
  'fvgConfluence', 'entryConfirmation', 'riskReward',
];
const LEGACY_ONLY_KEYS = [
  'htfContext', 'srLocation', 'liquidity', 'obFvg',
  'candleConfirmation', 'ltfConfirmation', 'rrQuality',
];
const owns = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function selectDefinitions(breakdown, owner) {
  if (owner === 'GEMINI') {
    // Gemini uses the same shared institutional rubric as the Engine. Legacy keys are rejected, never displayed.
    return LEGACY_ONLY_KEYS.some(key => owns(breakdown, key)) ? null : ENGINE_INSTITUTIONAL;
  }
  // A unique legacy key is authoritative. Otherwise, an Engine payload containing
  // shared keys only (structure/displacement/targetSpace) is treated as a partial
  // institutional payload, not silently rendered with legacy maxima.
  if (LEGACY_ONLY_KEYS.some(key => owns(breakdown, key))) return LEGACY;
  if (INSTITUTIONAL_ONLY_KEYS.some(key => owns(breakdown, key))) return ENGINE_INSTITUTIONAL;
  if (['structure', 'displacement', 'targetSpace'].some(key => owns(breakdown, key))) {
    return ENGINE_INSTITUTIONAL;
  }
  return null;
}

export function getScoreBreakdownView(breakdown, system = 'ENGINE') {
  if (!breakdown || typeof breakdown !== 'object' || Array.isArray(breakdown)) return null;
  const owner = String(system || '').toUpperCase();
  if (owner !== 'ENGINE' && owner !== 'GEMINI') return null;

  const definitions = selectDefinitions(breakdown, owner);
  if (!definitions) return null;

  const rows = [];
  for (const [key, label, max] of definitions) {
    if (!owns(breakdown, key) || breakdown[key] == null) {
      rows.push({ key, label, value: 0, max });
      continue;
    }
    const raw = breakdown[key];
    // Breakdown evidence is a strict numeric contract. Do not coerce booleans,
    // strings, NaN, infinities, fractions, negatives, or over-maximum values.
    if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0 || raw > max) {
      return null;
    }
    rows.push({ key, label, value: raw, max });
  }

  return {
    rows,
    total: rows.reduce((sum, row) => sum + row.value, 0),
    max: rows.reduce((sum, row) => sum + row.max, 0),
  };
}
