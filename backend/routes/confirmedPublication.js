/** Shared Express-route publication gate for confirmed Gemini trade alerts. */
export async function publishConfirmedGeminiSignal(signal, publish) {
  const status = String(signal?.validatedStatus || signal?.status || '').toUpperCase();
  if (status !== 'CONFIRMED') return false;
  if (typeof publish !== 'function') throw new Error('Shared confirmed-signal publisher is unavailable');
  return publish(signal);
}
