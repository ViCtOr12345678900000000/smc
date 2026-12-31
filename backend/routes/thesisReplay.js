import { Router } from 'express';
import { getHistory } from '../services/history.js';
import { getCandles } from '../services/marketData.js';
import { evaluateThesis } from '../services/thesisRules.js';

const router = Router();

// Epoch milliseconds from a candle time (seconds, milliseconds or ISO string).
const toMs = t => (typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t));

// GET /api/journal/replay — replays the thesis rules over closed trades and checks whether a warning came before each loss.
// Uses the same rules as live reviews (4H bias is not replayed, so FAILED comes from stop and zone breaks only).
router.get('/api/journal/replay', async (req, res) => {
  try {
    const trades = (await getHistory()).filter(t => {
      const r = String(t.result || t.status || '').toUpperCase();
      return r && r !== 'OPEN' && r !== 'CANCELLED' && r !== 'CANCELED';
    });
    const rows = [];
    for (const t of trades) {
      const symbol = String(t.symbol || '').toUpperCase();
      const tf = t.tf || t.entryTf || '1H';
      const candles = ((await getCandles(symbol, tf, 1000).catch(() => [])) || []).filter(c => c && c.complete !== false);
      const opened = Date.parse(t.createdAt || t.timestamp || '');
      if (!Number.isFinite(opened) || candles.length < 3) {
        rows.push({ id: t.id, symbol, result: t.result, pnlR: t.pnlR ?? null, note: 'not enough candle history' });
        continue;
      }
      let firstWeakened = null, firstFailed = null;
      for (let i = 2; i < candles.length; i++) {
        if (toMs(candles[i].time) < opened) continue;
        const rule = evaluateThesis({ trade: t, candles: candles.slice(0, i + 1) }).rule;
        const at = toMs(candles[i].time);
        if (rule === 'FAILED' && firstFailed == null) { firstFailed = at; break; }
        if (rule === 'WEAKENED' && firstWeakened == null) firstWeakened = at;
      }
      const r = String(t.result || '').toUpperCase();
      const lost = r === 'LOSS' || r === 'STOP' || (Number(t.pnlR) < 0);
      rows.push({
        id: t.id, symbol, result: t.result, pnlR: t.pnlR ?? null,
        firstWeakenedAt: firstWeakened ? new Date(firstWeakened).toISOString() : null,
        firstFailedAt: firstFailed ? new Date(firstFailed).toISOString() : null,
        warnedBeforeLoss: lost && (firstWeakened != null || firstFailed != null),
        lost,
      });
    }
    const scored = rows.filter(r => r.lost !== undefined);
    const losses = scored.filter(r => r.lost);
    const summary = {
      closedTrades: rows.length,
      losses: losses.length,
      lossesWithWarningBefore: losses.filter(r => r.warnedBeforeLoss).length,
      winsWithWarning: scored.filter(r => !r.lost && (r.firstWeakenedAt || r.firstFailedAt)).length,
      note: 'Trades without a saved zone are judged on stop, 4H-free rules only. Candle history is limited to the latest 1000 bars.',
    };
    res.json({ summary, trades: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
