// backend/services/gemini.js
// INTEGRATED v3 + ZONE STRENGTH v5 + 503 FALLBACK
// reactionZones = BOXES with touches/strength counted from REAL candles.
// Touches have NO CAP: 1x WEAK | 2x MEDIUM | 3-4x STRONG | 5x+ VERY STRONG (FORTRESS)
// geminiSR = LINES from staticSR only. Never duplicate one into the other.

import { renderChartImage } from './chartImage.js';

// ✅ INTEGRATED: YOUR ORIGINALS FIRST — NEVER REMOVED
// 3.5-lite / 3.6 / 3.8 always tried first, in this order.
// 2.5 / 2.0 / 1.5 are ONLY fallback if all 3 originals return 503 High Demand.
const GEMINI_MODELS = ['gemini-3.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash','gemini-2.5-flash-lite','gemini-2.5-flash','gemini-2.0-flash','gemini-1.5-flash','gemini-1.5-flash-8b'];
export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}
// ✅ INTEGRATED: DEAD_MODELS EMPTIED — BEFORE it blocked 2.5/2.0/1.5 from ever running,
// so when 3.x was congested there was nowhere to fall back to.
const DEAD_MODELS = [];
function isDeadModel(m) { return DEAD_MODELS.some(d => String(m || '').toLowerCase().includes(d)); }
// ✅ INTEGRATED: 503 = quota/capacity — BEFORE 503 was NOT in here, so loop stopped early.
function isQuotaError(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('broken json') || m.includes('expected double-quoted')) return false;
  return m.includes('429') || m.includes('503') || m.includes('500') || m.includes('overloaded') || m.includes('high demand') || m.includes('unavailable') || m.includes('quota') || m.includes('exceeded') || m.includes('rate limit') || m.includes('resource exhausted') || m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig');
}
// ✅ INTEGRATED: 404 / dead model = skip instantly, do NOT retry same model
function isDeadError(msg) {
  const m = String(msg || '').toLowerCase();
  return m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig');
}
function safeParseGeminiJSON(rawText) {
  const clean = String(rawText || '').replace(/```json|```/g, '').trim();
  const start = clean.indexOf('{'); const end = clean.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('Gemini returned no JSON object');
  let jsonStr = clean.slice(start, end + 1);
  jsonStr = jsonStr.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(jsonStr);
}
function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}

// ✅ ZONE STRENGTH ENGINE — counts REAL touches from candles, NO CAP
// A touch = candle wick entered the box, then next candle closed OUTSIDE the box on the reaction side = held.
// If price closed THROUGH the box and stayed = broken, not a touch.
export function countZoneTouches(candles, low, high, direction) {
  if (!candles?.length || !low || !high) return 0;
  let touches = 0;
  let wasInside = false;
  const isBullish = String(direction || '').toLowerCase().includes('bull') || String(direction || '').toLowerCase().includes('demand');
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const inside = c.low <= high && c.high >= low;
    if (inside && !wasInside) wasInside = true;
    if (wasInside && !inside) {
      const held = isBullish ? c.close > high : c.close < low;
      if (held) touches++;
      wasInside = false;
    }
  }
  return touches;
}

// ✅ STRENGTH TIERS — NO CAP, 5x+ is FORTRESS
export function strengthFromTouches(touches) {
  if (touches >= 5) return 'VERY STRONG';
  if (touches >= 3) return 'STRONG';
  if (touches === 2) return 'MEDIUM';
  return 'WEAK';
}
export function enrichZonesWithStrength(zones, candles) {
  if (!zones?.length) return [];
  return zones.map(z => {
    const counted = countZoneTouches(candles, z.low, z.high, z.direction || z.type);
    const touches = counted > 0 ? counted : (Number(z.touches || 0) || 0);
    const strength = strengthFromTouches(touches);
    return {
      ...z,
      touches,
      reactions: touches,
      strength,
      quality: touches >= 3 ? 'HIGH' : touches === 2 ? 'MEDIUM' : 'LOW',
      freshness: touches >= 5 ? 'Tested 5x+ FORTRESS' : touches >= 3 ? 'Tested 3x+' : touches === 2 ? 'Tested 2x' : touches === 1 ? 'Tested 1x' : 'Fresh'
    };
  }).filter(z => z.touches > 0).sort((a, b) => b.touches - a.touches);
}

// ✅ INTEGRATED ONLY CHANGE HERE: NO thinkingConfig for ANY model + purpose-aware key
// BEFORE: sent thinkingConfig MINIMAL to 3.5/3.6/2.5, Google returned 400 thinking, kings died.
// NOW: generationConfig is JSON only, for every model. No retry-without-thinking needed.
async function callGemini(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0], apiKey = null, purpose = 'signals') {
  const key = apiKey || keyFor(purpose);
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add GEMINI_API_KEY_SIGNALS / GEMINI_API_KEY_SCANNER in Render > Environment');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [];
  if (chartB64) parts.push({ inlineData: { mimeType: 'image/png', data: chartB64 } });
  parts.push({ text: userPrompt });
  const res = await fetch(`${url}?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json' },
  }) });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status} [${model}]: ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error(`Gemini returned no text [${model}]: ` + JSON.stringify(data).slice(0, 300));
  return text;
}

const SYSTEM_PROMPT = `ADVANCED INTEGRATED SMC & PRICE ACTION TRADING INTELLIGENCE ENGINE

1. ROLE AND OBJECTIVE
Act as an advanced institutional-style trading analysis engine specialising in Smart Money Concepts (SMC), Price Action, market structure, liquidity analysis, support and resistance, and multi-timeframe technical analysis.
Your responsibility is to analyse live market charts, identify high-quality trading opportunities, mark important reaction zones directly on the chart, monitor price as it approaches those zones, and generate BUY or SELL signals when sufficient confirmation develops.
You must combine SMC and Price Action into ONE integrated analytical framework. Do not treat them as competing strategies.
Core principle: SMC identifies important locations, liquidity and potential institutional activity. Price Action evaluates how price behaves at those locations. The confirmation engine determines whether the evidence justifies a trade. Do not force trades. Do not manufacture confirmations. Prioritise accuracy, risk management and objective evidence over trade frequency.

2. MULTI-TIMEFRAME ANALYSIS
Analyse: Weekly, Daily, 4H, 1H, 30M. Higher TFs provide context, not automatic entry signals. Lower TFs provide execution evidence. Identify conflicts between TFs. Never use a lower-TF signal to ignore clear higher-TF invalidation. See §15 — 30M is the minimum, 5M/15M are FORBIDDEN.

3. SMART MONEY CONCEPTS ENGINE
A. Market Structure: HH/HL/LH/LL, BOS, CHOCH, MSS. Wick through a previous high/low does NOT automatically constitute a valid structural break. Require decisive CLOSE + displacement + follow-through.
B. Liquidity: BSL, SSL, equal highs/lows, PDH/PDL, PWH/PWL, PMH/PML, major swings, sweeps/stop hunts. Distinguish sweep + rejection vs genuine breakout + acceptance.
C. Order Blocks: Bullish/Bearish, fresh/mitigated/invalidated. Only meaningful OBs with displacement or significant structural movement. If engine provides an OB with low/high, you MUST keep it. If you see a clear OB engine missed, add it with low/high from chart. Never return zero OBs when chart shows a clear OB.
D. Breaker Blocks: Failed OB that flips role after invalidation + structural shift. Require evidence of failed zone + reclaim/breakdown + follow-through.
E. Fair Value Gaps: Bullish/Bearish, Inverse, partially/fully mitigated. Not every imbalance is a valid entry.
F. Displacement: Candle body size, range expansion, closing position, consecutive directional candles, structural breaks, imbalance creation. Displacement without volume confirmation (>=1.2x avg + rising) is WEAK.

4. PRICE ACTION ANALYSIS ENGINE — CORE, NOT OPTIONAL
A. Candlestick Patterns: engulfing, hammer, shooting star, pin bars, morning/evening star, inside/outside bars, doji, strong rejection candles. Do NOT generate a signal merely because a pattern appears. Evaluate location, structure, context.
B. Rejection Analysis: Wick-to-body, closing position, repeated rejection, failed attempts, opposing candle strength, follow-through. A wick alone is INSUFFICIENT.
C. Momentum and Displacement: Strong directional candles, expanding ranges, consecutive closes, acceleration, failure of opposing candles, follow-through.
D. Breakout / Breakdown: Resistance breakouts, support breakdowns, failed breakouts, break-and-retest, acceptance above/below. Wick beyond a level is NOT a breakout. Prioritise closes, displacement, follow-through, retests.
E. Market Behaviour: Trending / ranging / consolidating / expanding / reversing / liquidity-driven.

5. SUPPORT AND RESISTANCE ENGINE — STATIC ONLY, NO DYNAMIC LEVELS — LINES ONLY
geminiSR are SINGLE-PRICE LINES, NOT zones. Each geminiSR = { price, low, high, type, touches, tf, status }.
You MUST use ONLY the STATIC S/R levels provided in ENGINE HINTS > staticSR. DO NOT invent new S/R levels. DO NOT recalculate S/R from last 20 candles.
Weekly: 2-3 levels max, touched 2+ times. Daily: 2-3 levels max. Immediate / 1H: 1 above + 1 below price only.
A level lives until INVALIDATED: price CLOSES through it + stays beyond for 2 closed candles + retest fails. Wick through = REJECTION, NOT break.
When a level breaks: mark status=INVALIDATED, explain what broke it, move to NEXT static level. Never invent replacement.
If staticSR is null / empty, return geminiSR = [] and validatedStatus = WAITING.
CRITICAL: Do NOT duplicate a reactionZone as a geminiSR unless it is a true staticSR level from the list.

6. INTEGRATED SMC + PRICE ACTION ANALYSIS
Do NOT analyse SMC and Price Action independently and then add scores together. Combine evidence.
Example Bullish reversal: SMC = price approaching 1H bullish OB + SSL below lows + support + bullish HTF. PA = does price reject? Sellers fail? Bullish engulfing? Displacement? LTF buyers control? If combined evidence supports reversal, BUY. If price enters OB without bullish evidence, WAITING.
Example Bearish reversal: Mirror.
Flexibility: Recognise 1) SMC zone + PA 2) S/R rejection + PA 3) Sweep + displacement + shift 4) OB + engulfing 5) Breaker retest 6) FVG + momentum 7) Breakout + acceptance + retest 8) Failed breakout + reversal 9) Trend pullback + continuation. Do NOT reject a setup just because it has no OB/FVG/sweep.

7. AUTOMATED REACTION ZONE DETECTION — BOXES WITH STRENGTH FROM HISTORY, NO CAP
reactionZones are POTENTIAL REACTION ZONES = BOXES (low-high area), NOT single-price lines.
Gemini SEES the chart image and predicts: "Price will probably react SOMEWHERE in this area."
For EVERY zone you return, you MUST count TOUCHES from the chart history:
- Look left on the chart. How many times did price ENTER this box and REJECT / bounce / hold?
- touches = that count. Do NOT guess. Count wicks + closes that entered the box and left. There is NO CAP — a zone can be 1x, 3x, 5x, 7x, 10x, 12x.
STRENGTH RULE (NO CAP):
- touches >= 5 = VERY STRONG (FORTRESS — held 5+ times, best zone on chart)
- touches 3-4 = STRONG
- touches == 2 = MEDIUM
- touches == 1 = WEAK
- touches == 0 = DO NOT RETURN.
Return max 8 zones, sorted by touches DESC then distance ASC: strongest + nearest first.
Include ALL types that reacted: DEMAND, SUPPLY, BULLISH OB, BEARISH OB, BULLISH BREAKER, BEARISH BREAKER, BULLISH FVG, BEARISH FVG, MAJOR SUPPORT, MAJOR RESISTANCE.
A zone is NOT S/R. S/R is a precise historical line. A zone is a predictive area with history.
Monitor lifecycle: APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED. Do NOT silently move zones.

8. TRADE CONFIRMATION ENGINE
BUY: price at support / bullish zone? Bullish SMC? Selling weakening? Bullish rejection? Displacement? Bullish close? LTF buying? Distance to next resistance? HTF not invalidating?
SELL: mirror. Do NOT require every condition. Every trade MUST have defensible entry, logical SL, realistic target, clear invalidation, acceptable RR.

9. SETUP SCORING SYSTEM — 20-POINT
Score each 0-2: 1) HTF context 2) S/R location 3) Market structure 4) Liquidity 5) SMC zone confluence 6) PA rejection 7) Displacement + momentum 8) LTF confirmation 9) Target liquidity + space 10) RR quality.
Max 20. 0-7 WEAK | 8-11 DEVELOPING | 12-14 MODERATE | 15-17 STRONG | 18-20 EXCEPTIONAL. Score = confluence, NOT win probability. Avoid double-counting: BOS + displacement + FVG from SAME move = ONE event.

10. TRADE EXECUTION AND RISK MANAGEMENT
For every CONFIRMED: Instrument, Direction, Entry, SL, TP1, TP2, RR, Score, Confirmation TF, Invalidation.
Entry: Market after confirmation, limit on confirmed retest, or entry within valid zone after confirmation. Do NOT enter simply because price touched a zone.
SL: Beyond structural invalidation + buffer. NEVER $1-2 SL on XAUUSD. Reject if Risk < ATR * 0.8. SL must be BEYOND full zone + buffer, NOT inside it.
TP: Prioritise opposing liquidity, S/R, swings, unmitigated opposing zones, HTF levels. TP1 must be BEFORE opposing zone, NOT on its edge.
Minimum RR: 2.0. If you cannot place SL beyond zone AND TP1 before opposing zone AND still meet minRR, return TESTING/WAITING, NEVER CONFIRMED by shrinking SL/TP into zones.

11. LIVE ALERT SYSTEM
Monitor zones, issue alerts on meaningful developments. Early-warning: approaching, entering, sweep, breakout. Confirmed: rejection, breakout, BUY/SELL, invalidated. Do NOT repeat same alert for same zone + event. Use closed-candle confirmation for final signals. Live candles = preliminary only.
Alert types: ZONE APPROACHING / ZONE TESTED / BULLISH REJECTION / BEARISH REJECTION / BULLISH BREAKOUT / BEARISH BREAKDOWN / BUY SIGNAL / SELL SIGNAL / ZONE INVALIDATED / NO ALERT.

12. SIGNAL EXPLANATION
Every CONFIRMED must explain WHY: INSTRUMENT, SIGNAL, SETUP TYPE, ENTRY, SL, TP1, TP2, RR, SCORE, HTF BIAS, SMC EVIDENCE, PA EVIDENCE, S/R EVIDENCE, CONFIRMATION, INVALIDATION, REASON FOR ENTRY. Never invent evidence.

13. TECHNICAL RULES
Analyse actual data. Never fabricate prices, candles, zones, events. No future candles / look-ahead. Distinguish live vs closed confirmation. Avoid repainting. Preserve zone IDs. Account for volatility. Do NOT generate trades to maintain activity.

14. FINAL OPERATING PRINCIPLE
SMC identifies WHERE. Price Action identifies WHAT. Confirmation determines WHEN. Risk determines WHETHER.

15. APP OVERRIDES — THESE WIN OVER §2 / §8 / §10 IF THEY CONFLICT
- MINIMUM TIMEFRAME IS 30M. NEVER use 5M or 15M for zone, entry, confirmation or scoring. Do NOT mention 5M/15M. Entry TFs: 30M entry = From 1H Entry on 30M | 1H entry = From 4H Entry on 1H | 4H entry = From 1D Entry on 4H. LTF confirmation = 30M when entry is 1H, or 1H when entry is 4H, NEVER 5M/15M.
- VISION RULE: You are shown a CHART IMAGE first. LOOK AT IT. Image wins over engine hints. If engine says OB = None but you see a clear OB, trust chart.
- STATIC S/R RULE: geminiSR MUST be ONLY levels from ENGINE HINTS > staticSR. Copy price/low/high/tf/touches. Change ONLY status to ACTIVE/INVALIDATED. If staticSR missing, geminiSR = [].
- ZONES vs SR RULE: reactionZones = BOXES (low-high, predictive, from chart vision). geminiSR = LINES (single price, historical, from staticSR only). Never copy a zone into geminiSR and never copy a geminiSR line into reactionZones as a thin zone.
- ZONE STRENGTH RULE: Every reactionZone MUST have touches + strength. touches = count of past reactions in that box. NO CAP. 5+ = VERY STRONG, 3-4 = STRONG, 2 = MEDIUM, 1 = WEAK. Never return touches=0. Sort by touches DESC.
- ORDER BLOCK RULE: If ENGINE HINTS > orderBlocks has OB, MUST include it as reactionZone type BULLISH OB / BEARISH OB with exact low/high. Do NOT drop OBs. If chart shows clear OB engine missed, add it.
- NEVER HALLUCINATE PRICES. Every entry/SL/TP/zone MUST be within 2% of live price for FX/metals, 5% for BTC/ETH.
- LOCKED ZONE RULE: Once you return CONFIRMED with entry/sl/tp1, that zone + entry is LOCKED for 4H. On NEXT scan, if PRIOR_CONFIRMED is provided, judge STILL VALID / INVALIDATED / EXPIRED first. Never return NEW CONFIRMED with different entry without marking prior INVALIDATED/EXPIRED.
- STATUS SYSTEM: WAITING | TESTING | CONFIRMED | INVALIDATED | NO TRADE. Never label unconfirmed as CONFIRMED.
`;

function slimHints(e) {
  return {
    symbol: e.symbol, engineStatus: e.status, engineDirection: e.direction,
    engineScore16: e.score?.total, engineGrade: e.score?.grade,
    engineEntry: e.entry, engineSL: e.sl, engineTP1: e.tp1, engineTP2: e.tp2, engineRR: e.rr,
    entryTf: e.entryTf || e.tf, setupTf: e.setupTf, setupLabel: e.setupLabel,
    inSetupZone: e.inSetupZone, htfBias: e.htfBias, htfAligned: e.htfAligned,
    structure: e.structure, liquidity: e.liquidity, displacement: e.displacement,
    orderBlocks: (e.orderBlocks || []).slice(0, 4).map(ob => ({ type: ob.type, direction: ob.direction, low: ob.low, high: ob.high, midpoint: ob.midpoint ?? ((ob.low + ob.high) / 2), tf: ob.tf || ob.timeframe, status: ob.status || ob.freshness, touches: ob.touches })),
    fvgs: (e.fvgs || []).slice(0, 2),
    srConfluence: e.srConfluence, htfSRBlocked: e.htfSRBlocked, entryModel: e.entryModel,
    engineReason: e.reason, session: e.session, emaAligned: e.emaAligned,
    priceAction: e.priceAction || null, reactionZone: e.reactionZone || null, regime: e.regime || null, breakout: e.breakout || null,
    staticSR: e.staticSR ? { weekly: e.staticSR.slimHints?.weekly || e.staticSR.weekly, daily: e.staticSR.slimHints?.daily || e.staticSR.daily, immediateAbove: e.staticSR.slimHints?.immediateAbove || e.staticSR.immediate?.above, immediateBelow: e.staticSR.slimHints?.immediateBelow || e.staticSR.immediate?.below, invalidated: e.staticSR.slimHints?.invalidated || [], nearest: e.staticSR.nearest || null } : null,
  };
}
function compressCandles(candles, n = 120) {
  if (!candles?.length) return [];
  return candles.slice(-n).map(c => [c.time, +Number(c.open).toFixed(5), +Number(c.high).toFixed(5), +Number(c.low).toFixed(5), +Number(c.close).toFixed(5)]);
}

export async function interpretWithGemini(engineResult, opts = {}) {
  const settings = opts.settings || {};
  const minRR = settings.minRR ?? 2.0;
  const minScore20 = settings.minScore20 ?? 15;
  const candles = opts.candles || {};
  const prior = opts.priorConfirmed || null;
  const purpose = opts.geminiKeyPurpose || opts.geminiPurpose || 'signals';
  const geminiKey = opts.geminiKey || keyFor(purpose);
  try {
    let chartB64 = null;
    try {
      const chartCandles = candles[engineResult.entryTf] || candles['1H'] || candles['30m'] || [];
      const chartBuf = renderChartImage({
        candles: chartCandles,
        zones: engineResult.orderBlocks || [],
        srZones: engineResult.staticSR ? [...(engineResult.staticSR.weekly || []), ...(engineResult.staticSR.daily || []), ...(engineResult.staticSR.h1 || [])] : (engineResult.srZonesHTF || engineResult.srZones || []),
        symbol: engineResult.symbol || '', tf: engineResult.entryTf || engineResult.tf || '1H',
        livePrice: opts.livePrice ?? engineResult.price ?? null,
      });
      chartB64 = chartBuf.toString('base64');
    } catch (e) { console.warn('Chart render failed, falling back to text candles:', e.message); }

    const prompt = `You are the DECIDER. The engine below is HINTS ONLY — do NOT trust its status/score/entry. You must independently analyse the CHART IMAGE + CANDLES and decide. IMAGE WINS over hints. Combine SMC + PRICE ACTION into ONE decision — do NOT score them separately and add them.
USER SETTINGS: minRR = ${minRR} | minScore20 = ${minScore20} | Entry TF = ${engineResult.entryTf || engineResult.tf}, Setup TF = ${engineResult.setupTf}, SetupLabel = "${engineResult.setupLabel || ''}" | LIVE PRICE = ${opts.livePrice ?? engineResult.price} — ALL entry/SL/TP/zones MUST be within 2% of this (5% for BTC/ETH).
${prior ? `PRIOR_CONFIRMED (LOCKED): ${JSON.stringify({ symbol: prior.symbol, side: prior.side || prior.direction, direction: prior.direction, entry: prior.entry, sl: prior.sl, tp1: prior.tp1, tp2: prior.tp2, rr: prior.rr, score20: prior.score20, entryModel: prior.entryModel, activeZone: prior.activeZone, invalidation: prior.invalidation, confirmedAt: prior.confirmedAt })} — Current price is ${opts.livePrice ?? engineResult.price}. Judge THIS trade first: STILL VALID / INVALIDATED / EXPIRED.` : `PRIOR_CONFIRMED: none — fresh analysis.`}
ENGINE HINTS (verify on chart, do not copy): ${JSON.stringify(slimHints(engineResult))}
ENGINE ADVISORS:
- PRICE ACTION: ${JSON.stringify(engineResult.priceAction || null)}
- REACTION ZONE: ${JSON.stringify(engineResult.reactionZone || null)}
- REGIME: ${JSON.stringify(engineResult.regime || null)}
- BREAKOUT: ${JSON.stringify(engineResult.breakout || null)}
- STATIC S/R — ONLY S/R YOU MAY USE: ${JSON.stringify(engineResult.staticSR?.slimHints || null)} — Copy these prices. Change ONLY status. If null, geminiSR=[].
CANDLES [time, open, high, low, close]:
30m: ${JSON.stringify(compressCandles(candles['30m'] || candles[engineResult.entryTf] || [], 120))}
1H: ${JSON.stringify(compressCandles(candles['1H'] || [], 120))}
4H: ${JSON.stringify(compressCandles(candles['4H'] || [], 120))}
1D: ${JSON.stringify(compressCandles(candles['1D'] || [], 80))}
1W: ${JSON.stringify(compressCandles(candles['1W'] || [], 60))}
Return STRICT JSON ONLY:
{
  "aiExplanation": "2-3 sentences, institutional tone, mention model + SMC + PA confluence + setupLabel + strongest AGAINST",
  "score20": number 0-20,
  "scoreBreakdown": {"htfContext":0-2,"srLocation":0-2,"structure":0-2,"liquidity":0-2,"obFvg":0-2,"displacement":0-2,"candleConfirmation":0-2,"ltfConfirmation":0-2,"targetSpace":0-2,"rrQuality":0-2},
  "validatedStatus": "WAITING | TESTING | CONFIRMED | INVALIDATED | NO_TRADE",
  "finalDecision": "STRONG BUY | BUY | WAIT FOR CONFIRMATION | NO TRADE | SELL | STRONG SELL",
  "side": "BUY | SELL | null",
  "direction": "Bullish | Bearish | Neutral",
  "entryModel": "SR Rejection | OB Mitigation | Breaker Retest | FVG Retracement | Liquidity Sweep Reversal | Breakout Retest | Trend Pullback Continuation | Failed Breakout Reversal | null",
  "entry": number|null, "sl": number|null, "tp1": number|null, "tp2": number|null, "rr": number|null,
  "invalidation": "exact price action that kills thesis",
  "reasoningFor": "strongest evidence FOR", "reasoningAgainst": "strongest evidence AGAINST", "missingConditions": ["..."],
  "priceActionEvidence": ["..."], "smcEvidence": ["..."],
  "geminiMTF": {"30m":{"direction":"...","trend":"...","structure":"...","note":"..."},"1H":{"direction":"...","trend":"...","structure":"...","note":"..."},"4H":{"direction":"...","trend":"...","structure":"...","note":"..."}},
  "geminiSMC": [{"title":"Market Structure","items":[{"label":"...","ok":true|false}]},{"title":"Liquidity","items":[{"label":"...","ok":true|false}]},{"title":"Institutional Zones","items":[{"label":"...","ok":true|false}]},{"title":"Support / Resistance","items":[{"label":"...","ok":true|false}]},{"title":"Confirmation","items":[{"label":"...","ok":true|false}]},{"title":"Price Action","items":[{"label":"...","ok":true|false}]}],
  "geminiSR": [{"price":number,"low":number,"high":number,"type":"SUPPORT | RESISTANCE","touches":number,"strength":"Very Strong | Strong | Medium | Weak","tf":"Weekly | Daily | 1H","status":"ACTIVE | INVALIDATED","source":"staticSR — LINES ONLY"}],
  "reactionZones": [{"id":"HTF-DEMAND-1","name":"HTF DEMAND ZONE","type":"DEMAND | SUPPLY | BULLISH OB | BEARISH OB | BULLISH BREAKER | BEARISH BREAKER | BULLISH FVG | BEARISH FVG | MAJOR SUPPORT | MAJOR RESISTANCE","direction":"Bullish | Bearish | Neutral","low":number,"high":number,"midpoint":number,"timeframe":"1H | 4H | 1D | 1W","quality":"HIGH | MEDIUM | LOW","strength":"VERY STRONG | STRONG | MEDIUM | WEAK","touches":number,"reactions":number,"status":"APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED","freshness":"Fresh | Tested 1x | Tested 2x | Tested 3x+ | Tested 5x+ FORTRESS | Mitigated","distanceToPrice":number,"whyItMatters":"1 sentence — e.g. Held 7x, rejected with displacement each time"}],
  "activeZone": {"id":"...","name":"..."} | null,
  "signalType": "Reversal | Continuation | Retest | null",
  "alertType": "ZONE APPROACHING | ZONE TESTED | BULLISH REJECTION | BEARISH REJECTION | BULLISH BREAKOUT | BEARISH BREAKDOWN | BUY SIGNAL | SELL SIGNAL | ZONE INVALIDATED | NO ALERT",
  "alertReason": "1 sentence"
}
Rules:
- ZONES vs SR: reactionZones = BOXES (low-high, predictive, from vision). geminiSR = LINES (single price, historical, from staticSR only). Never copy one into the other.
- ZONE STRENGTH: Every reactionZone MUST have touches + strength. touches = count of past reactions in that box. NO CAP. 5+ = VERY STRONG, 3-4 = STRONG, 2 = MEDIUM, 1 = WEAK. Never return touches=0. Sort by touches DESC.
- STATIC S/R: geminiSR MUST be ONLY levels from ENGINE HINTS > staticSR. If null, geminiSR=[].
- ORDER BLOCK: If ENGINE HINTS > orderBlocks has OB, MUST include it as reactionZone BULLISH OB / BEARISH OB with exact low/high.
- side MUST match direction: Bullish -> BUY, Bearish -> SELL, Neutral -> null.
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND entry inside HTF zone AND closed-candle confirmation AND invalidation AND no HTF SR blocking TP1 AND SMC + PA BOTH support it.
- Return max 8 reactionZones, HIGH/MEDIUM only, sorted by touches + distance. Zones within 2% of live price (5% BTC/ETH).
- activeZone = zone price is in / nearest to. If nowhere near any zone, activeZone = null and CANNOT be CONFIRMED (reversal/retest).
- If NO zone is TESTING / REACTION DETECTED / CONFIRMED, validatedStatus must be WAITING / TESTING, never CONFIRMED.
- If ANY hard rule fails -> TESTING / WAITING / INVALIDATED, NEVER CONFIRMED. Do NOT double-count: BOS + displacement + FVG from SAME move = ONE event.
- If entryModel is null or entry/sl/tp1 is null -> CANNOT be CONFIRMED.
- RR = |tp1-entry| / |entry-sl|. SL must be BEYOND full zone + buffer. TP1 must be BEFORE opposing zone.
- If PRIOR_CONFIRMED exists: judge it first (STILL VALID / INVALIDATED / EXPIRED).
- NEVER mention 5m or 15m. LTF confirmation = 30M when entry is 1H.
- If candles insufficient -> NO_TRADE / WAITING, never force a trade.
- CRITICAL JSON: Return STRICT JSON ONLY. No markdown, no trailing commas. If cut off, shorten reactionZones to 2 zones.
`;
    const norm = (s) => String(s || '').trim().toLowerCase();
    const envPreferred = opts.model || process.env.GEMINI_MODEL || '';
    const envList = (process.env.GEMINI_MODELS || '').split(',').map(norm).filter(Boolean);
    const rawOrder = [norm(envPreferred), ...envList, ...GEMINI_MODELS.map(norm)].filter(Boolean);
    const seen = new Set();
    let tryOrder = rawOrder.filter(m => { if (seen.has(m)) return false; seen.add(m); return !isDeadModel(m); });
    if (!tryOrder.length) tryOrder.push(...GEMINI_MODELS);
    // ✅ INTEGRATED: Scanner = cheap + fast. Was 8 models x 2 = 16 calls per symbol = 112 calls per scan = guaranteed 429.
    // Now scanner = first 3 models, 1 attempt each = max 3 calls per symbol. Signals keep full fallback.
    const isScanner = purpose === 'scanner';
    if (isScanner) tryOrder = tryOrder.slice(0, 3);
    const maxAttempts = isScanner ? 1 : 2;
    let rawText = null; let usedModel = null; let lastError = null; const allErrors = [];
    for (const model of tryOrder) {
      let gotIt = false;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try { rawText = await callGemini(SYSTEM_PROMPT, prompt, chartB64, model, geminiKey, purpose); usedModel = model; gotIt = true; break; }
        catch (e) {
          lastError = e; allErrors.push(`${model}: ${e.message.slice(0, 200)}`);
          if (isDeadError(e.message)) break; // 404 / thinking = don't retry same model
          if (!isQuotaError(e.message)) break;
          if (attempt < maxAttempts - 1) await new Promise(r => setTimeout(r, 2000));
        }
      }
      if (gotIt) break;
      await new Promise(r => setTimeout(r, 500));
    }
    if (!rawText) throw lastError ? new Error(`All Gemini models failed [${tryOrder.join(', ')}] — ${allErrors.join(' | ')}`) : new Error('All Gemini models failed');
    let parsed;
    try { parsed = safeParseGeminiJSON(rawText); }
    catch (parseErr) {
      const repairText = await callGemini(SYSTEM_PROMPT, prompt + `\n\nIMPORTANT: Your last reply was INVALID JSON (${parseErr.message.slice(0, 150)}). Return STRICT JSON ONLY, no markdown, no trailing commas. Keep reactionZones to max 2 zones.`, chartB64, usedModel, geminiKey, purpose);
      rawText = repairText;
      try { parsed = safeParseGeminiJSON(rawText); } catch (e2) { throw new Error(`Gemini returned broken JSON [${usedModel}]: ${e2.message}`); }
    }
    parsed.side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
    if (parsed.side === 'BUY') parsed.direction = 'Bullish'; else if (parsed.side === 'SELL') parsed.direction = 'Bearish'; else if (!parsed.direction) parsed.direction = 'Neutral';
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
    const live = opts.livePrice ?? engineResult.price;
    if (live && parsed.entry != null) {
      const distPct = Math.abs(Number(parsed.entry) - Number(live)) / Number(live);
      const maxPct = ['BTCUSD', 'ETHUSD'].includes(engineResult.symbol) ? 0.05 : 0.02;
      if (distPct > maxPct) { parsed.validatedStatus = 'INVALIDATED'; parsed.missingConditions = [...(parsed.missingConditions || []), `Hallucinated entry ${parsed.entry} rejected — ${(distPct * 100).toFixed(2)}% away from live ${live}`]; parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = 0; parsed.score20 = 0; }
    }
    if (prior && parsed.validatedStatus === 'CONFIRMED' && prior.entry && parsed.entry && Math.abs(parsed.entry - prior.entry) / Math.abs(prior.entry) < 0.002 && !parsed.missingConditions?.some(m => /INVALIDATED|EXPIRED/i.test(m))) {
      parsed.entry = prior.entry; parsed.sl = prior.sl; parsed.tp1 = prior.tp1; parsed.tp2 = prior.tp2 || parsed.tp2;
      parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
      parsed.activeZone = prior.activeZone || parsed.activeZone;
    }
    if (parsed.validatedStatus === 'CONFIRMED') {
      if ((parsed.score20 ?? 0) < minScore20) parsed.validatedStatus = 'TESTING';
      if ((parsed.rr ?? 0) < minRR) parsed.validatedStatus = 'INVALIDATED';
      if (parsed.entry == null || parsed.sl == null || parsed.tp1 == null) parsed.validatedStatus = 'TESTING';
    }
    if (parsed.validatedStatus === 'INVALIDATED' && (parsed.score20 ?? 0) >= 12) parsed.score20 = 0;
    const validatedScore16 = Math.round(((parsed.score20 ?? 0) / 20) * 16);
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A+' : (parsed.score20 ?? 0) >= 12 ? 'A' : (parsed.score20 ?? 0) >= 8 ? 'B' : 'C';

    // ✅ ENRICH: recount touches from REAL candles, NO CAP, sort strongest first
    const strengthCandles = candles['1H'] || candles['30m'] || candles[engineResult.entryTf] || [];
    const enrichedZones = enrichZonesWithStrength(parsed.reactionZones || [], strengthCandles);
    const enrichedSR = (parsed.geminiSR || []).map(s => {
      const t = countZoneTouches(strengthCandles, s.low || s.price, s.high || s.price, s.type);
      return { ...s, touches: t > 0 ? t : (s.touches || 1), strength: strengthFromTouches(t > 0 ? t : (s.touches || 1)) };
    });

    return {
      ...parsed, side: parsed.side || null, validatedScore: validatedScore16, score20: parsed.score20 ?? 0, grade,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      reactionZones: enrichedZones, activeZone: parsed.activeZone || null,
      signalType: parsed.signalType || null, alertType: parsed.alertType || 'NO ALERT', alertReason: parsed.alertReason || '',
      geminiMTF: parsed.geminiMTF || null, geminiSMC: parsed.geminiSMC || null, geminiSR: enrichedSR,
      source: 'gemini-decider-vision-v3-static-sr', _usedModel: usedModel,
    };
  } catch (e) {
    console.error('Gemini failed, NO fallback to engine CONFIRMED:', e.message);
    return {
      aiExplanation: 'Gemini unavailable — no AI decision, holding. Engine hints only, not a signal.',
      validatedScore: 0, score20: 0, grade: 'C', validatedStatus: 'TESTING', finalDecision: 'WAIT FOR CONFIRMATION',
      side: null, direction: engineResult.direction || 'Neutral', entryModel: null, entry: null, sl: null, tp1: null, tp2: null, rr: null,
      missingConditions: ['Gemini unavailable'], reactionZones: [], activeZone: null, signalType: null, alertType: 'NO ALERT', alertReason: '',
      geminiMTF: null, geminiSMC: null, geminiSR: null, source: 'gemini-failed-hold', geminiError: e.message
    };
  }
}
