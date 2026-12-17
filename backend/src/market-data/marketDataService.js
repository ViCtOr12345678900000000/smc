import { normalizeCandles } from '../core/candles.js';
import { filterCompletedCandles } from './timeframes.js';
import { assessFeed, assessSpread } from './feedHealth.js';
import { marketSession } from './sessions.js';

export class MarketDataService {
  constructor(provider, { now = () => Date.now() } = {}) { this.provider = provider; this.now = now; }

  async snapshot({ symbol, timeframe, limit = 500, maxSpread = null, minCandles = 30 }) {
    if (!symbol || !timeframe) throw new TypeError('symbol and timeframe are required');
    const now = this.now();
    const raw = await this.provider.getCandles(symbol, timeframe, limit);
    const normalized = normalizeCandles(raw);
    const completed = filterCompletedCandles(normalized, timeframe, now);
    const feed = assessFeed({ candles: completed, timeframe, now, minCandles });
    const quote = await this.provider.getQuote(symbol);
    const spread = quote ? assessSpread({ ...quote, maxSpread }) : { healthy: false, spread: null, reason: 'QUOTE_UNAVAILABLE' };
    return {
      symbol, timeframe, provider: this.provider.name, observedAt: new Date(now).toISOString(),
      session: marketSession(now), candles: completed, feed,
      quote: quote ? { bid: Number(quote.bid), ask: Number(quote.ask), ...spread } : null,
      tradableData: feed.healthy && spread.healthy,
      publicationAllowed: feed.healthy && spread.healthy,
    };
  }
}
