import { Router } from 'express';
import { normalizeCandles } from '../core/candles.js';
import { calculateATR } from '../core/candles.js';
import { analyzeMarketStructure } from '../core/structure.js';
export const structureRouter=Router();
structureRouter.post('/analyze', (req,res)=>{
  const normalized=normalizeCandles(req.body?.candles??[]);
  const result=analyzeMarketStructure(normalized,{...req.body?.options,calculateATR});
  res.json({symbol:req.body?.symbol??null,timeframe:req.body?.timeframe??null,...result});
});
