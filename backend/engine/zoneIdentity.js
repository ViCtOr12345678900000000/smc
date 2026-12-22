import { createHash } from 'node:crypto';

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const clean = value => String(value ?? '').trim().toUpperCase();
const hash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 24);

/**
 * Canonicalize supported timestamps without Date.parse's permissive rollover.
 * Numeric values/strings are epoch seconds or milliseconds. Date strings must
 * use an explicit ISO-8601 calendar form and contain a real calendar date.
 */
export function normalizeStructuralTimestamp(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;

  if (typeof value === 'number' || typeof value === 'string') {
    const raw = typeof value === 'string' ? value.trim() : value;
    // A numeric-looking string is an epoch value. Do not let negative strings
    // fall through to Date.parse (which interprets values such as "-1" oddly).
    if (typeof raw === 'number' || /^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
      const numeric = Number(raw);
      if (!Number.isFinite(numeric) || numeric < 0) return null;
      const milliseconds = numeric < 100_000_000_000 ? numeric * 1000 : numeric;
      if (!Number.isFinite(milliseconds) || milliseconds > 8.64e15) return null;
      return `MS:${Math.trunc(milliseconds)}`;
    }
    if (typeof raw !== 'string') return null;

    // Accept ISO date-only or ISO date-time with optional seconds/fraction and
    // explicit Z/offset. Reject locale strings and malformed calendar dates.
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i);
    if (!match) return null;
    const [, ys, mos, ds, hs = '0', mis = '0', ss = '0', , zone = 'Z'] = match;
    const year = Number(ys), month = Number(mos), day = Number(ds);
    const hour = Number(hs), minute = Number(mis), second = Number(ss);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const calendar = new Date(Date.UTC(year, month - 1, day));
    if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
    if (zone !== 'Z' && zone !== 'z') {
      const offset = zone.match(/^([+-])(\d{2}):?(\d{2})$/);
      if (!offset || Number(offset[2]) > 23 || Number(offset[3]) > 59) return null;
    }
    const hasTime = raw.includes('T');
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
    const parseValue = hasTime && !hasZone ? `${raw}Z` : raw;
    const milliseconds = Date.parse(parseValue);
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return null;
    return `MS:${milliseconds}`;
  }
  return null;
}

/**
 * Stable candle identity that deliberately excludes array position.
 * Prefer provider candle timestamps. If absent, use the candle's structural OHLCV
 * signature; callers must still reject a missing/empty structural signature.
 */
function candleOHLCVSignature(candle) {
  if (!candle || typeof candle !== 'object') return null;
  const values = ['open', 'high', 'low', 'close'].map(key => candle[key] ?? candle[key[0]]);
  if (!values.every(finite)) return null;
  const volume = candle.volume ?? candle.v ?? '';
  return [...values.map(value => Number(value).toPrecision(14)), finite(volume) ? Number(volume).toPrecision(14) : 'NO_VOLUME'].join('|');
}

export function stableCandleIdentity(candle, context = []) {
  if (!candle || typeof candle !== 'object') return null;
  const timestamp = candle.time ?? candle.timestamp ?? candle.datetime ?? candle.openTime ?? candle.t;
  const normalizedTimestamp = normalizeStructuralTimestamp(timestamp);
  if (timestamp !== null && timestamp !== undefined) {
    return normalizedTimestamp ? `TIME:${normalizedTimestamp}` : null;
  }
  if (normalizedTimestamp) return `TIME:${normalizedTimestamp}`;

  // Without a timestamp, a single OHLCV tuple is not an event identity:
  // identical candles can occur at unrelated points in a market history.
  // Require a complete, locally unique five-candle sequence and verify that
  // the same sequence occurs only once in the supplied history.
  if (!Array.isArray(context) || context.length < 5) return null;
  const signatures = context.map(candleOHLCVSignature);
  if (signatures.some(value => !value)) return null;
  const own = candleOHLCVSignature(candle);
  const matches = [];
  for (let i = 0; i < signatures.length; i++) {
    if (signatures[i] === own) matches.push(i);
  }
  if (matches.length !== 1) return null;
  const index = matches[0];
  if (index < 2 || index > signatures.length - 3) return null;
  const sequence = signatures.slice(index - 2, index + 3);
  if (new Set(sequence).size !== sequence.length) return null;
  const sequenceKey = sequence.join('||');
  let occurrences = 0;
  for (let i = 0; i <= signatures.length - 5; i++) {
    if (signatures.slice(i, i + 5).join('||') === sequenceKey) occurrences++;
  }
  if (occurrences !== 1) return null;
  return `CONTEXT:${hash(sequenceKey)}`;
}

/** Deterministic structural zone identity; never accepts scan/index position. */
export function stableZoneId({ symbol = '', timeframe = '', direction = '', zoneType = '', originCandle = null, originContext = [], originTime = null, anchor = '', low = null, high = null } = {}) {
  const normalizedOriginTime = normalizeStructuralTimestamp(originTime);
  if (originTime !== null && originTime !== undefined && !normalizedOriginTime) return null;
  const candleIdentity = normalizedOriginTime
    ? `TIME:${normalizedOriginTime}` : stableCandleIdentity(originCandle, originContext);
  const structuralBounds = finite(low) && finite(high)
    ? `${Number(low).toPrecision(14)}:${Number(high).toPrecision(14)}` : '';
  const structuralAnchor = String(anchor || '');
  // Boundaries and labels alone identify a shape, not the structural event
  // that created it. Fail closed when no origin identity can be established.
  if (!candleIdentity) return null;
  const canonical = [clean(symbol), clean(timeframe), clean(direction), clean(zoneType), candleIdentity, structuralBounds, structuralAnchor].join('|');
  return `ZONE-${hash(canonical)}`;
}
