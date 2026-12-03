import { Router } from 'express';
import { getHistory, addTrade, updateTradeResult, getStats, deleteTrade, deleteDuplicates } from '../services/history.js';
const router = Router();

// INTEGRATED: Normalize every trade to score20 + fix stats.
function normalizeTrade(t) {
  const score20 = t.score20 ?? (typeof t.score === 'number' ? Math.round((t.score / 16) * 20) : t.score?.total) ?? 0;
  return { ...t, score20, score: { total: score20, grade: t.grade || t.score?.grade || 'C', label: t.finalDecision || t.score?.label || '' } };
}
function calcStats(trades) {
  const closed = trades.filter(t => ['WIN', 'LOSS', 'BE', 'CANCELLED'].includes(t.result));
  const open = trades.filter(t => !t.result || t.result === 'OPEN');
  const wins = closed.filter(t => t.result === 'WIN').length;
  const losses = closed.filter(t => t.result === 'LOSS').length;
  const totalRClosed = closed.reduce((a, t) => a + (Number(t.pnlR) || 0), 0);
  const openPotentialR = open.reduce((a, t) => a + (Number(t.rr) || 0), 0);
  return {
    total: trades.length,
    open: open.length,
    closed: closed.length,
    wins, losses,
    winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
    winRateLabel: closed.length ? `${((wins / closed.length) * 100).toFixed(1)}%` : '—',
    totalR: totalRClosed,
    openPotentialR,
    avgRR: closed.length ? totalRClosed / closed.length : 0,
  };
}

router.get('/', (req, res) => {
  const trades = getHistory().map(normalizeTrade);
  res.json({ trades, stats: calcStats(trades) });
});

// INTEGRATED: POST / — manual add, so a Telegram trade can be re-added after Render redeploy wipes history.json
// Used by TradeTracker -> "+ Add Telegram Trade Manually"
// NOTE: Must be BEFORE /:id routes? No — '/' is distinct from '/:id/close', so order here is safe.
router.post('/', (req, res) => {
  try {
    const t = req.body;
    if (!t?.symbol || t?.entry == null) return res.status(400).json({ error: 'symbol + entry required' });
    // Prevent duplicate restore: same symbol + entry + sl already in history
    const existing = getHistory().find(h => h.symbol === t.symbol && String(h.entry) === String(t.entry) && String(h.sl) === String(t.sl));
    if (existing) return res.json({ ok: true, alreadyExists: true, trade: normalizeTrade(existing) });
    const saved = addTrade({
      ...t,
      id: t.id || `${t.symbol}-${t.entry}-${Date.now()}`,
      status: t.status || 'CONFIRMED',
      validatedStatus: t.validatedStatus || 'CONFIRMED',
      timestamp: t.timestamp || new Date().toISOString(),
      source: t.source || 'manual-telegram-restore',
    });
    res.json({ ok: true, trade: saved ? normalizeTrade(saved) : normalizeTrade({ ...t }) });
  } catch (e) {
    console.error('Manual add trade:', e.message);
    res.status(500).json({ error: e.message });
  }
});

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
