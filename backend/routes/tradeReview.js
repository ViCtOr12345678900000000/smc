import express from 'express';
import { keyFor } from '../services/gemini.js';
const router = express.Router();

// ✅ INTEGRATED: Was hardcoded to dead single GEMINI_API_KEY + thinkingConfig MINIMAL (400 on 3.5/3.6).
// Now uses SIGNALS key via shared keyFor + NO thinkingConfig for ANY model.
const TRADE_REVIEW_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];

async function callTradeReviewGemini(systemPrompt, userPrompt, imageBase64) {
  const key = keyFor('signals');
  if (!key) throw new Error('GEMINI_API_KEY_SIGNALS missing in env');
  // Strip "data:image/png;base64," prefix if frontend sent a data URL
  // ✅ FIX: Was a broken /.../ regex literal that crashed Render with "Invalid regular expression".
  // Now uses RegExp constructor — same strip, no regex-literal crash.
  const imageMatch = String(imageBase64 || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const imageMime = imageMatch?.[1] || 'image/png';
  const cleanB64 = String(imageBase64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const errors = [];
  for (const model of TRADE_REVIEW_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const parts = [];
      if (cleanB64) parts.push({ inlineData: { mimeType: imageMime, data: cleanB64 } });
      parts.push({ text: userPrompt });
      const res = await fetch(`${url}?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini ${res.status} [${model}]: ${(await res.text()).slice(0, 300)}`);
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

    const direction = String(trade.direction || trade.side || '').toUpperCase();
    const isLong = ['BUY', 'LONG', 'BULLISH'].includes(direction);
    const systemPrompt = `You are an experienced discretionary trade-management analyst. Analyse the uploaded broker/chart screenshot together with the supplied open-trade details. Your task is to decide whether the stop should remain where it is, whether a specific candle-close confirmation is still needed, or whether structural confirmation has already occurred and moving the stop to break-even is now reasonable.

CORE METHOD — SCREENSHOT-DRIVEN, STRUCTURE-FIRST:
- You (Gemini) must perform the structural analysis from the actual screenshot. Do NOT use a separate deterministic candle engine, fixed lookback, preset timeframe, or user-selected confirmation mode.
- Do NOT make +1R (or any fixed profit multiple) a mandatory trigger. Profit/R multiple, current price, floating P/L and distance to TP are context and risk-management inputs only. They do not replace structure.
- Read the visible chart timeframe(s), price scale, candles, current price and trade details. Identify the relevant structural level yourself from visible evidence: e.g. a meaningful swing high/low, range boundary, liquidity level, defended/reclaimed level, or a clearly visible structure break. Explain why that level matters.
- Select the timeframe that is actually appropriate to the visible chart and trade context. Do not guess a timeframe that is not visible or reasonably inferable. If you cannot identify the timeframe or price level reliably, return INSUFFICIENT_EVIDENCE.
- For a LONG, specify the exact price that a completed candle must CLOSE ABOVE; for a SHORT, specify the exact price that a completed candle must CLOSE BELOW. Include a retest requirement only if the chart structure genuinely calls for one. State whether the condition has already happened in the screenshot or is still pending.
- A wick through a level is NOT a candle-close confirmation. An unfinished/current candle is NOT a completed close. Never claim a future candle has closed: the screenshot is only a snapshot.
- If confirmation is pending, tell the user precisely what to wait for, e.g. “Wait for the 15-minute candle to close above 48,600; do not move SL yet.” The user must upload/rescan a later screenshot to check whether that future condition has occurred.
- Recommend BE only when the visible structure supports it and the relevant completed candle confirmation is already observable. Otherwise preserve the original SL and return HOLD_SL or WAIT_FOR_CONFIRMATION.
- Calculate a cost-adjusted BE stop only if spread/commission/fees are supplied or clearly visible. Otherwise propose entry as a reference only and explicitly warn that entry may not be true net break-even after costs.
- If screenshot is blurry, cropped, contradictory, lacks a readable price scale/timeframe, or does not show enough candles to justify a level, do not invent one. Return INSUFFICIENT_EVIDENCE and keep original SL.
- If the thesis is clearly invalidated or price is beyond the original SL, say CLOSE_NOW. If partial profit is appropriate near TP1/resistance, say CLOSE_PARTIAL_THEN_BE, but do not imply BE confirmation has occurred unless it has.
- No broker order is sent. The user manually decides and updates the broker stop.

Return STRICT JSON ONLY. Use numeric values or null; never fabricate chart readings. Keep the reason and action concise but specific.`;

    const userPrompt = `Question: ${question}
Trade context: ${JSON.stringify({ symbol: trade.symbol, direction, entry, sl, tp1, tp2, status: trade.status || trade.validatedStatus, spread: trade.spread ?? null, commission: trade.commission ?? null, fees: trade.fees ?? null })}
Known risk distance from entry to original SL: ${risk}

Return one JSON object with exactly these fields:
{
  "verdict": "HOLD_SL | WAIT_FOR_CONFIRMATION | MOVE_TO_BE | CLOSE_PARTIAL_THEN_BE | CLOSE_NOW | INSUFFICIENT_EVIDENCE",
  "reason": "Explain the chart structure and why the recommendation follows",
  "currentPriceSeen": number|null,
  "distanceToTP1_pct": number|null,
  "riskMultipleNow": number|null,
  "beDecision": "HOLD | WAIT | READY | NOT_APPLICABLE | INSUFFICIENT_EVIDENCE",
  "structuralLevel": number|null,
  "structuralBasis": "What visible swing/range/liquidity/structure feature defines this level, or null",
  "confirmationTimeframe": "Visible/inferred timeframe such as 5m, 15m, 1h, 4h, or null",
  "confirmationDirection": "ABOVE | BELOW | null",
  "confirmationCondition": "CLOSE_ABOVE | CLOSE_BELOW | CLOSE_AND_RETEST | ALREADY_CONFIRMED | null",
  "confirmationObserved": boolean,
  "confirmationEvidence": "What completed candle in the screenshot proves confirmation, or why it is still pending",
  "waitInstruction": "Exact actionable candle-close instruction, or empty string",
  "recommendedStopLoss": number|null,
  "costAdjustmentIncluded": boolean,
  "costAdjustmentNote": "Explain whether spread/commission/fees were visible or supplied",
  "action": "One clear manual action for the user",
  "riskNote": "Important caveat or empty string",
  "confidence": number
}

Consistency rules:
- WAIT_FOR_CONFIRMATION requires beDecision WAIT, confirmationObserved false, a specific timeframe, structuralLevel, direction, and waitInstruction. If any of those cannot be read reliably, use INSUFFICIENT_EVIDENCE instead.
- MOVE_TO_BE requires beDecision READY, confirmationObserved true, and visible evidence of a completed candle close (not just a wick). recommendedStopLoss is the net cost-adjusted level only when costs are known; otherwise use entry and disclose costs are excluded.
- HOLD_SL means no actionable structural BE confirmation is currently justified; keep the original SL.
- INSUFFICIENT_EVIDENCE means preserve original SL and explain exactly what is missing.
- Do not use the +1R threshold as a gate. Do not invent an arbitrary confirmation timeframe or level.`;

    const { text, model } = await callTradeReviewGemini(systemPrompt, userPrompt, imageBase64);
    const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
    const allowed = ['HOLD_SL','WAIT_FOR_CONFIRMATION','MOVE_TO_BE','CLOSE_PARTIAL_THEN_BE','CLOSE_NOW','INSUFFICIENT_EVIDENCE'];
    if (!allowed.includes(parsed.verdict)) throw new Error('Gemini returned an unsupported trade-review verdict.');
    if (parsed.verdict === 'MOVE_TO_BE' && (parsed.confirmationObserved !== true || parsed.beDecision !== 'READY')) {
      parsed.verdict = 'WAIT_FOR_CONFIRMATION';
      parsed.beDecision = 'WAIT';
      parsed.action = 'Keep the original stop loss. Rescan after the specified candle closes.';
      parsed.riskNote = [parsed.riskNote, 'BE was not accepted because completed-candle confirmation was not explicitly established.'].filter(Boolean).join(' ');
    }
    if (parsed.verdict === 'WAIT_FOR_CONFIRMATION' && (!parsed.confirmationTimeframe || !Number.isFinite(Number(parsed.structuralLevel)) || !parsed.confirmationDirection || !parsed.waitInstruction)) {
      parsed.verdict = 'INSUFFICIENT_EVIDENCE'; parsed.beDecision = 'INSUFFICIENT_EVIDENCE';
      parsed.action = 'Keep the original stop loss. Upload a clearer chart screenshot showing timeframe, candles and price scale.';
    }
    res.json({ ...parsed, model, source: 'gemini-screenshot-structure-be' });
  } catch (e) {
    console.error('Trade-Review error:', e.message);
    res.status(500).json({ verdict: 'ERROR', error: 'Gemini failed', detail: e.message.slice(0, 300) });
  }
});

export default router;
