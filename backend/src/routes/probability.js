import { Router } from 'express';
import { calibrationMetrics, chronologicalSplit, groupPerformance, labelForwardOutcome, summarizeCohort } from '../services/probability.js';
export const probabilityRouter=Router();

probabilityRouter.post('/label-outcome',(req,res)=>res.json(labelForwardOutcome(req.body??{})));
probabilityRouter.post('/evaluate',(req,res)=>{
  const records=req.body?.records;
  if(!Array.isArray(records)||records.length>100000) return res.status(400).json({error:'INVALID_RECORDS',message:'records must be an array of at most 100000 observations.'});
  const split=chronologicalSplit(records,req.body?.trainFraction??0.7);
  if(split.status!=='OK') return res.status(422).json({error:split.status});
  const dimensions=['strategy','symbol','timeframe','session','regime'];
  const byDimension=groupPerformance(split.train,dimensions,{minSamples:req.body?.minSamples??100});
  const testSummary=summarizeCohort(split.test,{minSamples:req.body?.minSamples??100});
  const calibration=calibrationMetrics(split.test,{bins:req.body?.calibrationBins??10,minSamples:req.body?.minCalibrationSamples??30});
  res.json({status:'RESEARCH_EVALUATED',methodologyVersion:'pti-probability-0.6.0',split:{method:split.method,trainSize:split.train.length,testSize:split.test.length,trainEndsAt:split.train.at(-1)?.timestamp??null,testStartsAt:split.test[0]?.timestamp??null},trainingCohorts:byDimension,holdoutPerformance:testSummary,holdoutCalibration:calibration,publication:{probabilityAuthorized:false,reason:'Research evaluation only. A calibrated out-of-sample model and sufficient independent evidence are required before publishing forward probabilities.'},limitations:['Records must represent independently resolved, non-overlapping or correctly clustered trades.','Predictions used for calibration must have been recorded before outcomes were known.','This endpoint does not train a predictive model or claim a tradable edge.','No transaction costs can be inferred unless already reflected in supplied R-multiples.']});
});
