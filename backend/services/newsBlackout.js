// Blocks a new Gemini publication when a high-impact economic event for the instrument's currencies is within the window.
// Uses the cached daily calendar only (no extra API call). If no calendar is cached, nothing is blocked and the caller logs it.
import { getNewsSnapshot } from './news.js';

export const CURRENCIES_BY_SYMBOL = {
  XAUUSD: ['USD'], XAGUSD: ['USD'], BTCUSD: ['USD'], ETHUSD: ['USD'],
  EURUSD: ['EUR', 'USD'], GBPUSD: ['GBP', 'USD'], AUDUSD: ['AUD', 'USD'], USDJPY: ['USD', 'JPY'],
};

export async function newsBlackoutReason(symbol, minutes, { now = Date.now(), snapshot } = {}) {
  const win = Number(minutes);
  if (!Number.isFinite(win) || win <= 0) return null;
  const snap = snapshot !== undefined ? snapshot : await getNewsSnapshot().catch(() => null);
  const events = snap?.calendar?.events || [];
  const currencies = CURRENCIES_BY_SYMBOL[String(symbol || '').toUpperCase()] || [];
  const hit = events.find(e => String(e.impact).toLowerCase() === 'high' && currencies.includes(e.currency) && Math.abs(new Date(e.time).getTime() - now) <= win * 60000);
  return hit ? `high-impact ${hit.currency} news "${hit.title}" within ${win} min` : null;
}
