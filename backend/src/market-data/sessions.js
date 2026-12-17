/** UTC session labels; boundaries are deliberately configurable and DST-neutral. */
export function marketSession(timestamp = Date.now()) {
  const hour = new Date(timestamp).getUTCHours();
  if (hour >= 0 && hour < 7) return 'ASIA';
  if (hour >= 7 && hour < 12) return 'LONDON';
  if (hour >= 12 && hour < 16) return 'LONDON_NEW_YORK_OVERLAP';
  if (hour >= 16 && hour < 21) return 'NEW_YORK';
  return 'ROLLOVER_THIN_LIQUIDITY';
}
