import { Router } from 'express';
import { askTradeAdvisor, stripDataUrl } from '../services/tradeAdvisor.js';
import { friendlyGeminiMessage } from '../services/gemini.js';

const router = Router();

// POST /api/advisor/ask { trade, images: [base64 | dataURL] (max 2), message, history: [{role,text}], currentPrice }
router.post('/ask', async (req, res) => {
  try {
    const body = req.body || {};
    const images = (Array.isArray(body.images) ? body.images : []).slice(0, 2).map(stripDataUrl).filter(Boolean);
    const message = String(body.message || '').slice(0, 1500);
    if (!images.length && !message.trim()) return res.status(400).json({ error: 'Send a screenshot or a question.' });
    const history = (Array.isArray(body.history) ? body.history : []).slice(-12);
    const answer = await askTradeAdvisor({ trade: body.trade || {}, images, message, history, currentPrice: body.currentPrice ?? null });
    res.json({ answer });
  } catch (e) {
    res.status(500).json({ error: friendlyGeminiMessage(e.message) });
  }
});

export default router;
