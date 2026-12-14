// Price threshold is only a review trigger. Closed-candle invalidation and the
// actual lifecycle decision remain with Gemini's existing analysis gates.
export function isSetupInvalidationReviewEvent(setup, price) {
  const value = Number(price), invalidation = Number(setup?.sl ?? setup?.invalidation);
  const status = String(setup?.validatedStatus || setup?.status || '').toUpperCase();
  const side = String(setup?.side || setup?.direction || '').toUpperCase();
  if (!Number.isFinite(value) || !Number.isFinite(invalidation) || invalidation <= 0) return false;
  if (!['CONFIRMED', 'TESTING', 'ACTIVE'].includes(status)) return false;
  if (side.includes('BUY') || side.includes('BULL')) return value <= invalidation;
  if (side.includes('SELL') || side.includes('BEAR')) return value >= invalidation;
  return false;
}
