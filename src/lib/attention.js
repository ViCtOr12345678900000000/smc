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
    const flips = countNewsFlips(news);
    const windowMs = Math.max(0, Math.min(180, Number(config?.blockNewsMinutes ?? 30))) * 60000;
    const windowCount = events
      .filter(isHigh)
      .map(eventDate)
      .filter(Boolean)
      .filter(d => {
        const delta = d.getTime() - now;
        return (delta <= windowMs && delta >= -windowMs) || (delta > 0 && delta <= 10 * 60000);
      }).length;
    return windowCount + flips;
  } catch {
    return 0;
  }
}

// Flip tracking: the news snapshot the user last saw on the AC page. A flip is an instrument whose
// bias changed, or an event whose actual value has been released, since that snapshot.
const NEWS_SEEN_KEY = 'smc-news-seen-v1';
function newsSnapshot(news) {
  const date = news?.date || '';
  const biases = {};
  for (const x of news?.analysis?.instrumentBias || []) biases[x.symbol] = x.bias;
  const actuals = {};
  for (const e of news?.calendar?.events || []) actuals[e.id] = Boolean(e.actual);
  return { date, biases, actuals };
}
export function saveNewsSeen(news) {
  try { if (news?.date) localStorage.setItem(NEWS_SEEN_KEY, JSON.stringify(newsSnapshot(news))); } catch {}
}
export function countNewsFlips(news) {
  try {
    if (!news?.date) return 0;
    const seen = JSON.parse(localStorage.getItem(NEWS_SEEN_KEY) || 'null');
    const now = newsSnapshot(news);
    if (!seen || seen.date !== now.date) { saveNewsSeen(news); return 0; }
    const biasFlips = Object.keys(now.biases).filter(k => seen.biases?.[k] !== now.biases[k]).length;
    const releaseFlips = Object.keys(now.actuals).filter(k => now.actuals[k] && !seen.actuals?.[k]).length;
    return biasFlips + releaseFlips;
  } catch { return 0; }
}
