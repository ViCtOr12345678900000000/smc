import { getEconomicCalendar } from './news.js';

const TZ = 'Africa/Lagos';
const NEWS_PRELOCK_MS = 30 * 60 * 1000;
const CALENDAR_MAX_AGE_MS = 30 * 60 * 1000;
// TEMPORARY DIAGNOSTIC SWITCH: lockdown is bypassed for all assets so we can
// isolate whether lockdown is interfering with scanner/Gemini requests.
// Restore to false after the diagnostic run.
export const LOCKDOWN_DISABLED_FOR_DIAGNOSTICS = false;

export function isRelevantNewsEvent(event) {
  return String(event?.currency || '').toUpperCase() === 'USD' && String(event?.impact || '').toLowerCase() === 'high' && !['cancelled', 'canceled'].includes(String(event?.status || '').toLowerCase());
}

function partsInLagos(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date);
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}

export function isWeekendCryptoException(state, symbol) {
  // BTCUSD and ETHUSD are exempt from the asset lockdown at all times.
  // The helper name is retained for compatibility with existing callers.
  const normalized = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ['BTCUSD', 'ETHUSD'].includes(normalized);
}

export function dailyLockState(now = new Date()) {
  // Daily, overnight and weekend lockdowns have been removed. Kept as a
  // compatibility helper because existing API/UI consumers read `daily`.
  const p = partsInLagos(now);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return {
    locked: false,
    prelock: false,
    weekend: weekday === 0 || weekday === 6,
    weekendCryptoOpen: false,
    reason: null,
    timezone: TZ,
    lockAt: null,
    prelockAt: null,
    unlockAt: null,
  };
}

export function getNewsPrelockState(events = [], now = new Date()) {
  const nowMs = now.getTime();
  const upcoming = events
    .filter(isRelevantNewsEvent)
    .map(event => ({
      ...event,
      eventTs: Number(event.ts) > 0
        ? Number(event.ts) * (Number(event.ts) < 1e12 ? 1000 : 1)
        : new Date(event.time).getTime(),
    }))
    .filter(event => Number.isFinite(event.eventTs) && event.eventTs > nowMs)
    .sort((a, b) => a.eventTs - b.eventTs);
  const lockedEvents = upcoming.filter(event => event.eventTs - nowMs <= NEWS_PRELOCK_MS);
  return {
    locked: lockedEvents.length > 0,
    reason: lockedEvents.length ? 'HIGH_IMPACT_NEWS_PRELOCK' : null,
    events: lockedEvents.map(event => ({ id: event.id, title: event.title, currency: event.currency, time: event.time, ts: event.eventTs })),
    upcomingEvents: upcoming.map(event => ({ id: event.id, title: event.title, currency: event.currency, time: event.time, ts: event.eventTs })),
    unlockAt: lockedEvents.length ? new Date(Math.min(...lockedEvents.map(event => event.eventTs))).toISOString() : null,
    calendarStatus: 'fresh',
  };
}

export async function getLockdownState(now = new Date()) {
  const daily = dailyLockState(now);
  let news = { locked: false, reason: null, events: [], upcomingEvents: [], unlockAt: null, calendarStatus: 'unknown' };
  try {
    const calendar = await getEconomicCalendar();
    const fetchedAt = new Date(calendar.generatedAt || calendar.serverTime || 0).getTime();
    const calendarAgeMs = Number.isFinite(fetchedAt) ? Math.max(0, now.getTime() - fetchedAt) : null;
    if (!calendar.events || calendar.stale || !Number.isFinite(fetchedAt) || calendarAgeMs > CALENDAR_MAX_AGE_MS) {
      // An unavailable calendar is reported, but it no longer creates a
      // blanket lockdown: the only permitted lockdown is a known event's
      // 30-minute pre-release window.
      news = { locked: false, reason: null, events: [], upcomingEvents: [], unlockAt: null, calendarStatus: calendar.stale ? 'stale' : 'stale_or_missing', source: calendar.source || null, generatedAt: calendar.generatedAt || null, calendarAgeMs, refreshError: calendar.refreshError || null };
    } else {
      news = { ...getNewsPrelockState(calendar.events, now), source: calendar.source || null, generatedAt: calendar.generatedAt || null, calendarAgeMs };
    }
  } catch (error) {
    news = { locked: false, reason: null, events: [], upcomingEvents: [], unlockAt: null, calendarStatus: 'error', error: error.message, source: null, generatedAt: null, calendarAgeMs: null };
  }
  const locked = news.locked;
  return {
    locked,
    prelock: locked,
    canAnalyze: !locked,
    lockdownDisabledForDiagnostics: false,
    underlyingLocked: locked,
    weekendCryptoOpen: false,
    weekendCryptoSymbols: [],
    timezone: TZ,
    reasons: [news.reason].filter(Boolean),
    daily,
    news,
    checkedAt: now.toISOString(),
  };
}

export async function requireUnlocked(req, res, next) {
  try {
    const state = await getLockdownState();
    if (!state.locked) { req.lockdown = state; return next(); }
    return res.status(423).json({ error: 'High-impact USD news is approaching. New analysis and trade generation are paused until the scheduled release.', code: 'TRADING_LOCKDOWN', lockdown: state });
  } catch (error) {
    // Calendar outages are represented as an unlocked state by getLockdownState;
    // this catch is reserved for unexpected failures outside calendar retrieval.
    return res.status(503).json({ error: 'Lockdown status could not be verified.', code: 'LOCKDOWN_CHECK_FAILED' });
  }
}
