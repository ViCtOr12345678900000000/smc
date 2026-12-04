// backend/engine/breakout.js
// Breakout + Retest - Advisor only. Wick != breakout. Need CLOSE + acceptance + retest.
export function runBreakoutEngine({ candles=[], srZonesHTF=[] }={}){
  if(!candles || candles.length<5) return { events:[], geminiHint:'No breakout data' };
  const curr = candles[candles.length-1], prev = candles[candles.length-2];
  const events=[];
  for(const z of srZonesHTF||[]){
    const lvl = z.price ?? z.midpoint ?? null;
    if(lvl==null) continue;
    // Genuine breakout: prev close below, curr close above + curr close holds above
    if(prev.close < lvl && curr.close > lvl) events.push({ type:'BREAKOUT_BULLISH', level:lvl, status: curr.close>lvl?'ACCEPTANCE':'WICK_ONLY', note:'Close above resistance - check retest' });
    if(prev.close > lvl && curr.close < lvl) events.push({ type:'BREAKDOWN_BEARISH', level:lvl, status:'ACCEPTANCE', note:'Close below support - check retest' });
    // Failed: wicked beyond but closed back inside
    if(curr.high > lvl && curr.close < lvl && prev.close < lvl) events.push({ type:'FAILED_BREAKOUT', level:lvl, direction:'BEARISH', note:'Trap - wicked above, closed back below' });
    if(curr.low < lvl && curr.close > lvl && prev.close > lvl) events.push({ type:'FAILED_BREAKDOWN', level:lvl, direction:'BULLISH', note:'Trap - wicked below, closed back above' });
  }
  const genuine = events.find(e=>e.status==='ACCEPTANCE');
  return { events, genuine: genuine||null, summary: events.length? events.map(e=>`${e.type} @ ${e.level} ${e.status||''}`).join(' | ') : 'No breakout/breakdown', geminiHint: genuine ? `Genuine ${genuine.type} with acceptance. Wait for retest before CONFIRMED.` : events.length? `Only failed/wick breakouts - do NOT chase breakout.` : 'No breakout.' };
}