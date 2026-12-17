const workloads = new Map();
export function recordGeminiAttempt({ purpose = 'analysis', model = null, ok = false, error = null, durationMs = null } = {}) {
  const key = purpose === 'scanner' ? 'scanner' : 'analysis';
  const previous = workloads.get(key) || {};
  const now = new Date().toISOString();
  workloads.set(key, {
    status: ok ? 'ONLINE' : 'OFFLINE', model: model || previous.model || null,
    checkedAt: now, lastSuccessAt: ok ? now : previous.lastSuccessAt || null,
    lastError: ok ? null : String(error?.message || error || 'Unknown Gemini error').slice(0, 700),
    durationMs: Number.isFinite(Number(durationMs)) ? Number(durationMs) : null,
  });
}
export function getGeminiRuntimeStatus() {
  const analysis = workloads.get('analysis') || { status: 'UNKNOWN', checkedAt: null, lastSuccessAt: null, lastError: null, model: null };
  const scanner = workloads.get('scanner') || { status: 'UNKNOWN', checkedAt: null, lastSuccessAt: null, lastError: null, model: null };
  const known = [analysis, scanner].filter(x => x.status !== 'UNKNOWN');
  const status = known.length === 0 ? 'UNKNOWN' : known.some(x => x.status === 'ONLINE') && known.some(x => x.status === 'OFFLINE') ? 'PARTIAL' : known.some(x => x.status === 'ONLINE') ? 'ONLINE' : 'OFFLINE';
  return { status, checkedAt: [analysis.checkedAt, scanner.checkedAt].filter(Boolean).sort().at(-1) || null, analysis, scanner, note: 'Status reflects the latest actual request for each workload; UNKNOWN means no request has been made since this backend started.' };
}
