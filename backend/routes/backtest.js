import { Router } from 'express';
import { runBacktest } from '../services/backtest.js';

const router = Router();

// INTEGRATED: Route is thin. All logic lives in services/backtest.js.
// Frontend (BacktestPage.jsx) calls this and gets the exact shape it renders.
// POST /api/backtest { symbol, tf, limit, minScore, minRR }
// GET  /api/backtest?symbol=XAUUSD&tf=1H also works for quick test in browser.
router.all('/', async (req, res) => {
  try {
    const body = req.body || {};
    const q = req.query || {};
    const symbol = (body.symbol || q.symbol || 'XAUUSD').toUpperCase();
    const tf = body.tf || q.tf || '1H';
    const limit = Number(body.limit || q.limit || 2000);
    const minScore = body.minScore != null ? Number(body.minScore) : q.minScore != null ? Number(q.minScore) : undefined;
    const minRR = body.minRR != null ? Number(body.minRR) : q.minRR != null ? Number(q.minRR) : undefined;

    if (limit < 100 || limit > 5000) return res.status(400).json({ error: 'limit must be 100-5000' });
    if (!['5m','15m','30m','1H','4H'].includes(tf)) return res.status(400).json({ error: 'tf must be 5m/15m/30m/1H/4H' });

    const result = await runBacktest({ symbol, tf, limit, minScore, minRR });
    res.json(result);
  } catch (e) {
    console.error('Backtest route:', e.message);
    res.status(500).json({ error: e.message });
  }
});

export default router;