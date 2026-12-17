/** Provider contract. Implementations return raw OHLC bars and quote snapshots. */
export class MarketDataProvider {
  constructor(name) { this.name = name; }
  async getCandles(_symbol, _timeframe, _limit) { throw new Error('getCandles must be implemented'); }
  async getQuote(_symbol) { throw new Error('getQuote must be implemented'); }
  async health() { return { configured: false, provider: this.name }; }
}

/** Explicit offline provider for tests/development; never represents live market data. */
export class FixtureProvider extends MarketDataProvider {
  constructor(fixtures = {}, quotes = {}) { super('fixture'); this.fixtures = fixtures; this.quotes = quotes; }
  async getCandles(symbol, timeframe, limit = 500) { return (this.fixtures[`${symbol}:${timeframe}`] ?? []).slice(-limit); }
  async getQuote(symbol) { return this.quotes[symbol] ?? null; }
  async health() { return { configured: true, provider: this.name, live: false, warning: 'FIXTURE_DATA_NOT_FOR_TRADING' }; }
}
