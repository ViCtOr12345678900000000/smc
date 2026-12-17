/** Statistical utilities for research. None of these functions turns a candidate into a live signal. */
export function wilsonInterval(wins, total, z = 1.96) {
  if (!Number.isInteger(wins) || !Number.isInteger(total) || total <= 0 || wins < 0 || wins > total) return { low: null, high: null };
  const p = wins / total, z2 = z * z, d = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / d;
  const margin = z * Math.sqrt((p * (1 - p) / total) + z2 / (4 * total * total)) / d;
  return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

export function labelForwardOutcome({ direction, entry, stop, target, candles }) {
  if (!['BULLISH','BEARISH'].includes(direction) || ![entry,stop,target].every(Number.isFinite) || !Array.isArray(candles)) return { status:'INVALID_INPUT', outcome:null, barsToOutcome:null };
  if ((direction === 'BULLISH' && !(stop < entry && target > entry)) || (direction === 'BEARISH' && !(target < entry && stop > entry))) return { status:'INVALID_LEVELS', outcome:null, barsToOutcome:null };
  if (!candles.length) return { status:'INVALID_INPUT', outcome:null, barsToOutcome:null };
  for (let i=0;i<candles.length;i++) {
    const c=candles[i];
    if (![c?.open,c?.high,c?.low,c?.close].every(Number.isFinite) || c.high<c.low) return { status:'INVALID_CANDLES', outcome:null, barsToOutcome:null };
    const stopHit = direction==='BULLISH' ? c.low<=stop : c.high>=stop;
    const targetHit = direction==='BULLISH' ? c.high>=target : c.low<=target;
    // OHLC cannot reveal intrabar order. Resolve same-bar collisions conservatively as a loss.
    if (stopHit && targetHit) return { status:'RESOLVED', outcome:'LOSS', barsToOutcome:i+1, ambiguity:'STOP_AND_TARGET_SAME_CANDLE_STOP_ASSUMED_FIRST' };
    if (stopHit) return { status:'RESOLVED', outcome:'LOSS', barsToOutcome:i+1, ambiguity:null };
    if (targetHit) return { status:'RESOLVED', outcome:'WIN', barsToOutcome:i+1, ambiguity:null };
  }
  return { status:'UNRESOLVED', outcome:null, barsToOutcome:null };
}

export function summarizeCohort(records, { minSamples=100 }={}) {
  const valid=records.filter(r=>r && ['WIN','LOSS'].includes(r.outcome));
  const wins=valid.filter(r=>r.outcome==='WIN').length, total=valid.length;
  return { sampleSize:total, wins, losses:total-wins, observedWinRate:total?wins/total:null, confidence95:wilsonInterval(wins,total), status:total>=minSamples?'RESEARCHABLE':'INSUFFICIENT_SAMPLE', minimumSamples:minSamples, expectancyR:total && valid.every(r=>Number.isFinite(r.rMultiple))?valid.reduce((s,r)=>s+r.rMultiple,0)/total:null };
}

export function groupPerformance(records, dimensions=['strategy','symbol','timeframe','session','regime'], options={}) {
  const output={};
  for (const dimension of dimensions) {
    const groups=new Map();
    for (const r of records) { const key=r?.[dimension] ?? 'UNKNOWN'; if(!groups.has(key)) groups.set(key,[]); groups.get(key).push(r); }
    output[dimension]=Object.fromEntries([...groups].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([k,v])=>[k,summarizeCohort(v,options)]));
  }
  return output;
}

export function chronologicalSplit(records, trainFraction=0.7) {
  if (!Array.isArray(records) || !(trainFraction>0 && trainFraction<1)) return {status:'INVALID_INPUT',train:[],test:[]};
  const sorted=[...records].sort((a,b)=>Number(a.timestamp)-Number(b.timestamp));
  const cut=Math.floor(sorted.length*trainFraction);
  return {status:sorted.length>=2?'OK':'INSUFFICIENT_DATA',train:sorted.slice(0,cut),test:sorted.slice(cut),cutIndex:cut,method:'CHRONOLOGICAL_NO_SHUFFLE'};
}

export function calibrationMetrics(records, { bins=10, minSamples=30 }={}) {
  const valid=records.filter(r=>Number.isFinite(r.predictedProbability)&&r.predictedProbability>=0&&r.predictedProbability<=1&&['WIN','LOSS'].includes(r.outcome));
  if (!Number.isInteger(bins)||bins<2||bins>20) return {status:'INVALID_BINS',sampleSize:valid.length,brierScore:null,bins:[]};
  const brier=valid.length?valid.reduce((s,r)=>s+(r.predictedProbability-(r.outcome==='WIN'?1:0))**2,0)/valid.length:null;
  const buckets=Array.from({length:bins},()=>[]);
  for(const r of valid) buckets[Math.min(bins-1,Math.floor(r.predictedProbability*bins))].push(r);
  const results=buckets.map((items,i)=>({lower:i/bins,upper:(i+1)/bins,sampleSize:items.length,meanPredicted:items.length?items.reduce((s,r)=>s+r.predictedProbability,0)/items.length:null,observedWinRate:items.length?items.filter(r=>r.outcome==='WIN').length/items.length:null}));
  return {status:valid.length>=minSamples?'EVALUATED':'INSUFFICIENT_SAMPLE',sampleSize:valid.length,brierScore:brier,bins:results,limitations:['Calibration requires genuinely out-of-sample predictions recorded before outcomes were known.','Small bins are noisy; empty bins are not evidence of calibration.']};
}

export function estimateSetupProbability({ wins, total, outOfSampleValidated=false, calibrated=false, minSamples=100 }) {
  const interval=wilsonInterval(wins,total);
  if(!Number.isInteger(total)||total<minSamples||!Number.isInteger(wins)||wins<0||wins>total) return {status:'NOT_ESTIMABLE',probability:null,observedRate:total>0&&Number.isFinite(wins)?wins/total:null,interval,sampleSize:total,reason:'INSUFFICIENT_OR_INVALID_SAMPLE'};
  if(!outOfSampleValidated||!calibrated) return {status:'RESEARCH_ONLY',probability:null,observedRate:wins/total,interval,sampleSize:total,reason:'OUT_OF_SAMPLE_VALIDATION_AND_CALIBRATION_REQUIRED'};
  return {status:'ESTIMATED',probability:wins/total,observedRate:wins/total,interval,sampleSize:total,reason:'VALIDATED_HISTORICAL_COHORT'};
}
