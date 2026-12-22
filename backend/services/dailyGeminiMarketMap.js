import { persistGet, persistSet } from './persist.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);
const keyFor = (symbol, day = utcDay()) => `gemini:daily-market-map:v1:${day}:${String(symbol || '').toUpperCase()}`;

/** Durable per-instrument daily market map. The saved Gemini 4H zone pair is
 * immutable for the day unless one side is explicitly marked BROKEN/INVALIDATED.
 * Price/candle monitoring state is allowed to update independently. */
export async function loadDailyGeminiMarketMap(symbol, day = utcDay()) {
  if (!symbol) return null;
  return persistGet(keyFor(symbol, day));
}

export async function saveDailyGeminiMarketMap(symbol, pairState, metadata = {}) {
  if (!symbol || !pairState?.pair) return null;
  const day = metadata.day || utcDay();
  const key = keyFor(symbol, day);
  const prior = await persistGet(key);
  const priorPair = prior?.pair || {};
  const nextPair = { ...(pairState.pair || {}) };
  // Preserve today's validated boundaries. Only a broken/invalidated side may
  // be replaced by a newly validated Gemini zone; the opposite side stays locked.
  for (const side of ['bullish', 'bearish']) {
    const oldZone = priorPair[side];
    const newZone = nextPair[side];
    const oldInvalid = ['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(String(oldZone?.lifecycle || oldZone?.status || '').toUpperCase());
    if (oldZone && !oldInvalid) nextPair[side] = { ...newZone, ...oldZone, dailyLocked: true };
    else if (newZone) nextPair[side] = { ...newZone, dailyLocked: true, discoveredAt: newZone.discoveredAt || new Date().toISOString() };
    else nextPair[side] = oldZone || null;
  }
  const record = {
    symbol: String(symbol).toUpperCase(), day, pair: nextPair,
    scanStatus: 'COMPLETE', scannedAt: prior?.scannedAt || metadata.scannedAt || new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(), source: 'GEMINI_4H_ZONE_DISCOVERY',
    missingSides: ['bullish', 'bearish'].filter(side => !nextPair[side]),
    scanCount: prior ? Number(prior.scanCount || 1) : 1,
    metadata: { ...(prior?.metadata || {}), ...metadata },
  };
  await persistSet(key, record);
  return record;
}

export async function restoreDailyGeminiMarketMap(symbol, pairState, day = utcDay()) {
  const saved = await loadDailyGeminiMarketMap(symbol, day);
  if (!saved?.pair) return null;
  const current = pairState || {};
  return { ...current, ...saved, pair: saved.pair, currentPrice: current.currentPrice ?? saved.currentPrice,
    restoredFromDailyMap: true, lockedForDay: true };
}

export function getUtcMarketDay(date = new Date()) { return utcDay(date); }
export function dailyMapExpiryAt(day = utcDay()) { return new Date(new Date(`${day}T00:00:00.000Z`).getTime() + DAY_MS).toISOString(); }

/** Mark a saved side broken only after two completed 4H closes clear its far
 * boundary by an ATR-based buffer. Returns which side(s) need reassessment. */
export async function detectDailyMapBreak(symbol, candles = [], atr = 0, day = utcDay()) {
  const saved = await loadDailyGeminiMarketMap(symbol, day);
  if (!saved?.pair || !Array.isArray(candles) || candles.length < 2) return { map:saved, invalidatedSides:[] };
  // Only fresh, completed 4H candles can invalidate a daily zone. Supabase/
  // last-good fallback candles are deliberately excluded because they may be stale.
  const byTime = new Map();
  for (const candle of candles) {
    if (!candle || candle.complete === false || candle.isComplete === false || candle._stale === true) continue;
    const close = Number(candle.close);
    if (!Number.isFinite(close)) continue;
    const time = Number(candle.time);
    const key = Number.isFinite(time) ? String(time) : `index:${byTime.size}`;
    byTime.set(key, candle);
  }
  const completed = [...byTime.values()].sort((a, b) => Number(a.time || 0) - Number(b.time || 0)).slice(-2);
  if (completed.length < 2) return { map:saved, invalidatedSides:[] };
  const buffer = Math.max(Number(atr || 0) * 0.15, Math.abs(Number(completed.at(-1)?.close || 1)) * 0.00005);
  const invalidatedSides = [];
  const pair = { ...saved.pair };
  for (const [side, zone] of Object.entries({ bullish:pair.bullish, bearish:pair.bearish })) {
    // The 2H fallback is a secondary directional reference; this detector only
    // receives 4H candles, so never invalidate a 2H zone using 4H closes.
    if (String(zone?.timeframe || zone?.tf || '4H').toUpperCase() === '2H') continue;
    if (!zone || ['BROKEN','INVALIDATED','EXPIRED'].includes(String(zone.lifecycle || zone.status || '').toUpperCase())) continue;
    const low = Number(zone.low ?? zone.bottom ?? zone.minPrice);
    const high = Number(zone.high ?? zone.top ?? zone.maxPrice);
    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
    const broken = side === 'bullish'
      ? completed.every(c => Number(c.close) < Math.min(low, high) - buffer)
      : completed.every(c => Number(c.close) > Math.max(low, high) + buffer);
    if (broken) {
      pair[side] = { ...zone, lifecycle:'BROKEN', status:'BROKEN', brokenAt:zone.brokenAt || new Date().toISOString(), dailyLocked:false };
      invalidatedSides.push(side);
    }
  }
  if (!invalidatedSides.length) return { map:saved, invalidatedSides };
  const next = { ...saved, pair, lastUpdatedAt:new Date().toISOString(), invalidatedSides };
  await persistSet(keyFor(symbol, day), next);
  return { map:next, invalidatedSides };
}
