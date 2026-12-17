import { MarketDataProvider } from '../provider.js';

const INTERVALS = { '1m':'1min', '5m':'5min', '15m':'15min', '30m':'30min', '1h':'1h', '2h':'2h', '4h':'4h', '1d':'1day', '1w':'1week' };
const DEFAULT_SYMBOLS = { XAUUSD:'XAU/USD', XAGUSD:'XAG/USD', GBPUSD:'GBP/USD', EURUSD:'EUR/USD', USDJPY:'USD/JPY', AUDUSD:'AUD/USD', USDCAD:'USD/CAD', NZDUSD:'NZD/USD' };

export class TwelveDataProvider extends MarketDataProvider {
  constructor({ apiKey = process.env.TWELVEDATA_API_KEY, baseUrl = 'https://api.twelvedata.com', fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {}) {
    super('twelvedata'); this.apiKey = apiKey; this.baseUrl = baseUrl.replace(/\/$/, ''); this.fetchImpl = fetchImpl; this.timeoutMs = timeoutMs;
  }
  symbolFor(symbol) { const s = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, ''); return DEFAULT_SYMBOLS[s] ?? symbol; }
  async request(path, params = {}) {
    if (!this.apiKey) throw new Error('TWELVEDATA_API_KEY_NOT_CONFIGURED');
    const url = new URL(`${this.baseUrl}${path}`); for (const [k,v] of Object.entries({ ...params, apikey: this.apiKey })) url.searchParams.set(k, String(v));
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(url, { signal: controller.signal, headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`TWELVEDATA_HTTP_${response.status}`);
      const data = await response.json();
      if (data.status === 'error' || data.code) throw new Error(`TWELVEDATA_API_ERROR:${data.message ?? data.code}`);
      return data;
    } finally { clearTimeout(timer); }
  }
  async getCandles(symbol, timeframe, limit = 500) {
    const interval = INTERVALS[timeframe]; if (!interval) throw new Error(`TWELVEDATA_UNSUPPORTED_INTERVAL:${timeframe}`);
    const data = await this.request('/time_series', { symbol: this.symbolFor(symbol), interval, outputsize: Math.min(5000, Math.max(1, Number(limit) || 500)), order: 'ASC', timezone: 'UTC' });
    if (!Array.isArray(data.values)) throw new Error('TWELVEDATA_INVALID_TIME_SERIES');
    return data.values.map(v => ({ time: Date.parse(`${v.datetime.replace(' ', 'T')}Z`), open: Number(v.open), high: Number(v.high), low: Number(v.low), close: Number(v.close), volume: v.volume == null ? null : Number(v.volume), source: 'twelvedata' }));
  }
  // Twelve Data's standard quote response is not a bid/ask book. Never synthesize a spread.
  async getQuote(_symbol) { return null; }
  async health() {
    if (!this.apiKey) return { configured: false, live: false, provider: this.name, status: 'NOT_CONFIGURED' };
    try { await this.request('/price', { symbol: 'EUR/USD' }); return { configured: true, live: true, provider: this.name, status: 'HEALTHY', quoteCapability: 'LAST_PRICE_ONLY' }; }
    catch (e) { return { configured: true, live: true, provider: this.name, status: 'UNHEALTHY', error: e.message }; }
  }
}
