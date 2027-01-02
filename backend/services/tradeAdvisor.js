import { keyFor } from './gemini.js';
import { geminiModelsFor } from './geminiModelManager.js';
import { getLatestPrice } from './priceWS.js';
import { getCandles } from './marketData.js';
import { analyzeStructure } from '../engine/patterns.js';

// Trade advisor: answers questions about an open trade the way an experienced discretionary trader would.
// The server supplies the numbers (live price, R, 1R level, buffer, 4H and daily trend); Gemini reads them and the screenshots.
export const ADVISOR_SYSTEM = `You are an experienced discretionary trader advising on ONE open trade.
The system has already calculated the numbers in the block labelled SYSTEM CALCULATED. Use those numbers exactly. Do not estimate prices or R yourself, and do not replace them with numbers read from a screenshot. If a screenshot price differs from the system price, say so and use the system price.
How to answer. If the trader asks about the stop, moving to breakeven, taking partials or managing the trade, use the breakeven headings below. For any other message (general questions about the trade, the market, the chart or a screenshot, or follow-up chat), answer conversationally in plain prose: directly, concisely, and in a friendly tone. Use the SYSTEM CALCULATED numbers when they help. You may discuss any topic the trader raises. Do not force a breakeven analysis into an unrelated question.
Breakeven format (only for stop and trade-management questions), in plain text, under 350 words, with these headings:
Stop now: one line. State the exact stop level to keep now and, if the trade is in profit, the live price and how far in profit it is (in price points and R) from the trade numbers.
Why not widen or move it now: two or three bullets. Use the planned R:R from the trade record and recalculate it for any stop you mention. Say whether the current stop sits behind a level that invalidates the thesis. Never recommend widening the stop to avoid a loss.
When to trail: numbered steps, each with a price trigger and the new stop. Rule: a step only counts after a candle CLOSES. Step 1 is a close beyond the 1R level; step 2 is a held higher low (longs) or lower high (shorts) above entry, or a retest that holds; step 3 is the stop moved just behind that structure, never closer to price than the breakeven buffer from the system block. Every trigger and stop level must come from the trade numbers, the system-calculated levels, or a level clearly visible in the screenshots. Say which source each level came from. Do not invent levels.
Partials: when to take partial profit and at what price, or say none if the trade has no sensible partial target.
Invalidation: the exact condition that ends the trade, such as a candle close back beyond the stop level. For a with-trend trade, a 4H trend against it means exit now. For a counter-trend trade, the 4H trend being against it is expected; the invalidation is a close beyond the 4H CHoCH level or the stop.
Confidence: high, medium or low, and the one thing that would most change your answer.
Structure rule: only describe swings or candles you can clearly see in the screenshots. If you cannot confirm a structure, say "not visible in screenshot" rather than guessing.
Never promise an outcome.
Say clearly what you cannot see (full candle history, spread, news inside the next hour). Never promise an outcome.`;

export function stripDataUrl(s) {
  const str = String(s || '');
  const i = str.indexOf('base64,');
  const out = (i >= 0 ? str.slice(i + 7) : str).trim();
  return out || null;
}

const num = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

// Pure calculation, so the numbers are the same every time.
export function computeLevels(trade = {}, livePrice = null) {
  const side = String(trade.side || trade.direction || '').toUpperCase();
  const entry = num(trade.entry), sl = num(trade.sl);
  const sign = side === 'SELL' ? -1 : 1;
  const risk = entry && sl ? Math.abs(entry - sl) : null;
  const live = num(livePrice);
  return {
    side,
    risk,
    oneR: entry && risk ? entry + sign * risk : null,
    breakevenBuffer: entry && risk ? entry + sign * 0.1 * risk : null,
    rNow: live && entry && risk ? ((live - entry) * sign) / risk : null,
    live,
  };
}

export function tradeSummary(trade = {}, levels = {}, context = {}) {
  const f = v => (v == null ? 'n/a' : Number(v).toFixed(5));
  const rNow = levels.rNow == null ? 'unknown (no live price)' : `${levels.rNow.toFixed(2)}R`;
  return [
    `Trade: ${trade.symbol || 'unknown'} ${levels.side || 'unknown side'}`,
    `Entry ${f(num(trade.entry))}, SL ${f(num(trade.sl))}, TP1 ${f(num(trade.tp1))}, TP2 ${num(trade.tp2) ?? 'none'}`,
    `Partial taken at TP1: ${trade.partialTP1 ? 'yes' : 'no'}`,
    `Opened ${trade.createdAt || trade.timestamp || 'unknown'}, origin ${trade.signalOrigin || trade.origin || 'unknown'}`,
    '',
    'SYSTEM CALCULATED (use these):',
    `- Live price: ${levels.live ? f(levels.live) : 'unavailable'} (${context.priceSource})`,
    `- Original stop distance (1R): ${f(levels.risk)}`,
    `- R now: ${rNow}`,
    `- 1R level: ${f(levels.oneR)}`,
    `- Breakeven buffer (0.1R beyond entry): ${f(levels.breakevenBuffer)}`,
    `- TP1 distance in R: ${levels.risk && num(trade.tp1) ? (Math.abs(num(trade.tp1) - num(trade.entry)) / levels.risk).toFixed(2) + 'R' : 'n/a'}`,
    `- 4H trend: ${context.trend4h}`,
    `- Daily trend: ${context.trendD}`,
    `- Trade direction vs 4H: ${context.alignment4h}`,
    `- Trade type: ${trade.counterTrend ? 'COUNTER-TREND (against the 4H trend)' : 'with the 4H trend'}`,
  ].join('\n');
}

const trendName = t => (t === 'UP' ? 'UP (bullish)' : t === 'DOWN' ? 'DOWN (bearish)' : t === 'RANGE' ? 'RANGE (no clear trend)' : 'unavailable');

async function trendFor(symbol, tf, n) {
  try {
    const candles = (await getCandles(symbol, tf, n)) || [];
    const closed = candles.filter(c => c && c.complete !== false);
    if (closed.length < 20) return 'unavailable';
    return analyzeStructure(closed).trend;
  } catch (e) { return 'unavailable'; }
}

export async function gatherContext(trade = {}, currentPrice = null) {
  const symbol = String(trade.symbol || '').toUpperCase();
  const typed = num(currentPrice);
  const feed = symbol ? getLatestPrice(symbol) : null;
  const feedPrice = num(feed?.price ?? feed?.close ?? feed?.bid);
  // FX pairs are not always in the streaming feed, so fall back to the last 1H candle close (may lag a little).
  let candlePrice = null;
  if (!typed && !feedPrice && symbol) {
    try {
      const c = ((await getCandles(symbol, '1H', 3)) || []).filter(Boolean);
      candlePrice = num(c[c.length - 1]?.close);
    } catch (e) { candlePrice = null; }
  }
  const live = typed ?? feedPrice ?? candlePrice;
  const priceSource = typed ? 'typed in by you' : feedPrice ? 'live feed' : candlePrice ? 'last 1H candle close, may lag' : 'none';
  const t4 = symbol ? await trendFor(symbol, '4H', 120) : 'unavailable';
  const tD = symbol ? await trendFor(symbol, '1D', 60) : 'unavailable';
  const side = String(trade.side || trade.direction || '').toUpperCase();
  const want = side === 'SELL' ? 'DOWN' : 'UP';
  const alignment4h = t4 === 'unavailable' ? 'unknown' : t4 === want ? 'WITH the trade' : t4 === 'RANGE' ? 'no clear trend' : 'AGAINST the trade';
  return { live, priceSource, trend4h: trendName(t4), trendD: trendName(tD), alignment4h };
}

export async function askTradeAdvisor({ trade, images = [], message = '', history = [], currentPrice = null }) {
  const key = process.env.GEMINI_API_KEY_CHAT || keyFor('chat');
  if (!key) throw new Error('GEMINI_API_KEY_CHAT is missing in Render > Environment');
  const context = await gatherContext(trade, currentPrice);
  const levels = computeLevels(trade, context.live);
  const contents = [];
  const firstParts = images.map(img => ({ inlineData: { mimeType: 'image/png', data: img } }));
  firstParts.push({ text: tradeSummary(trade, levels, context) });
  contents.push({ role: 'user', parts: firstParts });
  for (const h of history) {
    contents.push({ role: h?.role === 'model' ? 'model' : 'user', parts: [{ text: String(h?.text || '').slice(0, 2000) }] });
  }
  contents.push({ role: 'user', parts: [{ text: String(message || '').trim() || 'Review this trade from the screenshots and tell me what you see.' }] });
  let lastError = null;
  for (const model of geminiModelsFor('analysis')) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify({
          system_instruction: { parts: [{ text: ADVISOR_SYSTEM }] },
          contents,
          generationConfig: { temperature: 0.2, maxOutputTokens: 1400 },
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Gemini ${res.status} [${model}]: ${errText.slice(0, 200)}`);
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (!text) throw new Error(`Gemini returned no answer [${model}]`);
      return text;
    } catch (e) { lastError = e; }
  }
  throw lastError || new Error('no Gemini model is configured for the advisor');
}
