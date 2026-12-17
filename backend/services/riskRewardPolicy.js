/** TP1 is the executable target used for scanner/backtest RR decisions.
 * The only universal floor is strictly greater than 1R; a configured floor may
 * raise that requirement but can never silently impose a 2R minimum.
 */
export const MIN_EXECUTABLE_RR = 1;

export function normalizeMinRR(value, fallback = MIN_EXECUTABLE_RR) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.min(5, n) : fallback;
}

export function qualifiesExecutableRR(rrValue, minRR = MIN_EXECUTABLE_RR) {
  const rr = Number(rrValue);
  const minimum = normalizeMinRR(minRR);
  return Number.isFinite(rr) && rr > 1 && rr >= minimum;
}
