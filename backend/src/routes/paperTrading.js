import { Router } from 'express';
export function createPaperTradingRouter(journal) {
  const router = Router();
  router.post('/observations', async (req,res,next) => { try { const result=await journal.add(req.body); const code=result.status==='RECORDED'?201:result.status==='DUPLICATE'?409:400; res.status(code).json(result); } catch(e) { next(e); } });
  router.get('/history', async (_req,res,next) => { try { res.json({ records: await journal.history() }); } catch(e) { next(e); } });
  router.get('/summary', async (req,res,next) => { try { res.json(await journal.summary({ minSamples:Number(req.query.minSamples)||100, minCalibrationSamples:Number(req.query.minCalibrationSamples)||30 })); } catch(e) { next(e); } });
  return router;
}
