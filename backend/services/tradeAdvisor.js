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
Breakeven format (only for stop and trade-management questions), in plain text, under 280 words, with these headings:
Numbers: state R now, the 1R level, and the breakeven buffer from the system block.
Higher timeframes: state the 4H trend and the daily trend from the system block. If the 4H trend is against the trade, the question is exit, not moving the stop, and say so.
Structure: only describe swings or candles you can clearly see in the screenshots. If you cannot confirm a structure, say "not visible in screenshot" rather than guessing.
Target: how far TP1 is in R, and whether a half-off at TP1 with the rest moved to breakeven makes sense.
Verdict: Yes, No or Not yet, with one sentence of reason. Yes to moving the stop only when ALL of these are visible: (a) a candle has CLOSED beyond the 1R level, (b) price has then pulled back and formed a higher low for longs (or lower high for shorts) that holds beyond entry, or retested the broken level and held it, and (c) the new stop would sit behind that structure and outside a normal pullback. A touch of 1R, or a close alone, is not enough, because price can close above and still retrace. Otherwise the answer is Not yet.
Plan: the sequence is close beyond 1R, then a held higher low or retest above entry, then the stop goes just behind that structure. The breakeven buffer from the system block is the minimum stop level, never a level closer to price than the structure allows. Name which of the three steps has happened and which is still missing. If any step is missing, leave the stop where it is.
What would change this: the specific level or close that would make you exit instead, such as a close back below entry or the stop being hit.
Confidence: high, medium or low, and the one thing that would most change your answer.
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
