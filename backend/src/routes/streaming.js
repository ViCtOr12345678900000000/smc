import { Router } from 'express';
import { recoverCandleHistory } from '../market-data/streaming/reliability.js';
export function createStreamingRouter(streamManager, providerRegistry = null) {
  const router=Router();
  router.get('/status',(_req,res)=>res.json(streamManager.status()));
  router.post('/start',(_req,res)=>res.json(streamManager.start()));
  router.post('/stop',(_req,res)=>res.json(streamManager.stop()));
  router.post('/recover',async(req,res)=>{
    const {symbol,timeframe,existing=[]}=req.body||{};
    if(!symbol||!timeframe||!Array.isArray(existing)) return res.status(400).json({error:'INVALID_RECOVERY_REQUEST'});
    if(!providerRegistry) return res.status(503).json({error:'RECOVERY_PROVIDER_UNAVAILABLE'});
    try { const provider=providerRegistry.forSymbol(symbol); const result=await recoverCandleHistory({provider,symbol,timeframe,existing}); return res.json({symbol,timeframe,provider:provider.name,...result}); }
    catch(error) { return res.status(502).json({error:'CANDLE_RECOVERY_FAILED',message:error.message}); }
  });
  return router;
}
