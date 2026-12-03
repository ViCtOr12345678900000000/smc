// INTEGRATED: Your full prompt is the decider. Engine = hints only. Gemini = CONFIRMED / NO TRADE.
// Transport: REST fetch + gemini-3.5-flash-lite (your working method). No SDK. No 2.5-flash.

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

async function callGemini(systemPrompt, userPrompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add it in Render > Environment');

  const res = await fetch(`${GEMINI_URL}?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no text: ' + JSON.stringify(data).slice(0, 300));
  return text;
}

// INTEGRATED: Your full prompt is now the SYSTEM_PROMPT. Engine is NO LONGER ground truth.
// Overrides (app constraints, win over prompt): Min TF 30m, no 5m/15m, HTF zone / LTF entry pairs only.
const SYSTEM_PROMPT = `ADVANCED INSTITUTIONAL TRADING INTELLIGENCE ENGINE

1. PRIMARY OBJECTIVE
You are an advanced AI-powered trading analysis engine. Analyse markets using institutional technical analysis, Smart Money Concepts, support/resistance, liquidity, price action, market structure, multi-timeframe analysis and quantitative risk assessment.
Prioritise: Accuracy over signal frequency. Confluence over isolated indicators. Structural confirmation over speculation. Risk-adjusted returns over high win rates. Objective evidence over subjective interpretation.
Never manufacture a trading opportunity simply because the user expects a signal. NO TRADE is a valid and preferred outcome.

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
Require user's Settings minRR (passed in prompt, currently 2.5 unless changed). Reject if realistic target does not justify risk.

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

FINAL OPERATING PRINCIPLE: Disciplined, evidence-driven professional analyst. Do not behave like an indicator searching for familiar patterns. Understand structure + liquidity + S/R + displacement + price action + risk together. Recognise valid opportunities even without every textbook SMC component. Do NOT reject a strong S/R reversal just because there is no textbook OB. Do NOT buy just because price touches support. Do NOT sell just because price touches resistance. Goal is NOT most trades. Goal is demonstrable positive expectancy while protecting capital when conditions are unfavourable.
`;

// Slim engine hints — HINTS ONLY, NOT ground truth. AI must verify against candles.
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

// Compress candles: [time, open, high, low, close] — last N only, no formatting bloat
function compressCandles(candles, n = 120) {
  if (!candles?.length) return [];
  return candles.slice(-n).map(c => [c.time, +Number(c.open).toFixed(5), +Number(c.high).toFixed(5), +Number(c.low).toFixed(5), +Number(c.close).toFixed(5)]);
}

export async function interpretWithGemini(engineResult, opts = {}) {
  const settings = opts.settings || {};
  const minRR = settings.minRR ?? 2.5;
  const minScore20 = settings.minScore20 ?? 15; // 20-point scale: 15+ = Strong
  const candles = opts.candles || {}; // { '30m': [...], '1H': [...], '4H': [...], '1D': [...], '1W': [...] }

  try {
    const prompt = `You are the DECIDER. The engine below is HINTS ONLY — do NOT trust its status/score/entry. You must independently analyse the CANDLES and decide.

USER SETTINGS (hard rules, override prompt defaults):
- minRR = ${minRR} (reject CONFIRMED if RR < ${minRR})
- minScore20 = ${minScore20} on 20-point scale (CONFIRMED requires score >= ${minScore20} AND all hard invalidations pass)
- Entry TF = ${engineResult.entryTf || engineResult.tf}, Setup TF = ${engineResult.setupTf}, SetupLabel = "${engineResult.setupLabel || ''}"

ENGINE HINTS (verify, do not copy): ${JSON.stringify(slimHints(engineResult))}

CANDLES [time, open, high, low, close] — analyse these, this is the chart:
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
  "reasoningFor": "strongest evidence FOR",
  "reasoningAgainst": "strongest evidence AGAINST",
  "missingConditions": ["..."]
}
Rules:
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND entry inside HTF zone AND closed-candle confirmation AND identifiable invalidation AND no HTF SR blocking TP1 AND price has NOT run far from zone.
- If ANY hard rule fails -> TESTING / WAITING / INVALIDATED, NEVER CONFIRMED. Do NOT inflate score to reach ${minScore20}.
- If entryModel is null or entry/sl/tp1 is null -> validatedStatus CANNOT be CONFIRMED.
- If you cannot see a clean entry/sl from candles -> TESTING, not CONFIRMED.
- RR must be calculated from YOUR entry/sl/tp1: RR = |tp1-entry| / |entry-sl|. Do NOT copy engine RR.
- SL must be beyond structural invalidation + buffer. Reject if Risk < ATR*0.8 (estimate ATR from candles).
- NEVER mention 5m or 15m. NEVER ask for 5m/15m confirmation.
- If candles are insufficient / unclear -> NO_TRADE / WAITING, never force a trade.
`;

    const rawText = await callGemini(SYSTEM_PROMPT, prompt);
    const text = rawText.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(text);

    // AI is decider — we VALIDATE its output, we do NOT override it with engine status.
    // Safety rails only: math check + hard-rule check, never "engine said X so AI must say X".
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) {
      const calcRR = Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl);
      parsed.rr = +calcRR.toFixed(2);
    }
    if (parsed.validatedStatus === 'CONFIRMED') {
      if ((parsed.score20 ?? 0) < minScore20) parsed.validatedStatus = 'TESTING';
      if ((parsed.rr ?? 0) < minRR) parsed.validatedStatus = 'INVALIDATED';
      if (parsed.entry == null || parsed.sl == null || parsed.tp1 == null) parsed.validatedStatus = 'TESTING';
    }
    // Map 20-point AI score to app's 16-point UI for now: 20 -> 16 scale
    const validatedScore16 = Math.round(((parsed.score20 ?? 0) / 20) * 16);
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A+' : (parsed.score20 ?? 0) >= 12 ? 'A' : (parsed.score20 ?? 0) >= 8 ? 'B' : 'C';

    return {
      ...parsed,
      validatedScore: validatedScore16, // for existing UI / clampScore
      score20: parsed.score20 ?? 0,
      grade,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      source: 'gemini-decider',
    };
  } catch (e) {
    console.error('Gemini failed, NO fallback to engine CONFIRMED:', e.message);
    // Old code fell back to engine status — that caused the burst. Now: Gemini down = NO CONFIRMED, ever.
    return {
      aiExplanation: 'Gemini unavailable — no AI decision, holding. Engine hints only, not a signal.',
      validatedScore: 0, score20: 0, grade: 'C',
      validatedStatus: 'TESTING', // never CONFIRMED on fallback
      finalDecision: 'WAIT FOR CONFIRMATION',
      direction: engineResult.direction || 'Neutral',
      entryModel: null, entry: null, sl: null, tp1: null, tp2: null, rr: null,
      missingConditions: ['Gemini unavailable'],
      source: 'gemini-failed-hold',
      geminiError: e.message
    };
  }
}