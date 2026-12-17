import { Router } from 'express';
import { recoverCandleHistory } from '../market-data/streaming/reliability.js';
export function createStreamingRouter(streamManager, providerRegistry = null) {
  const router=Router();
  router.get('/status',(_req,res)=>res.json(streamManager.status()));
  router.get('/events',(req,res)=>{
    res.setHeader('Content-Type','text/event-stream'); res.setHeader('Cache-Control','no-cache, no-transform'); res.setHeader('Connection','keep-alive'); res.flushHeaders?.();
    const send=(event,payload)=>res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    send('ready',{connected:true,transport:'SERVER_SENT_EVENTS',stream:streamManager.status()});
    const onCandle=candle=>send('candle',candle); const onQuote=quote=>send('quote',quote); const onConnection=state=>send('connection',state); const onError=error=>send('streamError',error);
    streamManager.on('candle',onCandle); streamManager.on('quote',onQuote); streamManager.on('connection',onConnection); streamManager.on('streamError',onError);
    const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000); heartbeat.unref?.();
    req.on('close',()=>{clearInterval(heartbeat);streamManager.off('candle',onCandle);streamManager.off('quote',onQuote);streamManager.off('connection',onConnection);streamManager.off('streamError',onError);});
  });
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
