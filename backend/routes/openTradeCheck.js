import { Router } from 'express';
import { getHistory } from '../services/history.js';
import { getLatestPrice } from '../services/priceWS.js';
import { pickReviewPrice, getBrokerPrice } from '../services/reviewPrice.js';
import { getCandles, getLatestProviderCandles } from '../services/marketData.js';
import { analyzeStructure } from '../engine/patterns.js';
import { reviewTrackedSetup } from '../services/openTradeReview.js';
import { friendlyGeminiMessage } from '../services/gemini.js';

const router = Router();

const closedOnly = list => (Array.isArray(list) ? list.filter(c => c && c.complete !== false) : []);
const trendToBias = t => (t === 'UP' ? 'BULLISH' : t === 'DOWN' ? 'BEARISH' : 'NEUTRAL');

// POST /api/open-trades/:id/review — manual Gemini check of one open trade; always sends the verdict to Telegram.
router.post('/api/open-trades/:id/review', async (req, res) => {
  try {
    const trades = await getHistory();
    const trade = trades.find(t => String(t.id) === String(req.params.id));
    if (!trade) return res.status(404).json({ error: 'Trade not found.' });
    const status = String(trade.result || trade.status || '').toUpperCase();
    if (status !== 'OPEN') return res.status(400).json({ error: 'Only open trades can be reviewed.' });

    const symbol = String(trade.symbol || '').toUpperCase();
    const feed = getLatestPrice(symbol);
    const lastMinute = (await getLatestProviderCandles(symbol, '1m', 3).catch(() => [])).at(-1) || null;
    const lastHour = closedOnly(await getCandles(symbol, '1H', 3)).pop() || null;
    const picked = pickReviewPrice({
      broker: getBrokerPrice(symbol),
      feed,
      minuteCandle: lastMinute ? { close: lastMinute.close, time: lastMinute.time } : null,
      hourCandle: lastHour ? { close: lastHour.close, time: lastHour.time } : null,
    });
    const livePrice = picked.price;
    const htfCandles = closedOnly(await getCandles(symbol, '4H', 120));
    const entryTf = trade.tf || trade.entryTf || '1H';
    const entryCandles = closedOnly(await getCandles(symbol, entryTf, 120));
    const htfBias = htfCandles.length >= 20 ? trendToBias(analyzeStructure(htfCandles).trend) : 'NEUTRAL';

    const result = await reviewTrackedSetup(trade, { livePrice, priceSource: picked.source, priceStale: picked.stale, htfBias, htfCandles, entryCandles }, { force: true });
    res.json({ action: result.action, sent: !!result.sent, thesis: result.thesis || null });
  } catch (e) {
    res.status(500).json({ error: friendlyGeminiMessage(e.message) });
  }
});

export default router;
