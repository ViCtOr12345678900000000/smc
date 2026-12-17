import { MarketDataProvider } from '../provider.js';

const GRANULARITY = { '1m':'M1', '5m':'M5', '15m':'M15', '30m':'M30', '1h':'H1', '2h':'H2', '4h':'H4', '1d':'D', '1w':'W' };
const SYMBOLS = { XAUUSD:'XAU_USD', XAGUSD:'XAG_USD', EURUSD:'EUR_USD', GBPUSD:'GBP_USD', USDJPY:'USD_JPY', AUDUSD:'AUD_USD', USDCAD:'USD_CAD', NZDUSD:'NZD_USD', USDCHF:'USD_CHF', EURJPY:'EUR_JPY', GBPJPY:'GBP_JPY', EURGBP:'EUR_GBP' };

export class OandaProvider extends MarketDataProvider {
  constructor({ apiKey = process.env.OANDA_API_KEY, accountId = process.env.OANDA_ACCOUNT_ID, environment = process.env.OANDA_ENVIRONMENT || 'practice', fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
    super('oanda-v20');
    this.apiKey = apiKey; this.accountId = accountId; this.environment = String(environment).toLowerCase();
    if (!['practice', 'live'].includes(this.environment)) throw new Error('OANDA_ENVIRONMENT_MUST_BE_PRACTICE_OR_LIVE');
    this.baseUrl = this.environment === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
    this.streamUrl = this.environment === 'live' ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com';
    this.fetchImpl = fetchImpl; this.timeoutMs = timeoutMs;
  }
  instrumentFor(symbol) {
    const normalized = String(symbol ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (SYMBOLS[normalized]) return SYMBOLS[normalized];
    if (/^[A-Z]{6}$/.test(normalized)) return `${normalized.slice(0,3)}_${normalized.slice(3)}`;
    throw new Error(`OANDA_UNSUPPORTED_INSTRUMENT:${symbol}`);
  }
  async request(path, { query = {}, stream = false } = {}) {
    if (!this.apiKey) throw new Error('OANDA_API_KEY_NOT_CONFIGURED');
    const url = new URL(`${stream ? this.streamUrl : this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(url, { signal: controller.signal, headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' } });
      if (!response.ok) {
        let detail = ''; try { detail = (await response.text()).slice(0, 300); } catch {}
        throw new Error(`OANDA_HTTP_${response.status}${detail ? `:${detail}` : ''}`);
      }
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  async getCandles(symbol, timeframe, limit = 500) {
    const granularity = GRANULARITY[timeframe];
    if (!granularity) throw new Error(`OANDA_UNSUPPORTED_TIMEFRAME:${timeframe}`);
    const instrument = this.instrumentFor(symbol);
    const data = await this.request(`/v3/instruments/${encodeURIComponent(instrument)}/candles`, { query: { granularity, count: Math.min(5000, Math.max(1, Number(limit) || 500)), price: 'M' } });
    if (!Array.isArray(data.candles)) throw new Error('OANDA_INVALID_CANDLE_RESPONSE');
    return data.candles.filter(c => c.mid).map(c => ({ time: Date.parse(c.time), open: Number(c.mid.o), high: Number(c.mid.h), low: Number(c.mid.l), close: Number(c.mid.c), volume: Number(c.volume), complete: Boolean(c.complete), source: 'oanda' }));
  }
  async getQuote(symbol) {
    if (!this.accountId) throw new Error('OANDA_ACCOUNT_ID_NOT_CONFIGURED');
    const instrument = this.instrumentFor(symbol);
    const data = await this.request(`/v3/accounts/${encodeURIComponent(this.accountId)}/pricing`, { query: { instruments: instrument } });
    const p = data.prices?.find(item => item.instrument === instrument);
    if (!p || !Array.isArray(p.bids) || !Array.isArray(p.asks) || !p.bids.length || !p.asks.length) return null;
    const bid = Math.max(...p.bids.map(x => Number(x.price)).filter(Number.isFinite));
    const ask = Math.min(...p.asks.map(x => Number(x.price)).filter(Number.isFinite));
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) return null;
    return { bid, ask, timestamp: Date.parse(p.time), source: 'oanda', status: p.status };
  }
  async health() {
    if (!this.apiKey || !this.accountId) return { configured: false, live: false, provider: this.name, status: 'NOT_CONFIGURED', environment: this.environment };
    try {
      await this.request(`/v3/accounts/${encodeURIComponent(this.accountId)}/summary`);
      return { configured: true, live: true, provider: this.name, status: 'HEALTHY', environment: this.environment, quoteCapability: 'LIVE_BID_ASK', candleCapability: 'HISTORICAL_MID_OHLC' };
    } catch (error) {
      return { configured: true, live: false, provider: this.name, status: 'UNHEALTHY', environment: this.environment, error: error.message };
    }
  }
}
