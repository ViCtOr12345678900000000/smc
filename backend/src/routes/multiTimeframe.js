import { Router } from 'express';
import { synchronizeTimeframes } from '../market-data/mtf/synchronization.js';
import { analyzeMarketStructure } from '../core/structure.js';
import { calculateATR } from '../core/candles.js';

export function createMultiTimeframeRouter(marketDataService) {
  const router = Router();
  router.get('/sync', async (req, res, next) => {
    try {
      const symbol = String(req.query.symbol || '').trim();
      const timeframes = String(req.query.timeframes || '5m,15m,1h,4h').split(',').map(v => v.trim()).filter(Boolean);
      const required = String(req.query.required || req.query.timeframes || '5m,15m,1h,4h').split(',').map(v => v.trim()).filter(Boolean);
      if (!symbol) return res.status(400).json({ error: 'SYMBOL_REQUIRED' });
      if (!timeframes.length || timeframes.length > 7) return res.status(400).json({ error: 'INVALID_TIMEFRAME_SET', maxTimeframes: 7 });
      const snapshots = {};
      for (const timeframe of timeframes) snapshots[timeframe] = await marketDataService.snapshot({ symbol, timeframe, limit: 500 });
      const result = synchronizeTimeframes(snapshots, { requiredTimeframes: required });
      const frames=Object.fromEntries(Object.entries(snapshots).map(([timeframe,snapshot])=>[timeframe,{...result.timeframes[timeframe],structure:analyzeMarketStructure((snapshot.candles||[]).filter(c=>c.complete!==false),{calculateATR})}]));
      res.json({ symbol, ...result, frames });
    } catch (error) { next(error); }
  });
  return router;
}
