import { MarketDataProvider } from '../provider.js';

const INTERVALS = new Set(['1m','3m','5m','15m','30m','1h','2h','4h','6h','8h','12h','1d','3d','1w','1M']);

export class BinanceProvider extends MarketDataProvider {
  constructor({ baseUrl = 'https://api.binance.com', fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
    super('binance-spot'); this.baseUrl = baseUrl.replace(/\/$/, ''); this.fetchImpl = fetchImpl; this.timeoutMs = timeoutMs;
  }
  symbolFor(symbol) {
    const s = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.endsWith('USDT')) return s;
    if (s.endsWith('USD')) return `${s.slice(0, -3)}USDT`;
    return s;
  }
  async request(path) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, { signal: controller.signal, headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`BINANCE_HTTP_${response.status}`);
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  async getCandles(symbol, timeframe, limit = 500) {
    if (!INTERVALS.has(timeframe)) throw new Error(`BINANCE_UNSUPPORTED_INTERVAL:${timeframe}`);
    const rows = await this.request(`/api/v3/klines?symbol=${encodeURIComponent(this.symbolFor(symbol))}&interval=${encodeURIComponent(timeframe)}&limit=${Math.min(1000, Math.max(1, Number(limit) || 500))}`);
    if (!Array.isArray(rows)) throw new Error('BINANCE_INVALID_KLINE_RESPONSE');
    return rows.map(r => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), source: 'binance' }));
  }
  async getQuote(symbol) {
    const q = await this.request(`/api/v3/ticker/bookTicker?symbol=${encodeURIComponent(this.symbolFor(symbol))}`);
    return { bid: Number(q.bidPrice), ask: Number(q.askPrice), timestamp: Date.now(), source: 'binance' };
  }
  async health() {
    try { await this.request('/api/v3/ping'); return { configured: true, live: true, provider: this.name, status: 'HEALTHY' }; }
    catch (e) { return { configured: true, live: true, provider: this.name, status: 'UNHEALTHY', error: e.message }; }
  }
}
