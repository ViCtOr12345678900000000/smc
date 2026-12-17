import { Router } from 'express';
import { normalizeCandles } from '../core/candles.js';
import { classifyMarketRegime } from '../core/regime.js';
import { discoverOpportunities } from '../core/opportunities.js';
export const opportunitiesRouter = Router();
opportunitiesRouter.post('/discover', (req, res) => {
  const candles = normalizeCandles(req.body?.candles ?? []);
  const regime = req.body?.regime ?? (req.body?.includeRegime === false ? null : classifyMarketRegime(candles, req.body?.regimeOptions ?? {}));
  const result = discoverOpportunities(candles, { ...(req.body?.options ?? {}), regime });
  res.json({ symbol: req.body?.symbol ?? null, timeframe: req.body?.timeframe ?? null, ...result });
});
