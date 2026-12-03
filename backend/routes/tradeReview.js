import express from 'express';
const router = express.Router();

// INTEGRATED FIX: This was hardcoded to gemini-2.0-flash (dead — Google 404s it).
// Now uses SAME 3.x chain as decider + Ask-Gemini.
// - NO `model` in body (that caused 400 "unexpected model name format")
// - NO temperature (rejected for 3.5 / 3.6)
// - thinkingLevel UPPERCASE "MINIMAL"
// - Strips data:image/... prefix before sending to Gemini
// - INTEGRATED FIX v3: gemini-3.8-flash REJECTS thinkingLevel MINIMAL with 400.
//   Skip thinkingConfig for 3.8, retry without thinking if Google complains.
const TRADE_REVIEW_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];

async function callTradeReviewGemini(systemPrompt, userPrompt, imageBase64) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY missing in env');
  // Strip "data:image/png;base64," prefix if frontend sent a data URL
  const cleanB64 = String(imageBase64 || '').replace(/^data:image\/\w+;base64,/, '');
  const errors = [];
  for (const model of TRADE_REVIEW_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const parts = [];
      if (cleanB64) parts.push({ inlineData: { mimeType: 'image/png', data: cleanB64 } });
      parts.push({ text: userPrompt });

      const buildBody = (withThinking) => ({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: withThinking
          ? { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'MINIMAL' } }
          : { responseMimeType: 'application/json' },
      });

      const supportsThinking = !String(model).toLowerCase().includes('3.8');

      let res = await fetch(`${url}?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(supportsThinking)),
      });

      if (!res.ok) {
        const errText = (await res.text()).slice(0, 300);
        const isThinkingErr = errText.toLowerCase().includes('thinking level') || errText.toLowerCase().includes('thinkingconfig');
        if (isThinkingErr && supportsThinking) {
          console.log(`⚠️ Trade-Review ${model} rejected thinkingConfig, retrying without it...`);
          res = await fetch(`${url}?key=${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildBody(false)),
          });
          if (!res.ok) throw new Error(`Gemini ${res.status} [${model}]: ${(await res.text()).slice(0, 300)}`);
        } else {
          throw new Error(`Gemini ${res.status} [${model}]: ${errText}`);
        }
      }
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error(`No text [${model}]`);
      return { text, model };
    } catch (e) {
      errors.push(e.message);
      console.log(`Trade-Review ${model} failed: ${e.message.slice(0, 150)}`);
      continue;
    }
  }
  throw new Error(`All Trade-Review models failed: ${errors.join(' | ')}`);
}

router.post('/api/trade-review', async (req, res) => {
  try {
    const { trade = {}, imageBase64 = '', question = 'Should I set this trade to BE or not?' } = req.body || {};
    if (!imageBase64) return res.status(400).json({ verdict: 'ERROR', error: 'No screenshot sent', detail: 'Paste / upload your broker screenshot first.' });
    if (!trade?.entry || !trade?.sl) return res.status(400).json({ verdict: 'ERROR', error: 'No trade selected', detail: 'Select a trade from Tracker first.' });

    const entry = Number(trade.entry);
    const sl = Number(trade.sl);
    const tp1 = trade.tp1 != null ? Number(trade.tp1) : null;
    const tp2 = trade.tp2 != null ? Number(trade.tp2) : null;
    const risk = Math.abs(entry - sl);

    const systemPrompt = `You are a disciplined trade-management assistant. You are shown a BROKER SCREENSHOT (Binance) + trade data.
Your ONLY job: look at the screenshot, read the CURRENT PRICE + floating P/L you can actually SEE, and decide if this trade should be moved to breakeven.
Rules:
- NEVER invent price. If you cannot read price clearly from screenshot, say verdict HOLD_SL + reason "could not read price".
- MOVE_TO_BE ONLY if price has moved at least 1.0x risk in profit AND has NOT yet hit TP1, AND a retest of entry would still be a valid thesis. Do NOT move to BE if price is still near entry (you will get wicked out).
- CLOSE_PARTIAL_THEN_BE if price is >1.5x risk in profit and approaching TP1 / resistance.
- CLOSE_NOW only if screenshot shows price beyond SL / invalidation, or thesis clearly broken.
- HOLD_SL otherwise.
- Use trade direction to judge profit: BUY/Bullish = profit if price > entry. SELL/Bearish = profit if price < entry.
- Keep reason to 2-3 sentences, mention price you saw + distance to TP1.
Return STRICT JSON ONLY.`;

    const userPrompt = `Question: ${question}
Trade: ${JSON.stringify({ symbol: trade.symbol, direction: trade.direction, entry, sl, tp1, tp2, status: trade.status || trade.validatedStatus })}
Math (pre-computed, do NOT recompute wrong): risk = ${risk}
Return STRICT JSON ONLY:
{
  "verdict": "MOVE_TO_BE | HOLD_SL | CLOSE_PARTIAL_THEN_BE | CLOSE_NOW",
  "reason": "2-3 sentences, include price you saw in screenshot",
  "currentPriceSeen": number|null,
  "distanceToTP1_pct": number|null,
  "action": "1 sentence: exactly what to do",
  "riskNote": "1 sentence warning or empty",
  "confidence": number 0-100
}`;

    const { text, model } = await callTradeReviewGemini(systemPrompt, userPrompt, imageBase64);
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    res.json({ ...parsed, model, source: 'trade-review-3x' });
  } catch (e) {
    console.error('Trade-Review error:', e.message);
    res.status(500).json({ verdict: 'ERROR', error: 'Gemini failed', detail: e.message.slice(0, 300) });
  }
});

export default router;
