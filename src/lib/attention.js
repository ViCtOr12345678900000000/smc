import { fetchDailyNews, fetchSettings } from './api';

// Counts what needs attention now: a high-impact event inside the protection window, or one starting within 10 minutes.
// Same rule as the news banner, so the badge and the banner agree.
const isHigh = e => String(e?.impact || e?.importance || 'HIGH').toUpperCase().includes('HIGH');
const eventDate = e => {
  const raw = e?.time || e?.datetime || e?.dateTime || e?.timestamp || e?.ts;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};

export async function fetchAttentionCount(now = Date.now()) {
  try {
    const [news, config] = await Promise.all([fetchDailyNews(false), fetchSettings()]);
    const events = news?.calendar?.events;
    if (!Array.isArray(events)) return 0;
    const windowMs = Math.max(0, Math.min(180, Number(config?.blockNewsMinutes ?? 30))) * 60000;
    return events
      .filter(isHigh)
      .map(eventDate)
      .filter(Boolean)
      .filter(d => {
        const delta = d.getTime() - now;
        return (delta <= windowMs && delta >= -windowMs) || (delta > 0 && delta <= 10 * 60000);
      }).length;
  } catch {
    return 0;
  }
}
