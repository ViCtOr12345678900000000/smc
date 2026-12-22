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

export function describeGeminiFailure(error, purpose = 'analysis', keys = []) {
  const message = String(error?.message || error || 'Unknown Gemini error');
  if (!isQuotaExhaustion(message)) return message;
  const scanner = purpose === 'scanner';
  const label = scanner ? 'SCANNER' : 'ANALYSIS';
  const vars = scanner
    ? 'GEMINI_API_KEY_SCANNER or GEMINI_API_KEYS_SCANNER'
    : 'GEMINI_API_KEY_ANALYSIS or GEMINI_API_KEYS_ANALYSIS';
  const configured = scanner
    ? Boolean(process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEYS_SCANNER)
    : Boolean(process.env.GEMINI_API_KEY_ANALYSIS || process.env.GEMINI_API_KEYS_ANALYSIS);
  const legacyOnly = !configured && Boolean(process.env.GEMINI_API_KEY);
  const suffixes = unique(keys).map(key => `…${String(key).slice(-6)}`);
  const keyInfo = suffixes.length ? ` Attempted key ending(s): ${suffixes.join(', ')}.` : '';
  const sharedNote = legacyOnly
    ? ' This request fell back to the shared GEMINI_API_KEY, so the same legacy key may affect both workloads; add a dedicated key for this purpose.'
    : '';
  return `[GEMINI ${label} QUOTA EXHAUSTED] The ${scanner ? 'automated scanner' : 'interactive/chart analysis'} Gemini key pool has reached its quota or rate limit. Change/replace ${vars} in Render > Environment, then redeploy/restart the backend. Other Gemini workload: ${scanner ? 'ANALYSIS (GEMINI_API_KEY_ANALYSIS / GEMINI_API_KEYS_ANALYSIS)' : 'SCANNER (GEMINI_API_KEY_SCANNER / GEMINI_API_KEYS_SCANNER)'}.${keyInfo}${sharedNote} Original error: ${message.slice(0, 500)}`;
}
