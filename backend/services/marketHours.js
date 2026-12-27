// Weekend lock: crypto trades 24/7; other instruments are closed from Friday 22:00 to Sunday 23:00 (London time).
// Blocked runs make no Gemini call, so no API tokens are spent on weekends.
export const CRYPTO_SYMBOLS = new Set(['BTCUSD', 'ETHUSD']);
const TZ = 'Europe/London';
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function isCrypto(symbol) {
  return CRYPTO_SYMBOLS.has(String(symbol || '').toUpperCase());
}

export function londonWeekdayHour(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(now);
  const weekday = DAYS[parts.find(p => p.type === 'weekday').value];
  const hour = Number(parts.find(p => p.type === 'hour').value) % 24;
  return { weekday, hour };
}

// Returns a reason string while the market is closed for this instrument, otherwise null.
export function weekendLockReason(symbol, now = new Date()) {
  if (isCrypto(symbol)) return null;
  const { weekday, hour } = londonWeekdayHour(now);
  if (weekday === 6) return 'weekend: markets closed until Sunday 23:00 London';
  if (weekday === 5 && hour >= 22) return 'weekend: markets closed from Friday 22:00 London';
  if (weekday === 0 && hour < 23) return 'weekend: markets closed until Sunday 23:00 London';
  return null;
}
