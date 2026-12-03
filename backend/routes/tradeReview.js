// backend/routes/tradeReview.js — NO npm install, uses fetch to Gemini REST API
import express from 'express';
const router = express.Router();

router.post('/api/trade-review', async (req, res) => {
  try {
    const { trade, imageBase64, question } = req.body;
    if (!trade || !imageBase64) return res.status(400).json({ error: 'Trade + screenshot required' });
    if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: 'GEMINI_API_KEY missing on Render' });

    const base64 = imageBase64.split(',')[1];
    const mime = imageBase64.match(/data:(.*?);/)?.[1] || 'image/png';

    const prompt = `
You are a trading risk coach. Look at the user's broker screenshot + trade below.
TRADE: Symbol ${trade.symbol}, Direction ${trade.direction}, Entry ${trade.entry}, SL ${trade.sl}, TP1 ${trade.tp1}, TP2 ${trade.tp2}, Status ${trade.status}
USER QUESTION: ${question || 'Should I set this trade to Breakeven (BE) or not?'}
From the screenshot find: current price, floating P/L, how far price moved from entry toward TP1, is price at a zone/structure that might reverse.
Return JSON ONLY, no markdown:
{"verdict":"MOVE_TO_BE"|"HOLD_SL"|"CLOSE_PARTIAL_THEN_BE"|"CLOSE_NOW","confidence":0-100,"reason":"2-3 sentences referencing what you see","currentPriceSeen":number|null,"distanceToTP1_pct":number|null,"riskNote":"what could go wrong if they move to BE now","action":"exact instruction e.g. Move SL to 3647.24 (entry)"}
`;

    // Same model family as your scanner — gemini-3.5-flash-lite style endpoint, no SDK
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: base64 } }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    });
    const j = await r.json();
    if (!r.ok) return res.status(500).json({ error: 'Gemini failed', detail: j?.error?.message || 'unknown' });
    const text = j.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    res.json(JSON.parse(text.replace(/```json|```/g, '').trim()));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Gemini review failed', detail: e.message });
  }
});

export default router;
