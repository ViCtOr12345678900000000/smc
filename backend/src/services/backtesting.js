import { calibrationMetrics, chronologicalSplit, summarizeCohort, groupPerformance } from './probability.js';

const finite = Number.isFinite;
export function applyTransactionCosts(record) {
  const risk = record?.riskDistance;
  const grossR = record?.grossR;
  const costs = ['spreadCost','slippageCost','commissionCost'].map(k => record?.[k] ?? 0);
  if (!finite(risk) || risk <= 0 || !finite(grossR) || costs.some(v => !finite(v) || v < 0))
    return { status:'INVALID_COST_INPUT', netR:null, costR:null };
  const totalCost = costs.reduce((a,b)=>a+b,0);
  const costR = totalCost / risk;
  return { status:'OK', totalCost, costR, netR:grossR-costR };
}

export function evaluateBacktest(records, options={}) {
  if (!Array.isArray(records) || records.length < 2) return { status:'INSUFFICIENT_DATA', sampleSize:records?.length ?? 0 };
  const minSamples = options.minSamples ?? 100;
  const normalized = [];
  const rejected = [];
  for (const [index, r] of records.entries()) {
    if (!r || !finite(Number(r.timestamp)) || !['WIN','LOSS'].includes(r.outcome) || !finite(r.grossR) || !finite(r.riskDistance) || r.riskDistance <= 0) {
      rejected.push({ index, reason:'INVALID_OR_UNRESOLVED_RECORD' }); continue;
    }
    const cost = applyTransactionCosts(r);
    if (cost.status !== 'OK') { rejected.push({ index, reason:cost.status }); continue; }
    normalized.push({ ...r, timestamp:Number(r.timestamp), costR:cost.costR, netR:cost.netR, netOutcome:cost.netR > 0 ? 'WIN' : 'LOSS' });
  }
  normalized.sort((a,b)=>a.timestamp-b.timestamp);
  if (normalized.length < 2) return { status:'INSUFFICIENT_VALID_RECORDS', sampleSize:normalized.length, rejected };
  const split = chronologicalSplit(normalized, options.trainFraction ?? 0.7);
  if (split.status !== 'OK') return { status:split.status, rejected };
  const holdout = split.test;
  const wins = holdout.filter(r=>r.netR>0).length;
  const total = holdout.length;
  const netR = holdout.reduce((s,r)=>s+r.netR,0);
  const grossR = holdout.reduce((s,r)=>s+r.grossR,0);
  const avg = total ? netR/total : null;
  const downside = holdout.filter(r=>r.netR<0).reduce((s,r)=>s+Math.abs(r.netR),0);
  const upside = holdout.filter(r=>r.netR>0).reduce((s,r)=>s+r.netR,0);
  const equity=[]; let cumulative=0, peak=0, maxDrawdown=0;
  for (const r of holdout) { cumulative+=r.netR; peak=Math.max(peak,cumulative); maxDrawdown=Math.max(maxDrawdown,peak-cumulative); equity.push({timestamp:r.timestamp,cumulativeR:cumulative}); }
  const calibration = calibrationMetrics(holdout,{bins:options.calibrationBins??10,minSamples:options.minCalibrationSamples??30});
  const walkForward = walkForwardEvaluation(normalized,{folds:options.folds??5,minTrainSize:options.minTrainSize??50});
  return {
    status: total >= minSamples ? 'HOLDOUT_RESEARCHABLE' : 'INSUFFICIENT_HOLDOUT_SAMPLE',
    methodologyVersion:'pti-backtest-1.7.0',
    split:{method:split.method,trainSize:split.train.length,holdoutSize:total,trainEndsAt:split.train.at(-1)?.timestamp??null,holdoutStartsAt:holdout[0]?.timestamp??null},
    holdout:{sampleSize:total,netWinRate:total?wins/total:null,netExpectancyR:avg,profitFactor:downside?upside/downside:(upside>0?null:0),grossR,netR,totalCostsR:holdout.reduce((s,r)=>s+r.costR,0),maxDrawdownR:maxDrawdown,equityCurve:equity,groups:groupPerformance(holdout,['strategy','symbol','timeframe','session','regime'],{minSamples})},
    calibration,
    walkForward,
    rejectedRecords:rejected,
    publication:{probabilityAuthorized:false,signalsAuthorized:false,reason:'Backtest output is research evidence only; no predictive probability or trade authorization is produced.'},
    limitations:['Use predictions recorded before each outcome; never reconstruct historical predictions using future data.','Overlapping trades and correlated signals require clustering or portfolio-level simulation.','Costs must be supplied in the same price units as riskDistance; slippage and spread assumptions materially affect results.','OHLC same-candle stop/target collisions must be resolved conservatively or with lower-timeframe data.']
  };
}

export function walkForwardEvaluation(records,{folds=5,minTrainSize=50}={}) {
  const sorted=[...records].sort((a,b)=>a.timestamp-b.timestamp);
  if (!Number.isInteger(folds)||folds<2||folds>20||!Number.isInteger(minTrainSize)||minTrainSize<2) return {status:'INVALID_CONFIGURATION',folds:[]};
  const testSize=Math.floor((sorted.length-minTrainSize)/folds);
  if (testSize<1 || sorted.length < minTrainSize+folds) return {status:'INSUFFICIENT_DATA',folds:[],requiredAtLeast:minTrainSize+folds};
  const results=[];
  for(let i=0;i<folds;i++){
    const trainEnd=minTrainSize+i*testSize;
    const testEnd=i===folds-1?sorted.length:Math.min(sorted.length,trainEnd+testSize);
    const train=sorted.slice(0,trainEnd), test=sorted.slice(trainEnd,testEnd);
    results.push({fold:i+1,trainSize:train.length,testSize:test.length,trainEndsAt:train.at(-1)?.timestamp??null,testStartsAt:test[0]?.timestamp??null,testNetExpectancyR:test.length?test.reduce((s,r)=>s+r.netR,0)/test.length:null,testNetR:test.reduce((s,r)=>s+r.netR,0)});
  }
  return {status:'COMPLETED',method:'EXPANDING_WINDOW_CHRONOLOGICAL',folds:results,aggregateTestNetR:results.reduce((s,r)=>s+r.testNetR,0),warning:'Walk-forward folds are descriptive holdouts, not proof of future profitability.'};
}
