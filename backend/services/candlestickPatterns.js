// Deterministic OHLC candlestick pattern recognition. Caller must supply completed candles.
const v=(c,a,b)=>Number(c?.[a] ?? c?.[b]);
const o=c=>v(c,'open','o'), h=c=>v(c,'high','h'), l=c=>v(c,'low','l'), cl=c=>v(c,'close','c');
const valid=c=>[o(c),h(c),l(c),cl(c)].every(Number.isFinite)&&h(c)>=Math.max(o(c),cl(c))&&l(c)<=Math.min(o(c),cl(c))&&h(c)>l(c);
const bull=c=>cl(c)>o(c), bear=c=>cl(c)<o(c), body=c=>Math.abs(cl(c)-o(c)), range=c=>h(c)-l(c);
const upper=c=>h(c)-Math.max(o(c),cl(c)), lower=c=>Math.min(o(c),cl(c))-l(c), loc=c=>(cl(c)-l(c))/range(c);
const near=(a,b,t)=>Math.abs(a-b)<=t;
export function detectCandlestickPatterns(input=[]) {
 const cs=(Array.isArray(input)?input:[]).filter(valid), n=cs.length, out=[]; if(!n)return {patterns:[],bullish:[],bearish:[],neutral:[]};
 const a=cs[n-1], b=cs[n-2], c=cs[n-3], r=range(a), bodyRatio=body(a)/r, tol=r*0.12;
 // One-candle formations
 if(bodyRatio<=0.10 && lower(a)>=r*0.60 && upper(a)<=r*0.12) out.push(['Dragonfly Doji','BULLISH']);
 else if(bodyRatio<=0.10 && upper(a)>=r*0.60 && lower(a)<=r*0.12) out.push(['Gravestone Doji','BEARISH']);
 else if(bodyRatio<=0.12 && upper(a)>=r*0.30 && lower(a)>=r*0.30) out.push(['Long-Legged Doji','NEUTRAL']);
 else if(bodyRatio<=0.10) out.push(['Standard Doji','NEUTRAL']);
 if(lower(a)>=Math.max(body(a)*2,r*0.50) && loc(a)>=0.65) out.push(['Hammer','BULLISH']);
 if(upper(a)>=Math.max(body(a)*2,r*0.50) && loc(a)<=0.35) out.push(['Shooting Star','BEARISH']);
 if(upper(a)>=Math.max(body(a)*2,r*0.50) && loc(a)>=0.65) out.push(['Inverted Hammer','BULLISH']);
 if(lower(a)>=Math.max(body(a)*2,r*0.50) && loc(a)<=0.35) out.push(['Hanging Man','BEARISH']);
 if(bodyRatio>=0.88 && bull(a)) out.push(['Bullish Marubozu','BULLISH']);
 if(bodyRatio>=0.88 && bear(a)) out.push(['Bearish Marubozu','BEARISH']);
 // Two-candle formations
 if(b){
  const mid=(o(b)+cl(b))/2;
  if(bear(b)&&bull(a)&&o(a)<=cl(b)&&cl(a)>=o(b)&&body(a)>body(b)) out.push(['Bullish Engulfing','BULLISH']);
  if(bull(b)&&bear(a)&&o(a)>=cl(b)&&cl(a)<=o(b)&&body(a)>body(b)) out.push(['Bearish Engulfing','BEARISH']);
  if(bear(b)&&bull(a)&&o(a)>cl(b)&&cl(a)<o(b)&&body(a)<body(b)) out.push(['Bullish Harami','BULLISH']);
  if(bull(b)&&bear(a)&&o(a)<cl(b)&&cl(a)>o(b)&&body(a)<body(b)) out.push(['Bearish Harami','BEARISH']);
  if(bear(b)&&bull(a)&&o(a)<l(b)&&cl(a)>mid&&cl(a)<o(b)) out.push(['Piercing Line','BULLISH']);
  if(bull(b)&&bear(a)&&o(a)>h(b)&&cl(a)<mid&&cl(a)>o(b)) out.push(['Dark Cloud Cover','BEARISH']);
  if(near(l(a),l(b),Math.max(tol,range(b)*0.05))&&bull(a)) out.push(['Tweezer Bottom','BULLISH']);
  if(near(h(a),h(b),Math.max(tol,range(b)*0.05))&&bear(a)) out.push(['Tweezer Top','BEARISH']);
  if(h(a)<h(b)&&l(a)>l(b)) out.push(['Inside Bar','NEUTRAL']);
  if(h(a)>h(b)&&l(a)<l(b)) out.push(['Outside Bar',bull(a)?'BULLISH':bear(a)?'BEARISH':'NEUTRAL']);
 }
 // Three-candle formations
 if(b&&c){
  const small=x=>body(x)/range(x)<=0.30;
  if(bear(c)&&small(b)&&bull(a)&&cl(a)>(o(c)+cl(c))/2) out.push(['Morning Star','BULLISH']);
  if(bull(c)&&small(b)&&bear(a)&&cl(a)<(o(c)+cl(c))/2) out.push(['Evening Star','BEARISH']);
  if(bull(c)&&bull(b)&&bull(a)&&cl(a)>cl(b)&&cl(b)>cl(c)&&o(b)>=Math.min(o(c),cl(c))&&o(b)<=cl(c)&&o(a)>=Math.min(o(b),cl(b))&&o(a)<=cl(b)) out.push(['Three White Soldiers','BULLISH']);
  if(bear(c)&&bear(b)&&bear(a)&&cl(a)<cl(b)&&cl(b)<cl(c)&&o(b)<=Math.max(o(c),cl(c))&&o(b)>=cl(c)&&o(a)<=Math.max(o(b),cl(b))&&o(a)>=cl(b)) out.push(['Three Black Crows','BEARISH']);
  if(bear(c)&&bull(b)&&bull(a)&&cl(b)>h(c)&&cl(a)>h(b)) out.push(['Three Inside Up','BULLISH']);
  if(bull(c)&&bear(b)&&bear(a)&&cl(b)<l(c)&&cl(a)<l(b)) out.push(['Three Inside Down','BEARISH']);
 }
 const unique=[...new Map(out.map(x=>[x[0],x])).values()];
 return {patterns:unique.map(x=>x[0]),bullish:unique.filter(x=>x[1]==='BULLISH').map(x=>x[0]),bearish:unique.filter(x=>x[1]==='BEARISH').map(x=>x[0]),neutral:unique.filter(x=>x[1]==='NEUTRAL').map(x=>x[0]),latestCandle:a};
}
