import { Router } from 'express';
import { normalizeCandles } from '../core/candles.js';
import { calculateATR } from '../core/candles.js';
import { analyzeMarketStructure } from '../core/structure.js';
import { buildMarketLocations } from '../engines/v92/marketLocations.js';
import { runReactionZoneEngine } from '../engines/v92/reactionZone.js';
import { detectInstitutional4HReactionZones } from '../engines/v92/institutionalReactionZones.js';
export const structureRouter=Router();
structureRouter.post('/analyze', (req,res)=>{
  const normalized=normalizeCandles(req.body?.candles??[]);
  const result=analyzeMarketStructure(normalized,{...req.body?.options,calculateATR});
  const price = normalized.at(-1)?.close ?? null;
  const timeframe = req.body?.timeframe ?? null;
  const marketLocations = buildMarketLocations(normalized, { price, tf: timeframe || 'UNKNOWN' });
  const reactionMap = runReactionZoneEngine({ price, zones: marketLocations.reactionZones, atr: marketLocations.atr });
  const institutional4h = String(timeframe).toLowerCase() === '4h' ? detectInstitutional4HReactionZones(normalized, price) : { zones: [], diagnostics: { reason: '4H_CANDLES_REQUIRED' } };
  res.json({symbol:req.body?.symbol??null,timeframe,...result,marketLocations,reactionMap,institutional4h});
});
