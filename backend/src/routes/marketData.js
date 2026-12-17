import { Router } from 'express';
import { RegistryMarketDataService } from '../market-data/registryMarketDataService.js';
import { FixtureProvider } from '../market-data/provider.js';

export const marketDataRouter = Router();
export function createMarketDataRouter(registry, marketDataService = new RegistryMarketDataService(registry)) {
  const router = Router();
  router.get('/status', async (_req, res) => {
    const providers = await registry.health();
    const configured = Object.values(providers).some(p => p.configured && p.status === 'HEALTHY');
    res.json({ configured, live: configured, providers, publicationPolicy: 'REQUIRES_HEALTHY_CANDLES_AND_REAL_BID_ASK', publicationAllowedByDefault: false });
  });
  router.get('/snapshot', async (req, res, next) => {
    try {
      const { symbol, timeframe, limit } = req.query;
      const result = await marketDataService.snapshot({ symbol, timeframe, limit: Number(limit || 500) });
      res.json(result);
    } catch (error) { next(error); }
  });
  return router;
}
export { FixtureProvider };
