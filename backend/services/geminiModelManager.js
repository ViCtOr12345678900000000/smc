/** Purpose-aware Gemini model/key routing for generateContent workloads.
 * Live/audio models are intentionally excluded: they use a different API surface.
 */
const DEFAULT_MODELS = Object.freeze({
  scanner: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  analysis: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
});

function split(value) {
  return String(value || '').split(',').map(v => v.trim()).filter(Boolean);
}
function unique(values) {
  return [...new Set(values.map(v => String(v || '').trim()).filter(Boolean))];
}

export function geminiModelsFor(purpose = 'analysis', preferred = '') {
  const scanner = purpose === 'scanner';
  const configured = scanner
    ? split(process.env.GEMINI_MODELS_SCANNER)
    : split(process.env.GEMINI_MODELS_ANALYSIS || process.env.GEMINI_MODELS);
  const legacyPreferred = scanner ? process.env.GEMINI_MODEL_SCANNER : process.env.GEMINI_MODEL_ANALYSIS || process.env.GEMINI_MODEL;
  const defaults = scanner ? DEFAULT_MODELS.scanner : DEFAULT_MODELS.analysis;
  return unique([preferred, legacyPreferred, ...configured, ...defaults]);
}

export function geminiKeysFor(purpose = 'analysis', explicitKey = '') {
  if (explicitKey) return [explicitKey];
  const scanner = purpose === 'scanner';
  const list = scanner
    ? split(process.env.GEMINI_API_KEYS_SCANNER)
    : split(process.env.GEMINI_API_KEYS_ANALYSIS);
  const dedicated = scanner
    ? process.env.GEMINI_API_KEY_SCANNER
    : process.env.GEMINI_API_KEY_ANALYSIS || process.env.GEMINI_API_KEY_SIGNALS;
  const legacy = process.env.GEMINI_API_KEY;
  return unique([...list, dedicated, legacy]);
}

export function geminiRoutingConfig(purpose = 'analysis', options = {}) {
  return {
    purpose,
    models: geminiModelsFor(purpose, options.model),
    keys: geminiKeysFor(purpose, options.geminiKey),
    maxAttemptsPerKey: purpose === 'scanner' ? 1 : 1,
  };
}

export function isQuotaExhaustion(message) {
  const m = String(message || '').toLowerCase();
  return /\b429\b|quota|resource exhausted|rate.?limit|exceeded/.test(m);
}
