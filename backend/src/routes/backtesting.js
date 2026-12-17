import { Router } from 'express';
import { evaluateBacktest } from '../services/backtesting.js';
export const backtestingRouter = Router();
backtestingRouter.post('/evaluate',(req,res)=>{
  const records=req.body?.records;
  if(!Array.isArray(records)||records.length>100000) return res.status(400).json({error:'INVALID_RECORDS',message:'records must be an array of at most 100000 observations.'});
  const result=evaluateBacktest(records,req.body?.options??{});
  if(result.status==='INSUFFICIENT_DATA') return res.status(422).json(result);
  res.json(result);
});
