/**
 * Shared gate for confirmed Gemini trade alerts. Used by every Gemini publish path
 * (analysis route, scanner, confirmed-publication gate) so no path can skip it.
 */

// Returns the reason a CONFIRMED signal must not be published, or null if it may be published.
// Same rule as the structural gate: a setup with structural failures or a probability under 50% is TESTING, never CONFIRMED.
export function confirmedSetupBlockReason(signal) {
  const probability = Number(signal?.probability);
  const failures = Array.isArray(signal?.structuralFailures) ? signal.structuralFailures.length : 0;
  if (failures > 0) return `${failures} structural failure(s)`;
  if (Number.isFinite(probability) && probability < 50) return `probability ${probability}% is under 50%`;
  return null;
}

export async function publishConfirmedGeminiSignal(signal, publish) {
  const status = String(signal?.validatedStatus || signal?.status || '').toUpperCase();
  if (status !== 'CONFIRMED') return false;
  const reason = confirmedSetupBlockReason(signal);
  if (reason) {
    console.warn(`[GEMINI CONFIRM BLOCKED] ${signal?.symbol || 'UNKNOWN'} ${signal?.side || ''}: ${reason}; not published as CONFIRMED`);
    return false;
  }
  if (typeof publish !== 'function') throw new Error('Shared confirmed-signal publisher is unavailable');
  return publish(signal);
}
