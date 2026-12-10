import { getEconomicCalendar } from './news.js';

const TZ = 'Africa/Lagos';
const WINDOW_MS = 30 * 60 * 1000;
const CALENDAR_MAX_AGE_MS = 30 * 60 * 1000;

export function isRelevantNewsEvent(event) {
  return String(event?.currency || '').toUpperCase() === 'USD' && String(event?.impact || '').toLowerCase() === 'high' && !['cancelled', 'canceled'].includes(String(event?.status || '').toLowerCase());
}

function partsInLagos(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date);
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}

export function dailyLockState(now = new Date()) {
  const p = partsInLagos(now);
  const minute = p.hour * 60 + p.minute;
  const lockMinute = 19 * 60 + 30;
  const prelockMinute = lockMinute - 10;
  const locked = minute >= lockMinute || minute < 8 * 60;
  const prelock = !locked && minute >= prelockMinute && minute < lockMinute;
  const lockAt = new Date(Date.UTC(p.year, p.month - 1, p.day, 19, 30) - 60 * 60 * 1000);
  const unlockDayOffset = minute >= 19 * 60 + 30 ? 1 : 0;
  const target = new Date(Date.UTC(p.year, p.month - 1, p.day + unlockDayOffset, 8, 0));
  // Convert the Lagos wall-clock unlock to UTC (Lagos is UTC+1, no DST).
  target.setUTCHours(target.getUTCHours() - 1);
  return { locked, prelock, reason: locked ? 'DAILY_REST_WINDOW' : null, timezone: TZ, lockAt: prelock || !locked ? lockAt.toISOString() : null, prelockAt: prelock ? new Date(lockAt.getTime() - 10 * 60 * 1000).toISOString() : null, unlockAt: locked ? target.toISOString() : null };
}

export async function getLockdownState(now = new Date()) {
  const daily = dailyLockState(now);
  let news = { locked: false, reason: null, events: [], calendarStatus: 'unknown' };
  try {
    const calendar = await getEconomicCalendar();
    const fetchedAt = new Date(calendar.generatedAt || calendar.serverTime || 0).getTime();
    if (!calendar.events || calendar.stale || !Number.isFinite(fetchedAt) || Date.now() - fetchedAt > CALENDAR_MAX_AGE_MS) {
      news = { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE', events: [], calendarStatus: 'stale_or_missing' };
    } else {
      const events = calendar.events.filter(isRelevantNewsEvent);
      const withTimes = events.map(e => ({ ...e, eventTs: Number(e.ts) > 0 ? Number(e.ts) * (Number(e.ts) < 1e12 ? 1000 : 1) : new Date(e.time).getTime() })).filter(e => Number.isFinite(e.eventTs));
      const active = withTimes.filter(e => Math.abs(now.getTime() - e.eventTs) <= WINDOW_MS);
      const upcoming = withTimes.filter(e => e.eventTs > now.getTime() && e.eventTs - now.getTime() <= 10 * 60 * 1000);
      news = { locked: active.length > 0, reason: active.length ? 'HIGH_IMPACT_NEWS_WINDOW' : null, events: active.map(e => ({ id: e.id, title: e.title, currency: e.currency, time: e.time, ts: e.eventTs })), upcomingEvents: upcoming.map(e => ({ id: e.id, title: e.title, currency: e.currency, time: e.time, ts: e.eventTs })), calendarStatus: 'fresh' };
    }
  } catch (error) {
    news = { locked: true, reason: 'NEWS_CALENDAR_UNAVAILABLE', events: [], calendarStatus: 'error', error: error.message };
  }
  const locked = daily.locked || news.locked;
  return { locked, prelock: daily.prelock && !news.locked, canAnalyze: !locked, timezone: TZ, reasons: [daily.reason, news.reason].filter(Boolean), daily, news, checkedAt: now.toISOString() };
}

export async function requireUnlocked(req, res, next) {
  try {
    const state = await getLockdownState();
    if (state.locked) return res.status(423).json({ error: 'Trading lockdown is active. New analysis and trade generation are disabled.', code: 'TRADING_LOCKDOWN', lockdown: state });
    req.lockdown = state;
    next();
  } catch (error) {
    return res.status(503).json({ error: 'Lockdown status could not be verified; analysis is fail-closed.', code: 'LOCKDOWN_CHECK_FAILED' });
  }
}
