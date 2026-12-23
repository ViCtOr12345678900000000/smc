/** Shared Express-route publication gate for confirmed Gemini trade alerts. */
export async function publishConfirmedGeminiSignal(signal, publish) {
  const status = String(signal?.validatedStatus || signal?.status || '').toUpperCase();
  if (status !== 'CONFIRMED') return false;
  // Same rule as the structural gate: a setup with structural failures or a probability under 50% is TESTING, never CONFIRMED.
  const probability = Number(signal?.probability);
  const failures = Array.isArray(signal?.structuralFailures) ? signal.structuralFailures.length : 0;
  if (failures > 0 || (Number.isFinite(probability) && probability < 50)) {
    console.warn(`[GEMINI CONFIRM BLOCKED] ${signal?.symbol || 'UNKNOWN'} ${signal?.side || ''} probability=${signal?.probability ?? 'n/a'} structuralFailures=${failures}; not published as CONFIRMED`);
    return false;
  }
  if (typeof publish !== 'function') throw new Error('Shared confirmed-signal publisher is unavailable');
  return publish(signal);
}
