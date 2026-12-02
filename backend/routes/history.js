import { Router } from 'express';
import { getHistory, updateTradeResult, getStats, deleteTrade, deleteDuplicates } from '../services/history.js';
const router = Router();
router.get('/', (req, res) => res.json({ trades: getHistory(), stats: getStats() }));
router.post('/:id/close', (req, res) => {
  const { result, exitPrice, pnlR } = req.body;
  res.json(updateTradeResult(req.params.id, result, exitPrice, pnlR) || { error: 'not found' });
});
router.post('/:id/be', (req, res) => {
  res.json(updateTradeResult(req.params.id, 'BE', null, null, { moveSLToBE: true }) || { error: 'not found' });
});
router.post('/:id/cancel', (req, res) => {
  res.json(updateTradeResult(req.params.id, 'CANCELLED', null, 0) || { error: 'not found' });
});
router.delete('/duplicates', (req, res) => res.json(deleteDuplicates()));
router.delete('/:id', (req, res) => res.json({ trades: deleteTrade(req.params.id) }));
export default router;