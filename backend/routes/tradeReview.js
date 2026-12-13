import express from 'express';
import { keyFor } from '../services/gemini.js';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
const router = express.Router();

// ✅ INTEGRATED: Was hardcoded to dead single GEMINI_API_KEY + thinkingConfig MINIMAL (400 on 3.5/3.6).
// Now uses the non-scanner ANALYSIS key via shared keyFor + NO thinkingConfig for ANY model.
const TRADE_REVIEW_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];

async function callTradeReviewGemini(systemPrompt, userPrompt, imageBase64) {
  const key = keyFor('analysis');
  if (!key) throw new Error('GEMINI_API_KEY_ANALYSIS (or legacy GEMINI_API_KEY_SIGNALS) missing in env');
  // Strip "data:image/png;base64," prefix if frontend sent a data URL
  // ✅ FIX: Was a broken /.../ regex literal that crashed Render with "Invalid regular expression".
  // Now uses RegExp constructor — same strip, no regex-literal crash.
  const cleanB64 = String(imageBase64 || '').replace(new RegExp('^data:image/\\w+;base64,'), '');
  const errors = [];
  for (const model of TRADE_REVIEW_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const parts = [];
      if (cleanB64) parts.push({ inlineData: { mimeType: 'image/png', data: cleanB64 } });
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


// Deterministic structure-confirmed BE review. This endpoint only recommends; it never sends broker orders.
router.post('/api/trade-review/structure', async (req, res) => {
  try {
    const { trade = {}, timeframe = '15m', mode = 'CLOSE', activationR = 1, bufferAtr = 0.10 } = req.body || {};
    const symbol = normalizeSymbol(trade.symbol);
    const entry = Number(trade.entry), sl = Number(trade.sl);
    const side = String(trade.direction || trade.side || '').toUpperCase();
    const isLong = ['BUY','LONG','BULLISH'].includes(side);
    if (!symbol || !Number.isFinite(entry) || !Number.isFinite(sl) || !['BUY','LONG','BULLISH','SELL','SHORT','BEARISH'].includes(side)) return res.status(400).json({ state:'ERROR', error:'Trade requires symbol, entry, SL and direction.' });
    const risk = Math.abs(entry - sl);
    if (!risk || (isLong ? sl >= entry : sl <= entry)) return res.status(400).json({ state:'ERROR', error:'Initial stop must be on the loss side of entry.' });
    const allowed = ['30m','1h','2h','3h','4h','1d','1w'];
    if (!allowed.includes(String(timeframe).toLowerCase())) return res.status(400).json({ state:'ERROR', error:'Unsupported confirmation timeframe.' });
    const tf = String(timeframe).toLowerCase();
    const candles = await getCandles(symbol, tf, 120);
    const closed = (candles || []).map(c => ({ ...c, open:Number(c.open), high:Number(c.high), low:Number(c.low), close:Number(c.close) })).filter(c => c.complete !== false && [c.open,c.high,c.low,c.close].every(Number.isFinite));
    if (closed.length < 25) return res.json({ state:'WAITING', reason:'Not enough completed candles to evaluate structure safely.', timeframe:tf, candlesUsed:closed.length });
    const last = closed.at(-1);
    // BE timeframe is explicitly selected and never inferred from the chart currently open. Only completed candles qualify.
    const recent = closed.slice(-15, -1);
    const trueRanges = closed.slice(-15).map((c,i,a) => { const prev = i ? a[i-1].close : c.open; return Math.max(c.high-c.low, Math.abs(c.high-prev), Math.abs(c.low-prev)); });
    const atr = trueRanges.reduce((a,b)=>a+b,0) / trueRanges.length;
    const level = isLong ? Math.max(...recent.map(c=>c.high)) : Math.min(...recent.map(c=>c.low));
    const threshold = risk * Math.max(0.5, Math.min(3, Number(activationR) || 1));
    const favorable = isLong ? last.close-entry : entry-last.close;
    const reachedActivation = favorable >= threshold;
    const buffer = atr * Math.max(0, Math.min(0.5, Number(bufferAtr) || 0.10));
    const closeConfirmed = isLong ? last.close > level + buffer : last.close < level - buffer;
    const prev = closed.at(-2);
    const retestConfirmed = isLong
      ? prev.close > level && last.low <= level + buffer && last.close > level
      : prev.close < level && last.high >= level - buffer && last.close < level;
    const confirmed = String(mode).toUpperCase() === 'RETEST' ? retestConfirmed : closeConfirmed;
    const state = !reachedActivation ? 'WAITING' : confirmed ? 'BE_READY' : 'ARMED';
    const recommendation = entry;
    return res.json({ state, symbol, direction:isLong?'BUY':'SELL', timeframe:tf, mode:String(mode).toUpperCase(), entry, initialSL:sl, recommendedSL:recommendation, currentClose:last.close, candleCloseTime:last.time, structuralLevel:level, atr:+atr.toFixed(8), confirmationBuffer:+buffer.toFixed(8), profitR:+(favorable/risk).toFixed(2), activationR:Number(activationR)||1, activationReached:reachedActivation, closeConfirmed, retestConfirmed, reason: !reachedActivation ? `Waiting for +${Number(activationR)||1}R activation. Current progress is ${(favorable/risk).toFixed(2)}R.` : !confirmed ? `BE is armed. Waiting for a completed ${tf} ${isLong?'close above':'close below'} ${level} with an ATR buffer${String(mode).toUpperCase()==='RETEST'?' and a successful retest':''}.` : `Completed ${tf} candle confirmed the ${isLong?'bullish':'bearish'} structural break. Review moving SL to entry; account for spread and fees.`, confirmationTimeframe:tf, minimumTimeframe:'30m', eligibleTimeframes:allowed, candleMustBeClosed:true, source:'CLOSED_CANDLE_STRUCTURE' });
  } catch (e) {
    console.error('Structure BE review:', e.message);
    res.status(503).json({ state:'UNAVAILABLE', error:'Could not retrieve reliable candle data. Original SL should remain unchanged.', detail:e.message });
  }
});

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
- NEVER authorize a BE move from screenshot interpretation alone. Screenshot review is advisory only; final BE readiness must be confirmed by the deterministic structure endpoint using a user-selected completed candle timeframe of 30m or higher. Return HOLD_SL unless that structural confirmation is supplied. Do NOT move to BE if price is still near entry (you will get wicked out).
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
