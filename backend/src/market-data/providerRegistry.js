import { BinanceProvider } from './providers/binanceProvider.js';
import { OandaProvider } from './providers/oandaProvider.js';

const CRYPTO = /^(BTC|ETH|BNB|SOL|XRP|ADA|DOGE|LTC|LINK|AVAX|DOT|TRX|BCH|TON)(USD|USDT)$/i;
export class MarketDataProviderRegistry {
  constructor({ binance = new BinanceProvider(), oanda = new OandaProvider() } = {}) { this.binance = binance; this.oanda = oanda; }
  forSymbol(symbol) {
    const normalized = String(symbol ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (CRYPTO.test(normalized)) return this.binance;
    if (/^(XAU|XAG|EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF)/.test(normalized)) return this.oanda;
    throw new Error(`NO_PROVIDER_ROUTE_FOR_SYMBOL:${symbol}`);
  }
  async health() { const [crypto, fxMetals] = await Promise.all([this.binance.health(), this.oanda.health()]); return { crypto, fxMetals }; }
}
