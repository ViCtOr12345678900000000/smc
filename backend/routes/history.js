import { Router } from 'express';
import { getHistory, updateTradeResult, getStats } from '../services/history.js';
const router=Router();
router.get('/', (req,res)=> res.json({ trades: getHistory(), stats: getStats() }));
router.post('/:id/close', (req,res)=>{ const { result, exitPrice, pnlR } = req.body; res.json(updateTradeResult(req.params.id, result, exitPrice, pnlR) || { error:'not found' }); });
export default router;