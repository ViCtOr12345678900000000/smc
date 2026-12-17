import { MarketDataService } from './marketDataService.js';

export class RegistryMarketDataService {
  constructor(registry, options = {}) { this.registry = registry; this.options = options; }
  async snapshot(args) {
    const provider = this.registry.forSymbol(args.symbol);
    return new MarketDataService(provider, this.options).snapshot(args);
  }
}
