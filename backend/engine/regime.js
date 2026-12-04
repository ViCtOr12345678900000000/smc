// backend/engine/regime.js
// Market Regime - Advisor only
export function runRegimeEngine({ candles1H=[], candles4H=[], candles1D=[] }={}){
  const candles = candles4H.length>=30 ? candles4H : candles1H;
  if(!candles || candles.length<30) return { regime:'UNKNOWN', geminiHint:'Regime unknown' };
  const closes = candles.map(c=>c.close);
  const first = closes[0], last = closes[closes.length-1];
  const range = Math.max(...candles.map(c=>c.high)) - Math.min(...candles.map(c=>c.low));
  const movePct = Math.abs(last-first)/first;
  const atrProxy = range / candles.length;
  // Simple regime: strong directional move + expanding range = TRENDING/EXPANSION, small move = RANGING/CONSOLIDATING
  let regime='RANGING', bias = last>first?'BULLISH':'BEARISH';
  if(movePct > 0.04) regime = last>first?'TRENDING_BULLISH':'TRENDING_BEARISH';
  else if(movePct > 0.02) regime='EXPANSION_'+bias;
  else if(movePct < 0.008) regime='CONSOLIDATING';
  // Reversal hint: last 5 candles opposite to prior 20
  const recent = closes.slice(-5), prior = closes.slice(-25,-5);
  const recentDir = recent[recent.length-1] > recent[0] ? 'BULLISH':'BEARISH';
  const priorDir = prior[prior.length-1] > prior[0] ? 'BULLISH':'BEARISH';
  if(recentDir!==priorDir && movePct>0.015) regime='REVERSAL_'+recentDir;
  return { regime, bias, movePct:+movePct.toFixed(4), summary:`Regime: ${regime} Bias: ${bias}`, geminiHint:`Regime=${regime}. ${regime.includes('RANGING')||regime.includes('CONSOLIDATING')?'Do NOT take breakout, require extra confirmation.':''} ${regime.includes('TRENDING')?'Trend continuation favoured.':''}` };
}