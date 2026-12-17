import { Router } from 'express';
import { normalizeCandles } from '../core/candles.js';
import { classifyMarketRegime, detectRegimeTransition } from '../core/regime.js';
export const regimeRouter = Router();
regimeRouter.post('/analyze', (req, res) => {
  const candles = normalizeCandles(req.body?.candles ?? []);
  const current = classifyMarketRegime(candles, req.body?.options ?? {});
  let transition = null;
  if (Array.isArray(req.body?.previousCandles)) {
    const previousCandles = normalizeCandles(req.body.previousCandles);
    transition = detectRegimeTransition(classifyMarketRegime(previousCandles, req.body?.options ?? {}), current);
  }
  res.json({ symbol: req.body?.symbol ?? null, timeframe: req.body?.timeframe ?? null, ...current, transition });
});
