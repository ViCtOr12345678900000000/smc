import { Router } from 'express';
import { getCandles, getMTFCandles } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import { runSMCEngine } from '../engine/index.js';
import { interpretWithGemini } from '../ai/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
const router=Router();
const SYMBOLS=['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'];
router.get('/:symbol', async (req,res)=>{
  const symbol=req.params.symbol.toUpperCase(); const tf=req.query.tf||'15m'; const cacheKey=`${symbol}:${tf}`;
  const cached=getCached(cacheKey); if(cached) return res.json({...cached,cached:true});
  try{
    const settings=getSettings();
    const candles=await getCandles(symbol,tf);
    const mtf=await getMTFCandles(symbol);
    const htfResult=runSMCEngine(mtf['4H'],symbol);
    const htfBias=htfResult.direction||'Neutral';
    const engineResult=runSMCEngine(candles,symbol,htfBias);
    engineResult.tf=tf; engineResult.htfBias=htfBias;
    engineResult.htfAligned = htfBias==='Neutral' ? true : (engineResult.direction === htfBias);
    // STRICT FILTER — downgrade CONFIRMED to TESTING if rules fail
    if(engineResult.status==='CONFIRMED'){
      if(settings.requireDisplacement && !engineResult.displacement?.isDisplacement) engineResult.status='TESTING';
      if(settings.requireSweep && !engineResult.liquidity?.liquiditySwept) engineResult.status='TESTING';
      if(settings.requireHTFAlignment && htfBias!=='Neutral' && engineResult.direction && htfBias!==engineResult.direction) engineResult.status='TESTING';
      if(settings.requireFreshZone && engineResult.orderBlocks?.[0]?.mitigated) engineResult.status='TESTING';
      if((engineResult.score?.total??0) < settings.minScore) engineResult.status='TESTING';
      if((engineResult.rr??0) < settings.minRR) engineResult.status='INVALIDATED';
    }
    if(engineResult.status==='CONFIRMED') addTrade({...engineResult, id:`${symbol}-${engineResult.entry}-${Date.now()}`, rulesSnapshot: settings.rulesFrozen ? settings.frozenRules : { minRR: settings.minRR, minScore: settings.minScore, requireSweep: settings.requireSweep, requireDisplacement: settings.requireDisplacement, requireHTFAlignment: settings.requireHTFAlignment, requireFreshZone: settings.requireFreshZone }, mode: settings.mode });
    if(engineResult.noTrade || (engineResult.status!=='CONFIRMED' && engineResult.status!=='TESTING')){ const out={...engineResult,mtf:summarizeMTF(mtf),aiExplanation:'No valid setup. Monitoring for confirmation.',source:'engine-only'}; setCached(cacheKey,tf,out); return res.json(out); }
    if(!settings.geminiEnabled){ const out={...engineResult,mtf:summarizeMTF(mtf),aiExplanation:engineResult.explanation,source:'engine-only (Gemini off)'}; setCached(cacheKey,tf,out); return res.json(out); }
    const ai=await interpretWithGemini(engineResult);
    const out={...engineResult,...ai,mtf:summarizeMTF(mtf),source:'engine+gemini-3.5-flash-lite'};
    setCached(cacheKey,tf,out); res.json(out);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});
router.get('/', async (req,res)=>{
  const settings=getSettings();
  const symbols=settings.symbols || SYMBOLS;
  const results=await Promise.allSettled(symbols.map(async s=>{
    const candles=await getCandles(s,'15m',100);
    const engine=runSMCEngine(candles,s,'Neutral');
    if(engine.status==='CONFIRMED' && settings.requireDisplacement && !engine.displacement?.isDisplacement) engine.status='TESTING';
    return { symbol:s, price:engine.price, status:engine.status, score:engine.score?.total??0, direction:engine.direction, bias4H:engine.trend, rr:engine.rr, setupType:engine.structure?.type, zoneType:engine.orderBlocks?.[0]?.type, hasSweep:engine.liquidity?.liquiditySwept };
  }));
  const list=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
  list.sort((a,b)=>{
    const rank={ CONFIRMED:0, TESTING:1, WAITING:2, INVALIDATED:3 };
    if(rank[a.status]!==rank[b.status]) return rank[a.status]-rank[b.status];
    if(b.score!==a.score) return b.score-a.score;
    return (b.rr||0)-(a.rr||0);
  });
  res.json(list.slice(0,20));
});
function summarizeMTF(mtf){ const out={}; for(const [tf,candles] of Object.entries(mtf)){ if(!candles.length){ out[tf]={direction:'Unknown'}; continue; } const r=runSMCEngine(candles,'MTF'); out[tf]={direction:r.direction,trend:r.trend,structure:r.structure?.type,score:r.score?.total}; } return out; }
export default router;