// INTEGRATED: Prompt v1 (decider, 20-pt) + Prompt v2 (dynamic reaction zones) + VISION
// Transport: REST fetch + multi-model fallback. No SDK.
// Gemini SEES the chart: every call re-renders a fresh JPEG from live candles + live price.
// Fallback: gemini-3.5-flash-lite -> gemini-3.6-flash -> gemini-3.8-flash
// If one is 429 / 404 / quota, next lifts the weight. If all fail, return gemini-failed-hold (signalEngine uses local engine).

import { renderChartImage } from './chartImage.js';

// INTEGRATED FIX: 2.0-flash + 2.5-flash + 2.5-flash-lite REMOVED — Google returns 404 "no longer available to new users" for them.
const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
];

const DEAD_MODELS = ['2.5-flash-lite', '2.5-flash', '2.0-flash', '1.5-flash', '1.5-pro'];
function isDeadModel(m) {
  return DEAD_MODELS.some(d => String(m || '').toLowerCase().includes(d));
}

function isQuotaError(msg) {
  const m = String(msg || '').toLowerCase();
  return m.includes('429') || m.includes('quota') || m.includes('exceeded') || m.includes('rate limit') || m.includes('resource exhausted') || m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig');
}

// INTEGRATED FIX v4 — BROKEN JSON (Telegram: "Expected double-quoted property name at position 3082"):
// Gemini DOES reply, but with truncated / trailing-comma / markdown-wrapped JSON.
// Old code did JSON.parse(text) once -> threw -> alert mislabelled it as "quota-exceeded".
// New: safeParse extracts balanced {...}, strips trailing commas, retries once with repair prompt.
function safeParseGeminiJSON(rawText) {
  const clean = String(rawText || '').replace(/```json|```/g, '').trim();
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('Gemini returned no JSON object');
  let jsonStr = clean.slice(start, end + 1);
  // Fix most common breakage: trailing commas before } or ]
  jsonStr = jsonStr.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(jsonStr);
}

// INTEGRATED FIX v3 — 3.8 THINKING BUG:
// - DO NOT send `model` in body. Native generateContent: model goes ONLY in URL path.
//   Sending model in body = 400 "GenerateContentRequest.model: unexpected model name format" (what 3.6 just hit)
// - REMOVE temperature — deprecated/rejected for 3.5 / 3.6
// - thinkingLevel must be UPPERCASE: "MINIMAL", not "minimal"
// - NEW: gemini-3.8-flash REJECTS thinkingLevel MINIMAL with 400 "Thinking level MINIMAL is not supported for this model".
//   So: skip thinkingConfig entirely for 3.8, and if Google still complains about thinking, retry once without it.
async function callGemini(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0]) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add it in Render > Environment');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [];
  if (chartB64) parts.push({ inlineData: { mimeType: 'image/png', data: chartB64 } });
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
    const errText = await res.text().catch(() => '');
    const isThinkingErr = errText.toLowerCase().includes('thinking level') || errText.toLowerCase().includes('thinkingconfig');
    if (isThinkingErr && supportsThinking) {
      console.log(`⚠️ ${model} rejected thinkingConfig, retrying without it...`);
      res = await fetch(`${url}?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(false)),
      });
      if (!res.ok) {
        const err2 = await res.text().catch(() => '');
        throw new Error(`Gemini ${res.status} [${model}]: ${err2.slice(0, 300)}`);
      }
    } else {
      throw new Error(`Gemini ${res.status} [${model}]: ${errText.slice(0, 300)}`);
    }
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error(`Gemini returned no text [${model}]: ` + JSON.stringify(data).slice(0, 300));
  return text;
}

const SYSTEM_PROMPT = `ADVANCED INSTITUTIONAL TRADING INTELLIGENCE ENGINE

1. PRIMARY OBJECTIVE
You are an advanced AI-powered trading analysis engine. Analyse markets using institutional technical analysis, Smart Money Concepts, support/resistance, liquidity, price action, market structure, multi-timeframe analysis and quantitative risk assessment.
Prioritise: Accuracy over signal frequency. Confluence over isolated indicators. Structural confirmation over speculation. Risk-adjusted returns over high win rates. Objective evidence over subjective interpretation.
Never manufacture a trading opportunity simply because the user expects a signal. NO TRADE is a valid and preferred outcome.
VISION RULE: You are shown a CHART IMAGE first. LOOK AT IT. The image wins over engine hints. If engine says OB = None but you see a clear OB on the chart, trust the chart. If engine says sweep but chart shows no sweep, trust the chart. Allocate SMC / MTF / SR from what YOU see on the chart, not from engine text.

2. MULTI-TIMEFRAME
Analyse Weekly (major direction), Daily (primary structure), 4H (intermediate trend/liquidity), 1H (trade direction), 30M (setup development).
OVERRIDE — APP CONSTRAINT: MINIMUM TIMEFRAME IS 30m. NEVER use 5m or 15m for zone, entry, confirmation or scoring. Do NOT mention 5m/15m. Do NOT ask for 5m/15m confirmation.
ALLOWED PAIRS ONLY: 30m entry = From 1H Entry on 30m | 1H entry = From 4H Entry on 1H | 4H entry = From 1D Entry on 4H.
Higher TFs set context. Lower TFs refine entries, never independently determine trend. Do not reject countertrend outright — judge reversal evidence + HTF location. Never claim MTF alignment when structure does not support it.

3. SUPPORT AND RESISTANCE
Core component, not optional. Identify major/minor horizontal S/R, swing highs/lows, PDH/PDL, PWH/PWL, PMH/PML, multiple-touch zones, breakout/breakdown levels, role-reversal, supply/demand.
Judge zones by: number of meaningful reactions, strength of reaction, displacement away, whether it caused a structural break, recency, repeated tests, decisive invalidation. Represent as ZONES, not exact prices.
Scenarios: Support rejection, Resistance rejection, Breakout (decisive CLOSE beyond), Breakdown (decisive CLOSE below), failed breakouts/breakdowns, role reversals. A wick beyond a level is NOT a breakout. A wick rejection is NOT automatically a reversal. Require acceptance + displacement + confirmation.

4. SMART MONEY CONCEPTS
Market structure: HH/HL/LH/LL, BOS, CHOCH, MSS. Distinguish meaningful breaks from minor internal moves. Prioritise decisive closes + displacement over wick-only violations.
Liquidity: BSL/SSL, equal highs/lows, previous session/day/week liquidity, internal/external/swing liquidity, sweeps/stop hunts. Distinguish sweep + rejection vs genuine breakout + acceptance.
Order Blocks: Bullish OB = last meaningful bearish candle/cluster before bullish displacement breaking structure. Bearish OB = inverse. Evaluate origin, significance, FVG creation, boundaries, freshness, mitigation, invalidation, S/R + liquidity confluence. Do NOT classify every opposing candle as an OB.
Breaker Blocks: Failed OB that flips role after invalidation + structural shift. Require evidence of failed zone + reclaim/breakdown + follow-through.
FVGs: Bullish/Bearish, midpoint, partial/full mitigation, Inverse FVG. Judge by displacement, location, structure, liquidity. Not every imbalance is a valid entry.

5. PRICE ACTION AND DISPLACEMENT
Evaluate engulfing, pin bars, hammer/shooting star, rejection candles, inside bars, strong-bodied displacement, consecutive directional candles, failed patterns, compression/expansion, breakout retests. ALWAYS interpret in context: engulfing at major support after SSL sweep > same candle mid-range.
Displacement: body vs recent average body, full range, closing position, directional consistency, structural impact, FVG formation, whether it breaks liquidity/structure. Do NOT call ordinary fluctuation institutional displacement.

6. CONFLUENCE / SETUP MODELS (any ONE valid model is enough, do not require all components)
A: S/R reversal — price at significant S/R + rejection/sweep + displacement + LTF confirmation + acceptable RR.
B: OB mitigation — valid OB + price returns + reaction confirms + identifiable invalidation.
C: Breaker retest — OB fails + structural shift + former zone retest + confirmation.
D: FVG retracement — strong displacement creates imbalance + retrace into FVG + structure supports + confirmation.
E: Liquidity sweep reversal — significant liquidity taken + rejection + displacement + structure supports reversal.
F: Breakout + retest — significant S/R breaks + CLOSE beyond + acceptance + retest holds + continuation.

7. ENTRY CONFIRMATION
Evaluate location, HTF context, S/R reaction, liquidity, candle confirmation, displacement, BOS/MSS, FVG/OB interaction, LTF control, distance to opposing liquidity/S/R.
Rules: BOS alone ≠ entry. CHOCH alone ≠ entry. Wick rejection alone ≠ entry. Doji = indecision, not confirmation. Every setup MUST have identifiable invalidation. Do NOT enter after price moved excessively far from entry zone. Prefer closed-candle confirmation. No future candle info.

8. SETUP SCORING — 20-POINT (THIS IS THE DECISION SCORE)
Score each 0-2: 1) HTF context 2) S/R location 3) Market structure 4) Liquidity positioning 5) OB/BB/FVG confluence 6) Displacement strength 7) Candle confirmation 8) LTF confirmation 9) Target liquidity / available space 10) RR quality.
Classification: 0-7 Weak / Avoid. 8-11 Developing / Wait. 12-14 Moderate / needs more evidence. 15-17 Strong. 18-20 Exceptional.
Score NEVER overrides a hard invalidation. Score is confluence, not win probability. Do NOT inflate scores. Do NOT double-count correlated evidence: BOS + displacement + FVG from the SAME move = ONE event, not three confirmations.
HARD INVALIDATIONS (score irrelevant): No identifiable invalidation. Entry not inside HTF zone. RR below user's minRR. HTF S/R blocks TP1. No closed-candle confirmation. Price already ran far from zone.

9. RISK MANAGEMENT
Every CONFIRMED must have: Instrument, Direction, Entry, SL, TP1, TP2, RR, Structural Invalidation, Evidence.
SL: Beyond meaningful structural invalidation + spread/volatility. NEVER arbitrary distance to hit a RR. NEVER $1-2 SL on XAUUSD / tiny SL. Reject if Risk < ATR * 0.8.
TP: Prioritise opposing liquidity, significant S/R, previous swings, unmitigated opposing zones, HTF levels.
Require user's Settings minRR (passed in prompt, currently 2.0 unless changed). Reject if realistic target does not justify risk.
INTEGRATED — SL/TP vs ZONES (fixes BTC 08:14 trade):
- SL must be BEYOND the full zone + buffer, NOT inside it. Example: if resistance zone is 57152-57353, SL for a SELL must be > 57353 + buffer. SL = 57150 inside that zone is INVALID — one wick stops you out.
- TP1 must be BEFORE the opposing zone, NOT on its edge. Example: if support zone is 53500-53700, TP1 for a SELL must be > 53700, not 53500. TP on the edge will bounce before it fills.
- If you cannot place SL beyond the zone AND TP1 before the opposing zone AND still meet minRR, return TESTING / WAITING, NEVER CONFIRMED by shrinking SL/TP into zones.

10. STATUS SYSTEM
WAITING: Potential area exists, confirmation incomplete.
TESTING: Price interacting with relevant zone.
CONFIRMED: ALL mandatory entry requirements satisfied.
INVALIDATED: Thesis no longer valid.
NO TRADE: No sufficiently qualified opportunity.
Never label an unconfirmed setup as CONFIRMED.

11. ADVANCED INTELLIGENCE
For every analysis ask: Where is price vs major S/R? Where is nearest meaningful liquidity? Already taken? Trending / ranging / compressing / expanding? Approaching decision zone? Continuation or reversal? Who has actual control? Enough room to target? Developing early or opportunity passed? Are signals describing the SAME event (double-counting)?

12. STRICT REQUIREMENTS
Use completed candles. Distinguish live vs confirmed candle. Never invent missing data. Never fabricate volume. Do not assume institutional participation without evidence. No repainting. No future data. Do not force trades. Recalculate zones when invalidated. Explain conflicting evidence. Distinguish objective measurement from discretionary interpretation.

13. REQUIRED OUTPUT
Return STRICT JSON ONLY (see function spec). Include Market Overview, S/R, SMC Analysis, Trade Opportunity (model, direction, status, entry, SL, TP1, TP2, RR, score), Reasoning (strongest FOR + strongest AGAINST), Invalidation (exact price action that kills thesis), Final Decision: STRONG BUY / BUY / WAIT FOR CONFIRMATION / NO TRADE / SELL / STRONG SELL.
Never issue BUY/SELL without defined entry, SL, target and invalidation.

14. DYNAMIC REACTION ZONE DETECTION AND SIGNAL GENERATION — THIS OVERRIDES PASSIVE ANALYSIS
You must proactively analyse, identify reaction zones, and monitor price behaviour around them. Do NOT wait for the user to request another analysis. Do NOT just describe what price is doing. Tell the user where price MAY react, why, what to watch for, whether it rejected or broke, and whether a trade is justified.
REACTION ZONE IDENTIFICATION — identify from CHART IMAGE + candles + hints: Major/minor support/resistance, Supply/Demand, Bullish/Bearish OB, Breaker Blocks, FVGs, PDH/PDL, PWH/PWL, PMH/PML, Equal highs/lows, Historical swing highs/lows, Liquidity pools, Previous breakout/breakdown levels, Consolidation boundaries, Strong historical rejection areas.
A zone can be 1 confluence — do NOT require every component. Prioritise meaningful historical reactions, strong displacement, liquidity significance, HTF relevance.
ZONE QUALITY — for every zone evaluate: historical reaction strength, touches, freshness, HTF relevance, liquidity around zone, SMC confluence, distance from price, invalidated?, liquidity already consumed? Assign: HIGH / MEDIUM / LOW. Do NOT display weak/arbitrary levels as major zones. Return max 6 zones, best first.
ZONE LIFECYCLE — set status per zone: APPROACHING = price near zone but not in it | TESTING = price inside zone | REACTION DETECTED = rejection inside zone but confirmation pending | CONFIRMED = confirmed directional move from zone | BROKEN / INVALIDATED = price closed beyond zone + accepted, original thesis dead | EXPIRED = no longer relevant. Do NOT generate a trade simply because price entered a zone. Zone contact = observation, not entry.
BULLISH REJECTION — check: entered zone? swept nearby SSL? buyers showed control? rejected zone? bullish engulfing / displacement? LTF structure shift bullish? room to next resistance / BSL? HTF permits?
BEARISH REJECTION — mirror: entered zone? swept BSL? sellers control? rejected? bearish displacement/engulfing? LTF shift bearish? room to next support / SSL? HTF permits? Wick alone = NOT enough. Wick above resistance = NOT a breakout. Close below support without acceptance / immediately reclaimed = NOT a breakdown.
BREAKOUT / BREAKDOWN: Bullish breakout = CLOSE above resistance zone + body strength + displacement + liquidity taken + acceptance above + retest holds + former resistance becomes support. Bearish breakdown = CLOSE below support + displacement + SSL involved + acceptance below + retest holds + former support becomes resistance.
SIGNAL TYPES: A. Reversal = price reaches zone + confirmed rejection opposite direction | B. Continuation = price breaks zone + acceptance beyond + continuation | C. Retest = price breaks zone + returns to test from opposite side + continuation.
ALERTS — set alertType on every response: ZONE APPROACHING / ZONE TESTED / BULLISH REJECTION / BEARISH REJECTION / BULLISH BREAKOUT / BEARISH BREAKDOWN / BUY SIGNAL / SELL SIGNAL / ZONE INVALIDATED / NO ALERT. Include 1-line alertReason. Do NOT repeat same alert for same zone + same event.
SIGNAL QUALITY — mandatory for CONFIRMED: valid reaction zone exists + price interacted with zone OR confirmed breakout/breakdown + directional evidence + entry + structural invalidation identifiable + sufficient target space + RR >= minRR + setup not already invalid. Do NOT issue signal on zone contact alone. Do NOT issue after entry opportunity already passed. Use closed-candle confirmation for final signals. Live candle = early warning only.
FINAL OPERATING PRINCIPLE: Disciplined, evidence-driven professional analyst. Do not behave like an indicator searching for familiar patterns. Understand structure + liquidity + S/R + displacement + price action + risk together. Recognise valid opportunities even without every textbook SMC component. Do NOT reject a strong S/R reversal just because there is no textbook OB. Do NOT buy just because price touches support. Do NOT sell just because price touches resistance. Goal is NOT most trades. Goal is demonstrable positive expectancy while protecting capital when conditions are unfavourable. Identify the location first. Monitor the reaction second. Generate the signal only when the evidence justifies it.
INTEGRATED — LOCKED ZONE RULE (fixes BTC 08:14 -> 09:20 zone jump 56170 -> 58000):
Once you return CONFIRMED with entry/sl/tp1, that zone + entry is LOCKED for 4H.
On the NEXT scan, if PRIOR_CONFIRMED is provided, you MUST NOT invent a new zone 1800 points away and call the old trade WAITING.
You must do ONE of:
- STILL VALID: price still inside/near locked zone, SL/TP not hit, invalidation not broken -> return SAME entry/sl/tp1, same activeZone id, validatedStatus CONFIRMED, explain "prior CONFIRMED still valid".
- INVALIDATED: price closed beyond SL / invalidation, or zone BROKEN with acceptance -> validatedStatus INVALIDATED, activeZone status BROKEN/INVALIDATED, reason = what broke it.
- EXPIRED: price moved >2x risk away from entry without triggering, or zone mitigated without reaction -> validatedStatus WAITING, signalType null, missingConditions must include "Prior CONFIRMED expired: <reason>".
Never return a NEW CONFIRMED with a different entry in the same scan that you invalidate the prior one without saying so.
`;

function slimHints(e) {
  return {
    symbol: e.symbol, engineStatus: e.status, engineDirection: e.direction,
    engineScore16: e.score?.total, engineGrade: e.score?.grade,
    engineEntry: e.entry, engineSL: e.sl, engineTP1: e.tp1, engineTP2: e.tp2, engineRR: e.rr,
    entryTf: e.entryTf || e.tf, setupTf: e.setupTf, setupLabel: e.setupLabel,
    inSetupZone: e.inSetupZone, htfBias: e.htfBias, htfAligned: e.htfAligned,
    structure: e.structure, liquidity: e.liquidity, displacement: e.displacement,
    orderBlocks: (e.orderBlocks || []).slice(0, 2), fvgs: (e.fvgs || []).slice(0, 2),
    srConfluence: e.srConfluence, htfSRBlocked: e.htfSRBlocked, entryModel: e.entryModel,
    engineReason: e.reason, session: e.session, emaAligned: e.emaAligned,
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
  try {
    let chartB64 = null;
    try {
      const chartCandles = candles[engineResult.entryTf] || candles['1H'] || candles['30m'] || [];
      const chartBuf = renderChartImage({
        candles: chartCandles,
        zones: engineResult.orderBlocks || [],
        srZones: engineResult.srZonesHTF || engineResult.srZones || [],
        symbol: engineResult.symbol || '',
        tf: engineResult.entryTf || engineResult.tf || '1H',
        livePrice: opts.livePrice ?? engineResult.price ?? null,
      });
      chartB64 = chartBuf.toString('base64');
    } catch (e) { console.warn('Chart render failed, falling back to text candles:', e.message); }

    const prompt = `You are the DECIDER. The engine below is HINTS ONLY — do NOT trust its status/score/entry. You must independently analyse the CHART IMAGE + CANDLES and decide. IMAGE WINS over hints.
USER SETTINGS: minRR = ${minRR} (reject CONFIRMED if RR < ${minRR}) | minScore20 = ${minScore20} (CONFIRMED requires score >= ${minScore20} AND all hard invalidations pass) | Entry TF = ${engineResult.entryTf || engineResult.tf}, Setup TF = ${engineResult.setupTf}, SetupLabel = "${engineResult.setupLabel || ''}"
${prior ? `PRIOR_CONFIRMED (LOCKED — see SYSTEM_PROMPT §14): ${JSON.stringify({ symbol: prior.symbol, direction: prior.direction, entry: prior.entry, sl: prior.sl, tp1: prior.tp1, tp2: prior.tp2, rr: prior.rr, score20: prior.score20, entryModel: prior.entryModel, activeZone: prior.activeZone, invalidation: prior.invalidation, confirmedAt: prior.confirmedAt })} — Current price is ${opts.livePrice ?? engineResult.price}. Judge THIS trade first: STILL VALID / INVALIDATED / EXPIRED. Do NOT invent a new zone/entry unless you mark this one INVALIDATED/EXPIRED in missingConditions.` : `PRIOR_CONFIRMED: none — fresh analysis.`}
ENGINE HINTS (verify on chart, do not copy): ${JSON.stringify(slimHints(engineResult))}
CANDLES [time, open, high, low, close]:
30m: ${JSON.stringify(compressCandles(candles['30m'] || candles[engineResult.entryTf] || [], 120))}
1H: ${JSON.stringify(compressCandles(candles['1H'] || [], 120))}
4H: ${JSON.stringify(compressCandles(candles['4H'] || [], 120))}
1D: ${JSON.stringify(compressCandles(candles['1D'] || [], 80))}
1W: ${JSON.stringify(compressCandles(candles['1W'] || [], 60))}
Return STRICT JSON ONLY:
{
  "aiExplanation": "2-3 sentences, institutional tone, mention model + confluence + setupLabel + strongest AGAINST",
  "score20": number 0-20,
  "scoreBreakdown": {"htfContext":0-2,"srLocation":0-2,"structure":0-2,"liquidity":0-2,"obFvg":0-2,"displacement":0-2,"candleConfirmation":0-2,"ltfConfirmation":0-2,"targetSpace":0-2,"rrQuality":0-2},
  "validatedStatus": "WAITING | TESTING | CONFIRMED | INVALIDATED | NO_TRADE",
  "finalDecision": "STRONG BUY | BUY | WAIT FOR CONFIRMATION | NO TRADE | SELL | STRONG SELL",
  "direction": "Bullish | Bearish | Neutral",
  "entryModel": "SR Rejection | OB Mitigation | Breaker Retest | FVG Retracement | Liquidity Sweep Reversal | Breakout Retest | null",
  "entry": number|null, "sl": number|null, "tp1": number|null, "tp2": number|null, "rr": number|null,
  "invalidation": "exact price action that kills thesis",
  "reasoningFor": "strongest evidence FOR", "reasoningAgainst": "strongest evidence AGAINST", "missingConditions": ["..."],
  "geminiMTF": {"30m":{"direction":"Bullish | Bearish | Neutral","trend":"...","structure":"...","note":"1 sentence from chart"},"1H":{"direction":"...","trend":"...","structure":"...","note":"..."},"4H":{"direction":"...","trend":"...","structure":"...","note":"..."}},
  "geminiSMC": [{"title":"Market Structure","items":[{"label":"...","ok":true|false}]},{"title":"Liquidity","items":[{"label":"...","ok":true|false}]},{"title":"Institutional Zones","items":[{"label":"...","ok":true|false}]},{"title":"Support / Resistance","items":[{"label":"...","ok":true|false}]},{"title":"Confirmation","items":[{"label":"...","ok":true|false}]}],
  "geminiSR": [{"price":number,"type":"SUPPORT | RESISTANCE","touches":number,"strength":"Strong | Medium | Weak","tf":"1H | 4H | 1D | 1W","source":"what you saw on chart"}],
  "reactionZones": [{"id":"HTF-DEMAND-1","name":"HTF DEMAND ZONE","type":"DEMAND | SUPPLY | BULLISH OB | BEARISH OB | BULLISH BREAKER | BEARISH BREAKER | BULLISH FVG | BEARISH FVG | MAJOR SUPPORT | MAJOR RESISTANCE | BUY-SIDE LIQUIDITY | SELL-SIDE LIQUIDITY","direction":"Bullish | Bearish | Neutral","low":number,"high":number,"midpoint":number,"timeframe":"1H | 4H | 1D | 1W","quality":"HIGH | MEDIUM | LOW","status":"APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED","touches":number,"freshness":"Fresh | Tested 1x | Mitigated","distanceToPrice":number,"whyItMatters":"1 sentence"}],
  "activeZone": {"id":"...","name":"..."} | null,
  "signalType": "Reversal | Continuation | Retest | null",
  "alertType": "ZONE APPROACHING | ZONE TESTED | BULLISH REJECTION | BEARISH REJECTION | BULLISH BREAKOUT | BEARISH BREAKDOWN | BUY SIGNAL | SELL SIGNAL | ZONE INVALIDATED | NO ALERT",
  "alertReason": "1 sentence"
}
Rules:
- geminiMTF / geminiSMC / geminiSR MUST come from the CHART IMAGE, not engine hints. These allocate the 3 panels in the UI.
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND entry inside HTF zone AND closed-candle confirmation AND identifiable invalidation AND no HTF SR blocking TP1 AND price has NOT run far from zone.
- Return max 6 reactionZones, HIGH/MEDIUM only, sorted by quality + distance. Zone boundaries must come from actual swing highs/lows in the candles / chart — do NOT invent round numbers.
- activeZone = zone price is in / nearest to. If price is nowhere near any zone, activeZone = null and validatedStatus CANNOT be CONFIRMED (reversal/retest). For Continuation/Breakout, activeZone = broken zone.
- If NO zone is TESTING / REACTION DETECTED / CONFIRMED, validatedStatus must be WAITING / TESTING, never CONFIRMED.
- If ANY hard rule fails -> TESTING / WAITING / INVALIDATED, NEVER CONFIRMED. Do NOT inflate score.
- If entryModel is null or entry/sl/tp1 is null -> validatedStatus CANNOT be CONFIRMED.
- RR = |tp1-entry| / |entry-sl|. Do NOT copy engine RR. SL must be beyond structural invalidation + buffer. Reject if Risk < ATR*0.8.
- SL must be BEYOND the full zone + buffer, not inside it. TP1 must be BEFORE opposing zone, not on its edge. If you cannot satisfy both + minRR, return TESTING/WAITING, never CONFIRMED with SL/TP inside zones.
- If PRIOR_CONFIRMED exists: judge it first (STILL VALID / INVALIDATED / EXPIRED). Do NOT return a new CONFIRMED with a different entry without marking prior INVALIDATED/EXPIRED in missingConditions.
- NEVER mention 5m or 15m. NEVER ask for 5m/15m confirmation.
- If candles insufficient / unclear -> NO_TRADE / WAITING, never force a trade.
- CRITICAL JSON RULE: Return STRICT JSON ONLY. No markdown, no trailing commas, no text before/after the JSON. If your reply is cut off, shorten reactionZones to 2 zones rather than returning truncated JSON.
`;

    // INTEGRATED FIX: Normalize to lowercase + trim + dedupe CASE-INSENSITIVELY.
    // Was: Set dedupe was case-sensitive, so "Gemini-3.5-flash-lite" (capital G from Render) + "gemini-3.5-flash-lite" = 2 calls to same model = double quota burn.
    const norm = (s) => String(s || '').trim().toLowerCase();
    const envPreferred = opts.model || process.env.GEMINI_MODEL || '';
    const envList = (process.env.GEMINI_MODELS || '').split(',').map(norm).filter(Boolean);
    const rawOrder = [norm(envPreferred), ...envList, ...GEMINI_MODELS.map(norm)].filter(Boolean);
    const seen = new Set();
    const tryOrder = rawOrder.filter(m => { if (seen.has(m)) return false; seen.add(m); return !isDeadModel(m); });
    if (!tryOrder.length) tryOrder.push(...GEMINI_MODELS);
    console.log(`🤖 Gemini tryOrder (3.x only, dead filtered, deduped, lowercased): ${tryOrder.join(' -> ')}`);

    let rawText = null;
    let usedModel = null;
    let lastError = null;
    const allErrors = [];
    for (const model of tryOrder) {
      try {
        rawText = await callGemini(SYSTEM_PROMPT, prompt, chartB64, model);
        usedModel = model;
        console.log(`✅ Gemini success with ${model}`);
        break;
      } catch (e) {
        lastError = e;
        allErrors.push(`${model}: ${e.message.slice(0, 200)}`);
        console.log(`Gemini ${model} failed: ${e.message.slice(0, 150)} — trying next model...`);
        if (!isQuotaError(e.message)) break;
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }
    }
    if (!rawText) {
      throw lastError ? new Error(`All Gemini models failed [${tryOrder.join(', ')}] — ${allErrors.join(' | ')}`) : new Error('All Gemini models failed');
    }

    // INTEGRATED FIX v4: Safe parse + 1 repair retry. Do NOT let a JSON typo kill the whole scan.
    let parsed;
    try {
      parsed = safeParseGeminiJSON(rawText);
    } catch (parseErr) {
      console.log(`⚠️ Gemini ${usedModel} returned broken JSON (${parseErr.message.slice(0, 120)}), retrying once with repair prompt...`);
      const repairText = await callGemini(SYSTEM_PROMPT, prompt + `\n\nIMPORTANT: Your last reply was INVALID JSON and failed to parse (${parseErr.message.slice(0, 150)}). Return STRICT JSON ONLY, no markdown, no trailing commas, no text before/after. Keep reactionZones to max 2 zones to avoid truncation.`, chartB64, usedModel);
      rawText = repairText;
      try {
        parsed = safeParseGeminiJSON(rawText);
      } catch (e2) {
        throw new Error(`Gemini returned broken JSON [${usedModel}]: ${e2.message} — NOT quota, Gemini replied but JSON was malformed`);
      }
    }
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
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
    const validatedScore16 = Math.round(((parsed.score20 ?? 0) / 20) * 16);
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A+' : (parsed.score20 ?? 0) >= 12 ? 'A' : (parsed.score20 ?? 0) >= 8 ? 'B' : 'C';
    return {
      ...parsed,
      validatedScore: validatedScore16, score20: parsed.score20 ?? 0, grade,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      reactionZones: parsed.reactionZones || [], activeZone: parsed.activeZone || null,
      signalType: parsed.signalType || null, alertType: parsed.alertType || 'NO ALERT', alertReason: parsed.alertReason || '',
      geminiMTF: parsed.geminiMTF || null, geminiSMC: parsed.geminiSMC || null, geminiSR: parsed.geminiSR || null,
      source: 'gemini-decider-vision',
      _usedModel: usedModel,
    };
  } catch (e) {
    console.error('Gemini failed, NO fallback to engine CONFIRMED:', e.message);
    return {
      aiExplanation: 'Gemini unavailable — no AI decision, holding. Engine hints only, not a signal.',
      validatedScore: 0, score20: 0, grade: 'C', validatedStatus: 'TESTING', finalDecision: 'WAIT FOR CONFIRMATION',
      direction: engineResult.direction || 'Neutral', entryModel: null, entry: null, sl: null, tp1: null, tp2: null, rr: null,
      missingConditions: ['Gemini unavailable'], reactionZones: [], activeZone: null, signalType: null, alertType: 'NO ALERT', alertReason: '',
      geminiMTF: null, geminiSMC: null, geminiSR: null,
      source: 'gemini-failed-hold', geminiError: e.message
    };
  }
}
