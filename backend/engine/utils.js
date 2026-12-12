// engine/utils.js
export const avg = arr => Array.isArray(arr) && arr.length ? arr.reduce((a, b) => a + (Number(b) || 0), 0) / arr.length : 0;
export const body = c => c ? Math.abs(Number(c.close) - Number(c.open)) : 0;
export const range = c => c ? Number(c.high) - Number(c.low) : 0;
export const isBullish = c => !!c && Number(c.close) > Number(c.open);
export const isBearish = c => !!c && Number(c.close) < Number(c.open);
export const closePosition = c => {
  const r = range(c);
  return r === 0 ? 0.5 : (Number(c.close) - Number(c.low)) / r;
};
export const upperWick = c => c ? Number(c.high) - Math.max(Number(c.open), Number(c.close)) : 0;
export const lowerWick = c => c ? Math.min(Number(c.open), Number(c.close)) - Number(c.low) : 0;
export const wickRatio = c => {
  const r = range(c);
  return r === 0 ? 0 : Math.max(upperWick(c), lowerWick(c)) / r;
};
export function avgBody(candles, n = 20) {
  if (!Array.isArray(candles) || !candles.length) return 0;
  return avg(candles.slice(-n).map(body));
}
export function avgRange(candles, n = 20) {
  if (!Array.isArray(candles) || !candles.length) return 0;
  return avg(candles.slice(-n).map(range));
}


// Convert exchange candle timestamps (seconds, milliseconds, Date, or ISO string) safely.
export function toTimestampMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function zonedHour(timestampMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(timestampMs));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour) + Number(values.minute) / 60;
}

// Session windows use each market's local clock, so DST changes are handled by Intl.
export function getSessionContext(timestamp = Date.now()) {
  const timestampMs = toTimestampMs(timestamp);
  if (timestampMs == null || !Number.isFinite(timestampMs)) return { name: 'UNKNOWN', weight: 0.5, isHighQuality: false };
  const london = zonedHour(timestampMs, 'Europe/London');
  const newYork = zonedHour(timestampMs, 'America/New_York');
  const tokyo = zonedHour(timestampMs, 'Asia/Tokyo');
  const sydney = zonedHour(timestampMs, 'Australia/Sydney');
  const inSession = (hour, start, end) => hour >= start && hour < end;
  const londonOpen = inSession(london, 8, 17);
  const newYorkOpen = inSession(newYork, 8, 17);
  if (londonOpen && newYorkOpen) return { name: 'LONDON_NY_OVERLAP', weight: 1, isHighQuality: true };
  if (londonOpen) return { name: 'LONDON', weight: 1, isHighQuality: true };
  if (newYorkOpen) return { name: 'NEW_YORK', weight: 0.9, isHighQuality: true };
  if (inSession(tokyo, 9, 18)) return { name: 'TOKYO', weight: 0.6, isHighQuality: false };
  if (inSession(sydney, 8, 17)) return { name: 'SYDNEY', weight: 0.5, isHighQuality: false };
  return { name: 'OFF_HOURS', weight: 0.5, isHighQuality: false };
}
