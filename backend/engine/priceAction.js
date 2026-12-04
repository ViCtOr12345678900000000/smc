// backend/engine/priceAction.js
// PROPER PRICE ACTION - Advisor only, Gemini decides
// Wraps existing displacement.js + adds location + follow-through
import { checkEngulfing, checkRejection } from './displacement.js';

function getBody(c){ return Math.abs(c.close - c.open); }
function getRange(c){ return c.high - c.low; }

function getLocation(price, zones=[]){
  for(const z of zones){
    const low = z.low ?? z.price ?? null;
    const high = z.high ?? z.price ?? null;
    if(low==null) continue;
    const lo = z.low ?? z.price, hi = z.high ?? z.price;
    const buf = Math.abs(hi-lo)*0.15 || 0;
    if(price >= lo-buf && price <= hi+buf) return { atZone:true, zoneName: z.name || z.type || z.source || 'S/R' };
  }
  return { atZone:false, zoneName:null };
}

export function runPriceActionEngine({ candles1H=[], candles4H=[], srZonesHTF=[], orderBlocks=[] }={}){
  const zones = [...(srZonesHTF||[]), ...(orderBlocks||[])];
  const candles = candles1H.length>=3 ? candles1H : candles4H;
  if(!candles || candles.length<3) return { patterns:[], summary:'Not enough candles', strongest:null, geminiHint:'No price action data' };
  const prev = candles[candles.length-2];
  const curr = candles[candles.length-1];
  const patterns = [];

  const eng = checkEngulfing(candles);
  if(eng.bullish || eng.bearish){
    const dir = eng.bullish ? 'BULLISH' : 'BEARISH';
    const loc = getLocation(curr.close, zones);
    patterns.push({ type: dir==='BULLISH'?'BULLISH_ENGULFING':'BEARISH_ENGULFING', direction:dir, strength: loc.atZone?'HIGH':'LOW', atZone:loc.atZone, zoneName:loc.zoneName, note: loc.atZone?'Engulfing AT zone':'Engulfing in middle of nowhere - ignore' });
  }
  const rej = checkRejection(candles);
  if(rej.bullish || rej.bearish){
    const dir = rej.bullish ? 'BULLISH' : 'BEARISH';
    const loc = getLocation(dir==='BULLISH'?curr.low:curr.high, zones);
    patterns.push({ type:'PIN_BAR_'+dir, direction:dir, pattern: dir==='BULLISH'?'HAMMER':'SHOOTING_STAR', strength: loc.atZone?'HIGH':'MEDIUM', atZone:loc.atZone, zoneName:loc.zoneName, note: loc.atZone?'Pin rejected zone - strong':'Pin but not at zone' });
  }
  // Inside / Outside
  if(curr.high < prev.high && curr.low > prev.low) patterns.push({ type:'INSIDE_BAR', direction:'NEUTRAL', strength:'MEDIUM', atZone:false, note:'Consolidation - wait for break' });
  if(curr.high > prev.high && curr.low < prev.low) patterns.push({ type:'OUTSIDE_BAR', direction: curr.close>curr.open?'BULLISH':'BEARISH', strength:'MEDIUM', atZone:false, note:'Expansion - volatility' });
  // Failed breakout
  for(const z of zones){
    const lo = z.low ?? z.price, hi = z.high ?? z.price;
    if(lo==null) continue;
    if(curr.high > hi && curr.close < hi) patterns.push({ type:'FAILED_BREAKOUT_BULLISH', direction:'BEARISH', strength:'HIGH', atZone:true, zoneName:z.name||'S/R', note:'Wicked above resistance, closed back below - trap' });
    if(curr.low < lo && curr.close > lo) patterns.push({ type:'FAILED_BREAKDOWN_BEARISH', direction:'BULLISH', strength:'HIGH', atZone:true, zoneName:z.name||'S/R', note:'Wicked below support, closed back above - trap' });
  }
  // Follow-through: signal candle = prev, confirmation = curr
  const signalDir = prev.close>prev.open?'BULLISH':'BEARISH';
  const currDir = curr.close>curr.open?'BULLISH':'BEARISH';
  const hasFollowThrough = signalDir===currDir && getBody(curr) > getBody(prev)*0.5;
  const strongest = patterns.find(p=>p.atZone && p.strength==='HIGH') || null;
  return {
    patterns, followThrough:{ hasFollowThrough, signalDir, nextDir:currDir, note: hasFollowThrough?'Follow-through confirmed':'No follow-through - weak' },
    strongest,
    summary: patterns.length===0 ? 'No clear price action at zone - do not force trade' : patterns.map(p=>`${p.type} ${p.atZone?'AT '+p.zoneName:'NOT AT ZONE'} - ${p.strength}`).join(' | '),
    geminiHint: strongest ? `Strong PA: ${strongest.type} AT ${strongest.zoneName}. Follow-through: ${hasFollowThrough?'YES':'NO'}` : 'No strong PA at zone. Do not confirm on pattern alone.'
  };
}