import { getEconomicCalendar } from './news.js';

const TZ = 'Africa/Lagos';
const WINDOW_MS = 30 * 60 * 1000;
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
  const p = partsInLagos(now);
  const minute = p.hour * 60 + p.minute;
  const lockMinute = 19 * 60 + 30;
  const prelockMinute = lockMinute - 10;
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  // Crypto-only mode begins as soon as Friday's daily rest window starts,
  // and continues through the weekend until Monday 07:00 WAT.
  const weekendCryptoOpen = weekend || (weekday === 5 && minute >= lockMinute);
  const dailyWindowLocked = minute >= lockMinute || minute < 7 * 60;
  const locked = weekend || dailyWindowLocked;
  const prelock = !locked && minute >= prelockMinute && minute < lockMinute;
  const lockAt = new Date(Date.UTC(p.year, p.month - 1, p.day, 19, 30) - 60 * 60 * 1000);
  let unlockDayOffset = minute >= 19 * 60 + 30 ? 1 : 0;
  // During the weekend, non-crypto markets remain locked until Monday 07:00 WAT.
  if (weekend) unlockDayOffset = weekday === 6 ? 2 : 1;
  else if (weekendCryptoOpen) unlockDayOffset = 3;
  const target = new Date(Date.UTC(p.year, p.month - 1, p.day + unlockDayOffset, 7, 0));
  // Convert the Lagos wall-clock unlock to UTC (Lagos is UTC+1, no DST).
  target.setUTCHours(target.getUTCHours() - 1);
  return { locked, prelock, weekend, weekendCryptoOpen, reason: weekendCryptoOpen ? 'WEEKEND_CRYPTO_ONLY' : locked ? 'DAILY_REST_WINDOW' : null, timezone: TZ, lockAt: prelock || !locked ? lockAt.toISOString() : null, prelockAt: prelock ? new Date(lockAt.getTime() - 10 * 60 * 1000).toISOString() : null, unlockAt: locked ? target.toISOString() : null };
}

export async function getLockdownState(now = new Date()) {
  const daily = dailyLockState(now);
  let news = { locked: false, reason: null, events: [], calendarStatus: 'unknown' };
  try {
    const calendar = await getEconomicCalendar();
    const fetchedAt = new Date(calendar.generatedAt || calendar.serverTime || 0).getTime();
    const calendarAgeMs = Number.isFinite(fetchedAt) ? Math.max(0, now.getTime() - fetchedAt) : null;
    if (!calendar.events || calendar.stale || !Number.isFinite(fetchedAt) || calendarAgeMs > CALENDAR_MAX_AGE_MS) {
      news = { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE', events: [], calendarStatus: calendar.stale ? 'stale' : 'stale_or_missing', source: calendar.source || null, generatedAt: calendar.generatedAt || null, calendarAgeMs, refreshError: calendar.refreshError || null };
    } else {
      const events = calendar.events.filter(isRelevantNewsEvent);
      const withTimes = events.map(e => ({ ...e, eventTs: Number(e.ts) > 0 ? Number(e.ts) * (Number(e.ts) < 1e12 ? 1000 : 1) : new Date(e.time).getTime() })).filter(e => Number.isFinite(e.eventTs));
      const active = withTimes.filter(e => Math.abs(now.getTime() - e.eventTs) <= WINDOW_MS);
      const upcoming = withTimes.filter(e => e.eventTs > now.getTime() && e.eventTs - now.getTime() <= 10 * 60 * 1000);
      news = { locked: active.length > 0, reason: active.length ? 'HIGH_IMPACT_NEWS_WINDOW' : null, events: active.map(e => ({ id: e.id, title: e.title, currency: e.currency, time: e.time, ts: e.eventTs })), upcomingEvents: upcoming.map(e => ({ id: e.id, title: e.title, currency: e.currency, time: e.time, ts: e.eventTs })), calendarStatus: 'fresh', source: calendar.source || null, generatedAt: calendar.generatedAt || null, calendarAgeMs };
    }
  } catch (error) {
    news = { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE', events: [], calendarStatus: 'error', error: error.message, source: null, generatedAt: null, calendarAgeMs: null };
  }
  const underlyingLocked = daily.locked || news.locked;
  const locked = LOCKDOWN_DISABLED_FOR_DIAGNOSTICS ? false : underlyingLocked;
  return { locked, prelock: LOCKDOWN_DISABLED_FOR_DIAGNOSTICS ? false : daily.prelock && !news.locked, canAnalyze: !locked, lockdownDisabledForDiagnostics: LOCKDOWN_DISABLED_FOR_DIAGNOSTICS, underlyingLocked, weekendCryptoOpen: daily.weekendCryptoOpen, weekendCryptoSymbols: daily.weekendCryptoOpen ? ['BTCUSD','ETHUSD'] : [], timezone: TZ, reasons: [daily.reason, news.reason].filter(Boolean), daily, news, checkedAt: now.toISOString() };
}

export async function requireUnlocked(req, res, next) {
  try {
    const state = await getLockdownState();
    if (!state.locked) { req.lockdown = state; return next(); }
    // BTCUSD and ETHUSD are exempt from lockdown. When the scanner is called
    // during any lockdown, restrict its work to those two symbols only.
    const path = String(req.originalUrl || req.path || '').split('?')[0].toUpperCase().replace(/\/+$/, '') || '/';
    const isScannerPath = path === '/API/SCANNER';
    const symbolMatch = path.match(/^\/API\/ANALYSIS\/(BTCUSD|ETHUSD)$/);
    const isCryptoAnalysisPath = !!symbolMatch && isWeekendCryptoException(state, symbolMatch[1]);
    if (isScannerPath || isCryptoAnalysisPath) {
      req.lockdown = { ...state, locked: false, canAnalyze: true, cryptoOnly: true };
      if (isScannerPath) req.weekendCryptoOnly = true;
      return next();
    }
    return res.status(423).json({ error: 'Trading lockdown is active. New analysis and trade generation are disabled.', code: 'TRADING_LOCKDOWN', lockdown: state });
  } catch (error) {
    return res.status(503).json({ error: 'Lockdown status could not be verified; analysis is fail-closed.', code: 'LOCKDOWN_CHECK_FAILED' });
  }
}
