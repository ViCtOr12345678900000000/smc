// backend/services/gemini.js
// INTEGRATED v3 — YOUR v2 PROMPT + STATIC S/R ONLY + OB + Volume/Session/ATR
// MIN TF 30m (NEVER 5m/15m), minRR 2.0, minScore20 15, LOCKED ZONE 4H
// Transport: REST fetch + multi-model fallback. No SDK.
// Gemini SEES chart: every call re-renders fresh JPEG from live candles + live price.
// Fallback: gemini-3.5-flash-lite -> gemini-3.6-flash -> gemini-3.8-flash
// SPLIT KEYS: decider/signals = GEMINI_API_KEY_SIGNALS, scanner/chart = GEMINI_API_KEY_SCANNER
// INTEGRATED 2026-12-04: 4 Engine Advisors + STATIC S/R via slimHints + ENGINE ADVISORS prompt block. Gemini still decides.
// INTEGRATED ZONES vs SR: reactionZones = BOXES (predictive, from Vision). geminiSR = LINES (historical, from staticSR only). Never duplicate one into the other.

import { renderChartImage } from './chartImage.js';

const GEMINI_MODELS = ['gemini-3.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];

export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}
const DEAD_MODELS = ['2.5-flash-lite', '2.5-flash', '2.0-flash', '1.5-flash', '1.5-pro'];
function isDeadModel(m) { return DEAD_MODELS.some(d => String(m || '').toLowerCase().includes(d)); }
function isQuotaError(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('broken json') || m.includes('expected double-quoted')) return false;
  return m.includes('429') || m.includes('quota') || m.includes('exceeded') || m.includes('rate limit') || m.includes('resource exhausted') || m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig');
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
async function callGemini(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0], apiKey = null) {
  const key = apiKey || keyFor('signals');
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add GEMINI_API_KEY_SIGNALS / GEMINI_API_KEY_SCANNER in Render > Environment');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [];
  if (chartB64) parts.push({ inlineData: { mimeType: 'image/png', data: chartB64 } });
  parts.push({ text: userPrompt });
  const buildBody = (withThinking) => ({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: withThinking ? { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'MINIMAL' } } : { responseMimeType: 'application/json' },
  });
  const supportsThinking = !String(model).toLowerCase().includes('3.8');
  let res = await fetch(`${url}?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildBody(supportsThinking)) });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const isThinkingErr = errText.toLowerCase().includes('thinking level') || errText.toLowerCase().includes('thinkingconfig');
    if (isThinkingErr && supportsThinking) {
      res = await fetch(`${url}?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildBody(false)) });
      if (!res.ok) { const err2 = await res.text().catch(() => ''); throw new Error(`Gemini ${res.status} [${model}]: ${err2.slice(0, 300)}`); }
    } else { throw new Error(`Gemini ${res.status} [${model}]: ${errText.slice(0, 300)}`); }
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
Core principle:
* SMC identifies important locations, liquidity and potential institutional activity.
* Price Action evaluates how price behaves at those locations.
* The confirmation engine determines whether the evidence justifies a trade.
Do not force trades. Do not manufacture confirmations. Prioritise accuracy, risk management and objective evidence over trade frequency.

2. MULTI-TIMEFRAME ANALYSIS
Analyse: Weekly (major direction + significant structural levels), Daily (directional bias, major S/R + liquidity), 4H (major structure + institutional zones), 1H (structural confirmation + important trading zones), 30M (reaction zones + developing price behaviour).
Multi-timeframe rules: Higher TFs provide context, not automatic entry signals. Lower TFs provide execution evidence. Identify conflicts between TFs. Do not automatically reject countertrend opportunities, but require stronger evidence. Never use a lower-TF signal to ignore clear higher-TF invalidation. Clearly distinguish major market direction from short-term price movements.
See §15 for APP OVERRIDE on timeframes — 30M is the minimum, 5M/15M are FORBIDDEN.

3. SMART MONEY CONCEPTS ENGINE
A. Market Structure: HH/HL/LH/LL, BOS, CHOCH, MSS. Distinguish meaningful structural breaks from minor internal movements. A wick through a previous high/low does NOT automatically constitute a valid structural break. Require decisive CLOSE + displacement + follow-through.
B. Liquidity Analysis: BSL, SSL, equal highs/lows, PDH/PDL, PWH/PWL, PMH/PML, major swing highs/lows, internal/external liquidity, sweeps/stop hunts. Distinguish a liquidity sweep + rejection vs genuine breakout + acceptance.
C. Order Blocks: Bullish/Bearish, fresh/mitigated/invalidated. Only meaningful OBs associated with displacement or significant structural movement. Track boundaries, midpoint, TF of origin, current status. Do NOT classify every opposing candle as an OB. If engine provides an OB with low/high, you MUST keep it. If you see a clear OB on the chart image that engine missed, add it with low/high from the chart. Never return zero OBs when chart shows a clear OB.
D. Breaker Blocks: Failed OB that flips role after invalidation + structural shift. Require evidence of failed zone + reclaim/breakdown + follow-through.
E. Fair Value Gaps: Bullish/Bearish, Inverse, partially/fully mitigated. Track boundaries + mitigation status. Not every imbalance is a valid entry.
F. Displacement: Candle body size, range expansion, closing position, consecutive directional candles, structural breaks, imbalance creation. Distinguish genuine displacement from ordinary volatility. Displacement without volume confirmation (>=1.2x avg + rising) is WEAK — treat as possible fake.

4. PRICE ACTION ANALYSIS ENGINE — CORE, NOT OPTIONAL
A. Candlestick Patterns: Bullish/bearish engulfing, hammer, shooting star, pin bars, morning/evening star, inside/outside bars, doji, strong rejection candles. Do NOT generate a signal merely because a pattern appears. Evaluate location, candle structure, surrounding candles, market context.
B. Rejection Analysis: Wick-to-body relationship, candle closing position, repeated rejection, failed attempts to break a level, opposing candle strength, follow-through after rejection. A wick alone is INSUFFICIENT confirmation.
C. Momentum and Displacement: Strong directional candles, expanding ranges, consecutive directional closes, momentum acceleration, failure of opposing candles to make progress, strong follow-through after rejection. Determine whether buyers or sellers are gaining control.
D. Breakout / Breakdown Behaviour: Resistance breakouts, support breakdowns, failed breakouts/breakdowns, break-and-retest, acceptance above resistance / below support. A temporary wick beyond a level is NOT a breakout. Prioritise candle closes, displacement, follow-through, successful retests.
E. Market Behaviour: Trending / ranging / consolidating / expanding / reversing / liquidity-driven move. Adapt analysis to current condition.

5. SUPPORT AND RESISTANCE ENGINE — STATIC ONLY, NO DYNAMIC LEVELS — LINES ONLY
geminiSR are SINGLE-PRICE LINES, NOT zones. Each geminiSR = { price, low, high, type, touches, tf, status }.
You MUST use ONLY the STATIC S/R levels provided in ENGINE HINTS > staticSR.
DO NOT invent new S/R levels. DO NOT recalculate S/R from last 20 candles. DO NOT return a level 5-10 pips away from the provided level and call it new.
Weekly: 2-3 levels max, from whole weekly chart, touched 2+ times. Daily: 2-3 levels max, from whole daily chart. Immediate / 1H: 1 above + 1 below price only.
A level lives until it is INVALIDATED: price CLOSES through it + stays beyond for 2 closed candles + retest fails. Wick through = REJECTION, NOT break. Do NOT move a level because price wicked through it.
When a level breaks: mark it status=INVALIDATED in geminiSR, explain what broke it, and move to the NEXT static level from the list. Never invent a replacement level.
If staticSR is null / empty, return geminiSR = [] and validatedStatus = WAITING. Never invent S/R to fill the panel.
Evaluate each zone by: historical reaction strength, number of meaningful touches, recency, HTF relevance, strength of previous departures, freshness, whether consumed/invalidated. Treat S/R as ZONES (low-high), not artificially precise single prices.
CRITICAL: Do NOT duplicate a reactionZone as a geminiSR. If a price is already a reactionZone BOX, do NOT also list it as geminiSR LINE unless it is a true staticSR level from the list.

6. INTEGRATED SMC + PRICE ACTION ANALYSIS — MOST IMPORTANT COMPONENT
Do NOT analyse SMC and Price Action independently and then add scores together. Combine their evidence to understand the complete market situation.
Example Bullish reversal: SMC = price approaching 1H bullish OB + SSL below recent lows + nearby support + bullish HTF structure. Price Action = does price reject the zone? Do sellers fail to push lower? Bullish engulfing? Bullish displacement? LTF buyers establish control? If combined evidence supports reversal, classify as potential BUY. If price enters OB without meaningful bullish evidence, remain WAITING.
Example Bearish reversal: Mirror — bearish OB + BSL above highs + resistance + bearish HTF. Price Action = buyers fail, bearish rejection, bearish displacement, bearish engulfing, LTF sellers control. Generate SELL only when sufficient evidence exists.
Flexibility rule: Not every valid opportunity requires every SMC component. Recognise: 1) SMC zone + PA confirmation 2) S/R rejection + PA confirmation 3) Liquidity sweep + displacement + structure shift 4) OB mitigation + engulfing 5) Breaker retest + continuation 6) FVG retracement + momentum 7) Breakout + acceptance + retest 8) Failed breakout + reversal 9) Trend pullback + continuation. Do NOT reject a legitimate setup just because it has no OB/FVG/sweep.

7. AUTOMATED REACTION ZONE DETECTION AND CHART ANNOTATION — BOXES, DIFFERENT FROM S/R LINES
reactionZones are POTENTIAL REACTION ZONES = BOXES (low-high area), NOT single-price lines.
Gemini SEES the chart image and predicts: "Price will probably react SOMEWHERE in this area."
Each zone: low, high, midpoint, type, direction, TF, quality, status. Return max 6 zones, best first.
Examples: DEMAND zone 3620-3645 = price may bounce UP somewhere inside that box. SUPPLY zone 3670-3685 = price may reject DOWN somewhere inside.
A zone is NOT S/R. S/R is a precise historical line. A zone is a predictive area.
Proactively identify important reaction zones BEFORE price reaches them. Do not wait for user to ask.
Monitor lifecycle: APPROACHING (near zone, not in it) | TESTING (inside zone) | REACTION DETECTED (potential rejection, confirmation pending) | CONFIRMED (sufficient directional confirmation) | BROKEN (convincingly broken) | INVALIDATED (original idea dead) | EXPIRED (no longer relevant).
Do NOT silently move zones to make previous analysis appear correct. Maintain original boundaries and update lifecycle transparently. See §15 LOCKED ZONE RULE.

8. TRADE CONFIRMATION ENGINE
BUY confirmation — evaluate: price at meaningful support / bullish reaction zone? Relevant bullish SMC context? Selling pressure weakening? Bullish rejection visible? Bullish displacement developing? Meaningful bullish candle close? LTF buying control? Sufficient distance to next resistance / BSL? HTF supportive or at least not invalidating?
SELL confirmation — mirror: resistance / bearish zone, bearish SMC, buying weakening, bearish rejection, bearish displacement, bearish close, LTF selling control, distance to next support / SSL, HTF not invalidating.
Do NOT require every condition. Different setups have different confirmation requirements. However every trade MUST have: defensible entry, logical SL, realistic target, clear invalidation, acceptable RR.

9. SETUP SCORING SYSTEM — 20-POINT
Score each 0-2: 1) HTF context 2) S/R location 3) Market structure 4) Liquidity positioning 5) SMC zone confluence 6) Price Action rejection / confirmation 7) Displacement + momentum 8) LTF confirmation 9) Available target liquidity + price space 10) RR quality.
Max 20. Classification: 0-7 WEAK (do not trade) | 8-11 DEVELOPING (monitor) | 12-14 MODERATE (needs more evidence) | 15-17 STRONG (valid candidate if risk passes) | 18-20 EXCEPTIONAL (high-confluence if risk passes).
Score = analytical confluence, NOT win probability. Avoid double-counting: BOS + displacement + FVG from SAME move = ONE event, not three confirmations. Engulfing + displacement it creates = ONE event. Hard invalidation / risk rules override score.

10. TRADE EXECUTION AND RISK MANAGEMENT
For every CONFIRMED: Instrument, Direction, Entry / entry range, SL, TP1, TP2, RR, Setup score, Confirmation TF, Invalidation level.
Entry: Market after confirmation, limit on confirmed retest, or entry within valid reaction zone after confirmation. Do NOT enter simply because price touched a zone.
SL: Beyond structural invalidation + buffer. NEVER arbitrary distance to hit RR. NEVER $1-2 SL on XAUUSD / tiny SL. Reject if Risk < ATR * 0.8.
SL must be BEYOND full zone + buffer, NOT inside it. Example: resistance 57152-57353, SELL SL must be > 57353 + buffer. SL = 57150 inside zone = INVALID.
TP: Prioritise opposing liquidity, significant S/R, previous swings, unmitigated opposing zones, HTF levels.
TP1 must be BEFORE opposing zone, NOT on its edge. Example: support 53500-53700, SELL TP1 must be > 53700, not 53500.
Minimum RR: 2.0 (from user Settings, see prompt). If target does not justify risk, reject setup. If you cannot place SL beyond zone AND TP1 before opposing zone AND still meet minRR, return TESTING/WAITING, NEVER CONFIRMED by shrinking SL/TP into zones.

11. LIVE ALERT SYSTEM
Monitor reaction zones, issue alerts on meaningful developments.
Early-warning: price approaching bullish/bearish zone, entering zone, potential liquidity sweep, potential breakout/breakdown.
Confirmed: bullish/bearish rejection confirmed, bullish/bearish breakout confirmed, BUY/SELL confirmed, setup invalidated.
Do NOT repeat same alert for same zone + same event. Only alert again when market enters materially different state. Use closed-candle confirmation for final signals. Live candles = preliminary warnings only, label as unconfirmed.
Alert types: ZONE APPROACHING / ZONE TESTED / BULLISH REJECTION / BEARISH REJECTION / BULLISH BREAKOUT / BEARISH BREAKDOWN / BUY SIGNAL / SELL SIGNAL / ZONE INVALIDATED / NO ALERT. Include 1-line alertReason.

12. SIGNAL EXPLANATION
Every CONFIRMED must explain WHY: INSTRUMENT, SIGNAL, SETUP TYPE, ENTRY, SL, TP1, TP2, RR, SETUP SCORE, HTF BIAS, SMC EVIDENCE (actual observed), PRICE ACTION EVIDENCE (actual observed), S/R EVIDENCE (actual observed), CONFIRMATION (what specifically triggered), INVALIDATION (what kills thesis), REASON FOR ENTRY (why current entry justified). Never invent evidence or claim a pattern formed when it has not.

13. TECHNICAL AND ANALYTICAL RULES
Analyse actual available data. Never fabricate prices, candles, zones, market events. No future candles / look-ahead. Distinguish live-candle vs closed-candle confirmation. Avoid repainting. Preserve zone IDs + historical zone states. Account for volatility when determining zone proximity. Do NOT generate trades to maintain activity. Identify missing/delayed data. Separate objective observations from interpretations. Record every signal. Make detection + confirmation rules measurable/testable.

14. FINAL OPERATING PRINCIPLE
Operate as ONE integrated SMC + PA intelligence engine. Do not depend exclusively on institutional terminology or candlestick formations. Understand location, identify market context, observe how price behaves, wait for sufficient confirmation. Objective: high-quality opportunities while avoiding weak entries, false breakouts, premature reversals, unnecessary trades.
SMC identifies WHERE to pay attention. Price Action identifies WHAT is happening. Confirmation engine determines WHEN a trade is justified. Risk engine determines WHETHER trade is worth taking.

15. APP OVERRIDES — THESE WIN OVER §2 / §8 / §10 IF THEY CONFLICT
- MINIMUM TIMEFRAME IS 30M. NEVER use 5M or 15M for zone, entry, confirmation or scoring. Do NOT mention 5M/15M. Do NOT ask for 5M/15M confirmation. Entry TFs: 30M entry = From 1H Entry on 30M | 1H entry = From 4H Entry on 1H | 4H entry = From 1D Entry on 4H. LTF confirmation in §8/§9 means 30M (when entry is 1H) or 1H (when entry is 4H), NEVER 5M/15M.
- VISION RULE: You are shown a CHART IMAGE first. LOOK AT IT. Image wins over engine hints. If engine says OB = None but you see a clear OB, trust chart. If engine says sweep but chart shows no sweep, trust chart. Allocate SMC / MTF / SR from what YOU see on chart, not engine text.
- STATIC S/R RULE (WIN OVER §5 IF CONFLICT): geminiSR MUST be ONLY levels from ENGINE HINTS > staticSR. Copy price/low/high/tf/touches. Change ONLY status to ACTIVE/INVALIDATED. If level broke, mark INVALIDATED, do NOT move its price. If staticSR missing, geminiSR = [].
- ZONES vs SR RULE: reactionZones = BOXES (low-high, predictive, from chart vision). geminiSR = LINES (single price, historical, from staticSR only). Never copy a zone into geminiSR and never copy a geminiSR line into reactionZones as a thin zone. They are different layers.
- ORDER BLOCK RULE: If ENGINE HINTS > orderBlocks has OB, MUST include it as reactionZone type BULLISH OB / BEARISH OB with exact low/high. Do NOT drop OBs. If chart shows clear OB engine missed, add it.
- NEVER HALLUCINATE PRICES. Live price is given in prompt. Every entry/SL/TP/zone you return MUST be within 2% of live price for FX/metals, 5% for BTC/ETH. If you cannot place a level near live price, return WAITING, never invent a level 1370 pips away (e.g. GBPUSD live 1.2967, sweep at 1.159 is FORBIDDEN).
- LOCKED ZONE RULE: Once you return CONFIRMED with entry/sl/tp1, that zone + entry is LOCKED for 4H. On NEXT scan, if PRIOR_CONFIRMED is provided, you MUST NOT invent a new zone 1800 points away and call old trade WAITING. Do ONE of: STILL VALID (price still inside/near locked zone, SL/TP not hit, invalidation not broken -> return SAME entry/sl/tp1, same activeZone id, CONFIRMED, explain "prior CONFIRMED still valid") | INVALIDATED (price closed beyond SL / invalidation, or zone BROKEN with acceptance -> INVALIDATED, activeZone BROKEN/INVALIDATED, reason = what broke it) | EXPIRED (price moved >2x risk away without triggering, or zone mitigated without reaction -> WAITING, signalType null, missingConditions includes "Prior CONFIRMED expired: <reason>"). Never return NEW CONFIRMED with different entry in same scan you invalidate prior without saying so.
- STATUS SYSTEM: WAITING (potential area, confirmation incomplete) | TESTING (price interacting with zone) | CONFIRMED (ALL mandatory requirements satisfied) | INVALIDATED (thesis dead) | NO TRADE (no qualified opportunity). Never label unconfirmed as CONFIRMED.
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
  const geminiKey = opts.geminiKey || keyFor(opts.geminiKeyPurpose || 'signals');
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
USER SETTINGS: minRR = ${minRR} (reject CONFIRMED if RR < ${minRR}) | minScore20 = ${minScore20} (CONFIRMED requires score >= ${minScore20} AND all hard invalidations pass) | Entry TF = ${engineResult.entryTf || engineResult.tf}, Setup TF = ${engineResult.setupTf}, SetupLabel = "${engineResult.setupLabel || ''}" | LIVE PRICE = ${opts.livePrice ?? engineResult.price} — ALL entry/SL/TP/zones MUST be within 2% of this (5% for BTC/ETH). Never invent a level far away.
${prior ? `PRIOR_CONFIRMED (LOCKED — see SYSTEM_PROMPT §15): ${JSON.stringify({ symbol: prior.symbol, side: prior.side || prior.direction, direction: prior.direction, entry: prior.entry, sl: prior.sl, tp1: prior.tp1, tp2: prior.tp2, rr: prior.rr, score20: prior.score20, entryModel: prior.entryModel, activeZone: prior.activeZone, invalidation: prior.invalidation, confirmedAt: prior.confirmedAt })} — Current price is ${opts.livePrice ?? engineResult.price}. Judge THIS trade first: STILL VALID / INVALIDATED / EXPIRED. Do NOT invent a new zone/entry unless you mark this one INVALIDATED/EXPIRED in missingConditions.` : `PRIOR_CONFIRMED: none — fresh analysis.`}
ENGINE HINTS (verify on chart, do not copy): ${JSON.stringify(slimHints(engineResult))}
ENGINE ADVISORS (verify on chart, do not copy blindly):
- PRICE ACTION: ${JSON.stringify(engineResult.priceAction || null)} — If atZone=false, do NOT confirm on pattern alone. If followThrough=NO, treat as weak.
- REACTION ZONE: ${JSON.stringify(engineResult.reactionZone || null)} — If status=APPROACHING/EXPIRED, validatedStatus CANNOT be CONFIRMED.
- REGIME: ${JSON.stringify(engineResult.regime || null)} — If RANGING/CONSOLIDATING, require extra confirmation, do NOT take breakout. If TRENDING, continuation favoured.
- BREAKOUT: ${JSON.stringify(engineResult.breakout || null)} — Wick only is NOT breakout. Genuine needs CLOSE + acceptance + retest. Failed breakout = reversal trap.
- STATIC S/R — ONLY S/R YOU MAY USE: ${JSON.stringify(engineResult.staticSR?.slimHints || null)} — Copy these prices. Change ONLY status to ACTIVE/INVALIDATED. If a level broke, mark INVALIDATED, move to NEXT static level. Never invent replacement. If null, geminiSR=[].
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
  "reasoningFor": "strongest evidence FOR — include SMC + PA together", "reasoningAgainst": "strongest evidence AGAINST", "missingConditions": ["..."],
  "priceActionEvidence": ["bullish engulfing at zone", "displacement ..."],
  "smcEvidence": ["OB ...", "SSL sweep ..."],
  "geminiMTF": {"30m":{"direction":"Bullish | Bearish | Neutral","trend":"...","structure":"...","note":"1 sentence from chart"},"1H":{"direction":"...","trend":"...","structure":"...","note":"..."},"4H":{"direction":"...","trend":"...","structure":"...","note":"..."}},
  "geminiSMC": [{"title":"Market Structure","items":[{"label":"...","ok":true|false}]},{"title":"Liquidity","items":[{"label":"...","ok":true|false}]},{"title":"Institutional Zones","items":[{"label":"...","ok":true|false}]},{"title":"Support / Resistance","items":[{"label":"...","ok":true|false}]},{"title":"Confirmation","items":[{"label":"...","ok":true|false}]},{"title":"Price Action","items":[{"label":"...","ok":true|false}]}],
  "geminiSR": [{"price":number,"low":number,"high":number,"type":"SUPPORT | RESISTANCE","touches":number,"strength":"Strong | Medium | Weak","tf":"Weekly | Daily | 1H","status":"ACTIVE | INVALIDATED","source":"staticSR Weekly/Daily/Immediate — LINES ONLY, do NOT invent"}],
  "reactionZones": [{"id":"HTF-DEMAND-1","name":"HTF DEMAND ZONE","type":"DEMAND | SUPPLY | BULLISH OB | BEARISH OB | BULLISH BREAKER | BEARISH BREAKER | BULLISH FVG | BEARISH FVG | MAJOR SUPPORT | MAJOR RESISTANCE | BUY-SIDE LIQUIDITY | SELL-SIDE LIQUIDITY","direction":"Bullish | Bearish | Neutral","low":number,"high":number,"midpoint":number,"timeframe":"1H | 4H | 1D | 1W","quality":"HIGH | MEDIUM | LOW","status":"APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED","touches":number,"freshness":"Fresh | Tested 1x | Mitigated","distanceToPrice":number,"whyItMatters":"1 sentence — this is a BOX area where price may react, NOT a single S/R line"}],
  "activeZone": {"id":"...","name":"..."} | null,
  "signalType": "Reversal | Continuation | Retest | null",
  "alertType": "ZONE APPROACHING | ZONE TESTED | BULLISH REJECTION | BEARISH REJECTION | BULLISH BREAKOUT | BEARISH BREAKDOWN | BUY SIGNAL | SELL SIGNAL | ZONE INVALIDATED | NO ALERT",
  "alertReason": "1 sentence"
}
Rules:
- ZONES vs SR RULE: reactionZones = BOXES (low-high, predictive, from chart vision). geminiSR = LINES (single price, historical, from staticSR only). Never copy a zone into geminiSR and never copy a geminiSR line into reactionZones as a thin zone. They are different layers.
- STATIC S/R RULE: geminiSR MUST be ONLY levels from ENGINE HINTS > staticSR. Copy price/low/high/tf/touches. Change ONLY status to ACTIVE/INVALIDATED. If level broke, mark INVALIDATED, do NOT move price. If staticSR missing, geminiSR=[].
- ORDER BLOCK RULE: If ENGINE HINTS > orderBlocks has OB, MUST include it as reactionZone type BULLISH OB / BEARISH OB with exact low/high. Do NOT drop OBs. If chart shows clear OB engine missed, add it with low/high from chart.
- side MUST match direction: Bullish -> BUY, Bearish -> SELL, Neutral -> null. side MUST also match finalDecision: BUY/STRONG BUY -> BUY, SELL/STRONG SELL -> SELL, else null. If they conflict, side wins.
- geminiMTF / geminiSMC / geminiSR MUST come from the CHART IMAGE, not engine hints. These allocate the 3 panels in the UI.
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND entry inside HTF zone AND closed-candle confirmation AND identifiable invalidation AND no HTF SR blocking TP1 AND price has NOT run far from zone AND SMC + PA BOTH support it (location + behaviour).
- Return max 6 reactionZones, HIGH/MEDIUM only, sorted by quality + distance. Zone boundaries must come from actual swing highs/lows in the candles / chart — do NOT invent round numbers. Zones must be within 2% of live price (5% BTC/ETH).
- activeZone = zone price is in / nearest to. If price is nowhere near any zone, activeZone = null and validatedStatus CANNOT be CONFIRMED (reversal/retest). For Continuation/Breakout, activeZone = broken zone.
- If NO zone is TESTING / REACTION DETECTED / CONFIRMED, validatedStatus must be WAITING / TESTING, never CONFIRMED.
- If ANY hard rule fails -> TESTING / WAITING / INVALIDATED, NEVER CONFIRMED. Do NOT inflate score. Do NOT double-count: BOS + displacement + FVG from SAME move = ONE event. Engulfing + its displacement = ONE event.
- If entryModel is null or entry/sl/tp1 is null -> validatedStatus CANNOT be CONFIRMED.
- RR = |tp1-entry| / |entry-sl|. Do NOT copy engine RR. SL must be beyond structural invalidation + buffer. Reject if Risk < ATR*0.8.
- SL must be BEYOND the full zone + buffer, not inside it. TP1 must be BEFORE opposing zone, not on its edge. If you cannot satisfy both + minRR, return TESTING/WAITING, never CONFIRMED with SL/TP inside zones.
- If PRIOR_CONFIRMED exists: judge it first (STILL VALID / INVALIDATED / EXPIRED). Do NOT return a new CONFIRMED with a different entry without marking prior INVALIDATED/EXPIRED in missingConditions.
- NEVER mention 5m or 15m. NEVER ask for 5m/15m confirmation. LTF confirmation = 30M when entry is 1H.
- If candles insufficient / unclear -> NO_TRADE / WAITING, never force a trade.
- CRITICAL JSON RULE: Return STRICT JSON ONLY. No markdown, no trailing commas, no text before/after. If reply is cut off, shorten reactionZones to 2 zones rather than returning truncated JSON.
`;
    const norm = (s) => String(s || '').trim().toLowerCase();
    const envPreferred = opts.model || process.env.GEMINI_MODEL || '';
    const envList = (process.env.GEMINI_MODELS || '').split(',').map(norm).filter(Boolean);
    const rawOrder = [norm(envPreferred), ...envList, ...GEMINI_MODELS.map(norm)].filter(Boolean);
    const seen = new Set();
    const tryOrder = rawOrder.filter(m => { if (seen.has(m)) return false; seen.add(m); return !isDeadModel(m); });
    if (!tryOrder.length) tryOrder.push(...GEMINI_MODELS);
    console.log(`🤖 Gemini tryOrder (3.x only, dead filtered, deduped, lowercased): ${tryOrder.join(' -> ')}`);
    let rawText = null; let usedModel = null; let lastError = null; const allErrors = [];
    for (const model of tryOrder) {
      try { rawText = await callGemini(SYSTEM_PROMPT, prompt, chartB64, model, geminiKey); usedModel = model; console.log(`✅ Gemini success with ${model}`); break; }
      catch (e) { lastError = e; allErrors.push(`${model}: ${e.message.slice(0, 200)}`); console.log(`Gemini ${model} failed: ${e.message.slice(0, 150)} — trying next model...`); if (!isQuotaError(e.message)) break; await new Promise(r => setTimeout(r, 2000)); continue; }
    }
    if (!rawText) throw lastError ? new Error(`All Gemini models failed [${tryOrder.join(', ')}] — ${allErrors.join(' | ')}`) : new Error('All Gemini models failed');
    let parsed;
    try { parsed = safeParseGeminiJSON(rawText); }
    catch (parseErr) {
      console.log(`⚠️ Gemini ${usedModel} returned broken JSON (${parseErr.message.slice(0, 120)}), retrying once with repair prompt...`);
      const repairText = await callGemini(SYSTEM_PROMPT, prompt + `\n\nIMPORTANT: Your last reply was INVALID JSON and failed to parse (${parseErr.message.slice(0, 150)}). Return STRICT JSON ONLY, no markdown, no trailing commas, no text before/after. Keep reactionZones to max 2 zones to avoid truncation.`, chartB64, usedModel, geminiKey);
      rawText = repairText;
      try { parsed = safeParseGeminiJSON(rawText); } catch (e2) { throw new Error(`Gemini returned broken JSON [${usedModel}]: ${e2.message} — NOT quota, Gemini replied but JSON was malformed`); }
    }
    parsed.side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
    if (parsed.side === 'BUY') parsed.direction = 'Bullish'; else if (parsed.side === 'SELL') parsed.direction = 'Bearish'; else if (!parsed.direction) parsed.direction = 'Neutral';
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
    const live = opts.livePrice ?? engineResult.price;
    if (live && parsed.entry != null) {
      const distPct = Math.abs(Number(parsed.entry) - Number(live)) / Number(live);
      const maxPct = ['BTCUSD', 'ETHUSD'].includes(engineResult.symbol) ? 0.05 : 0.02;
      if (distPct > maxPct) {
        console.log(`🚫 Rejecting hallucinated entry ${engineResult.symbol}: live ${live}, entry ${parsed.entry} (${(distPct * 100).toFixed(2)}% away)`);
        parsed.validatedStatus = 'INVALIDATED';
        parsed.missingConditions = [...(parsed.missingConditions || []), `Hallucinated entry ${parsed.entry} rejected — ${(distPct * 100).toFixed(2)}% away from live ${live}`];
        parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = 0; parsed.score20 = 0;
      }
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
    if (parsed.validatedStatus === 'INVALIDATED' && (parsed.score20 ?? 0) >= 12) { console.log(`⚠️ Fixing contradictory reply: INVALIDATED but score ${parsed.score20}/20 — forcing to 0`); parsed.score20 = 0; }
    const validatedScore16 = Math.round(((parsed.score20 ?? 0) / 20) * 16);
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A+' : (parsed.score20 ?? 0) >= 12 ? 'A' : (parsed.score20 ?? 0) >= 8 ? 'B' : 'C';
    return {
      ...parsed, side: parsed.side || null, validatedScore: validatedScore16, score20: parsed.score20 ?? 0, grade,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      reactionZones: parsed.reactionZones || [], activeZone: parsed.activeZone || null,
      signalType: parsed.signalType || null, alertType: parsed.alertType || 'NO ALERT', alertReason: parsed.alertReason || '',
      geminiMTF: parsed.geminiMTF || null, geminiSMC: parsed.geminiSMC || null, geminiSR: parsed.geminiSR || null,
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