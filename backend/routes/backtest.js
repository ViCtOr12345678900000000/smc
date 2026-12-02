import { Router } from 'express';
import { getCandles } from '../services/marketData.js';
import { runSMCEngine } from '../engine/index.js';
const router=Router();
router.post('/', async (req,res)=>{
  const { symbol='XAUUSD', tf='15m', limit=500, minScore=11, minRR=2 } = req.body;
  try {
    const candles=await getCandles(symbol,tf,limit);
    const trades=[]; let equity=10000, peak=10000, maxDD=0; const equityCurve=[{day:0,equity}];
    let lastEntry = null; // FIX: Prevent taking same OB 5x in a row
    for(let i=100;i<candles.length-5;i++){
      const slice=candles.slice(0,i+1);
      // FIX: Was runSMCEngine(slice,symbol,'Neutral') — missing tf, always 15m
      const result=runSMCEngine(slice,symbol,'Neutral',tf);
      if(result.status!=='CONFIRMED') continue; if((result.score?.total??0)<minScore) continue; if((result.rr??0)<minRR) continue;
      // FIX: Skip if same entry as last trade (same zone re-triggered)
      if(lastEntry !== null && Math.abs(result.entry - lastEntry) < 0.01) continue;
      const future=candles.slice(i+1,i+21); let outcome='OPEN', pnlR=0, exitPrice=result.entry;
      for(const c of future){ if(result.direction==='Bullish'){ if(c.low<=result.sl){ outcome='LOSS'; pnlR=-1; exitPrice=result.sl; break; } if(c.high>=result.tp1){ outcome='WIN'; pnlR=result.rr; exitPrice=result.tp1; break; } } else { if(c.high>=result.sl){ outcome='LOSS'; pnlR=-1; exitPrice=result.sl; break; } if(c.low<=result.tp1){ outcome='WIN'; pnlR=result.rr; exitPrice=result.tp1; break; } } }
      if(outcome==='OPEN') continue;
      equity+=pnlR*100; peak=Math.max(peak,equity); maxDD=Math.min(maxDD,(equity-peak)/peak*100);
      equityCurve.push({day:trades.length+1,equity:Math.round(equity)});
      trades.push({id:`BT-${i}`,symbol,direction:result.direction,entry:result.entry,sl:result.sl,tp1:result.tp1,rr:result.rr,score:result.score.total,grade:result.score.grade,entryModel:result.entryModel,zoneSource:result.zoneSource,outcome,pnlR,exitPrice,time:new Date(candles[i].time).toISOString()});
      lastEntry = result.entry;
      i+=10;
    }
    const wins=trades.filter(t=>t.outcome==='WIN').length;
    res.json({symbol,tf,totalTrades:trades.length,wins,losses:trades.length-wins,winRate:trades.length?Math.round(wins/trades.length*1000)/10:0,netR:Math.round(trades.reduce((a,t)=>a+t.pnlR,0)*100)/100,finalEquity:equity,maxDrawdown:Math.round(maxDD*100)/100,equityCurve,trades:trades.slice(0,50)});
  } catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});
export default router;