import { Router } from 'express';
import { runBacktest } from '../services/backtest.js';

const router = Router();

const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];

// Same grading as frontend — route is source of truth for byGrade
function gradeForTrade(t) {
  if (t.grade) return t.grade;
  const s = Number(t.score ?? 0);
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
}

function computeByGrade(trades) {
  const byGrade = {};
  for (const t of trades || []) {
    const g = gradeForTrade(t);
    if (!byGrade[g]) byGrade[g] = { trades: 0, wins: 0, netR: 0 };
    byGrade[g].trades++;
    if (t.outcome === 'WIN') byGrade[g].wins++;
    byGrade[g].netR = Math.round((byGrade[g].netR + Number(t.pnlR || 0)) * 100) / 100;
  }
  for (const g of Object.keys(byGrade)) {
    byGrade[g].winRate = byGrade[g].trades ? Math.round((byGrade[g].wins / byGrade[g].trades) * 100) : 0;
  }
  return byGrade;
}

// Prevent two full 2000-candle backtests running at once —
// GET in a browser / bot / double-click would otherwise hammer Twelve Data
let running = false;

// INTEGRATED: Route is thin. All logic lives in services/backtest.js.
// Frontend (BacktestPage.jsx) calls this and gets the exact shape it renders.
// POST /api/backtest { symbol, tf, limit, minScore, minRR }
// GET  /api/backtest?symbol=XAUUSD&tf=1H also works for quick test in browser.
router.all('/', async (req, res) => {
  try {
    const body = req.body || {};
    const q = req.query || {};
    const symbol = String(body.symbol || q.symbol || 'XAUUSD').toUpperCase().trim();
    const tf = body.tf || q.tf || '1H';
    const limit = Number(body.limit ?? q.limit ?? 2000);
    const minScore = body.minScore != null ? Number(body.minScore) : q.minScore != null ? Number(q.minScore) : undefined;
    const minRR = body.minRR != null ? Number(body.minRR) : q.minRR != null ? Number(q.minRR) : undefined;
    const costs = body.costs && typeof body.costs === 'object' ? body.costs : {};
    for (const key of ['spreadR','slippageR','commissionR']) {
      if (costs[key] != null && (!Number.isFinite(Number(costs[key])) || Number(costs[key]) < 0 || Number(costs[key]) > 1)) return res.status(400).json({ error: `costs.${key} must be between 0 and 1 R` });
    }

    // Symbol allowlist — same as Settings + BacktestPage. Typo ("XAU", "GOLD") = 400, not 0 trades.
    if (!ALLOWED_SYMBOLS.includes(symbol)) return res.status(400).json({ error: `symbol must be one of ${ALLOWED_SYMBOLS.join(', ')}` });
    if (!['1H','4H','1D','1W'].includes(tf)) return res.status(400).json({ error: 'tf must be 1H/4H/1D/1W' });
    // NaN / range validation — Number("abc") = NaN used to slip through (NaN < 100 is false)
    if (!Number.isFinite(limit) || limit < 100 || limit > 5000) return res.status(400).json({ error: 'limit must be 100-5000' });
    if (minScore != null && (!Number.isFinite(minScore) || minScore < 0 || minScore > 20)) return res.status(400).json({ error: 'minScore must be 0-20' });
    if (minRR != null && (!Number.isFinite(minRR) || minRR < 1 || minRR > 5)) return res.status(400).json({ error: 'minRR must be 1-5' });

    if (running) return res.status(429).json({ error: 'Backtest already running — wait for it to finish' });
    running = true;
    try {
      const result = await runBacktest({ symbol, tf, limit, minScore, minRR, costs });
      // Guarantee byGrade — Analytics + BacktestPage depend on it. Compute here if service didn't.
      if (!result.byGrade && Array.isArray(result.trades)) result.byGrade = computeByGrade(result.trades);
      res.json(result);
    } finally {
      running = false;
    }
  } catch (e) {
    console.error('Backtest route:', e.message);
    res.status(500).json({ error: e.message });
  }
});

export default router;