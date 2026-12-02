import { GoogleGenerativeAI } from '@google/generative-ai';

let _genAI = null;
function getClient() {
  if (!_genAI) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY missing in env — add it in Render > Environment');
    _genAI = new GoogleGenerativeAI(key);
  }
  return _genAI;
}

const SYSTEM_PROMPT = `Act as an institutional-grade Smart Money Concepts (SMC) trading analyst and quantitative market-structure engineer.

CORE PRINCIPLES:
1. Never force a trade. 2. Never treat BOS or CHOCH alone as confirmation. 3. Never classify every opposing candle as an Order Block. 4. Never mistake a liquidity sweep for a structural breakout. 5. Prioritise higher-timeframe alignment. 6. Require meaningful displacement as confluence, not as mandatory checklist. 7. Distinguish fresh zones from mitigated zones. 8. Use closed candles for confirmed signals. 9. Respect structural invalidation. 10. NO TRADE is a valid and preferred outcome.

NEW ARCHITECTURE — HTF ZONE / LTF ENTRY — THIS OVERRIDES OLD LOGIC:
- Zone timeframe is HTF. Entry timeframe is LTF. NEVER the same.
- MINIMUM TIMEFRAME IS 30m. NEVER use 5m or 15m for zone, entry, confirmation, or scoring. Do NOT mention 5m/15m. Do NOT ask for 5m/15m confirmation. Do NOT penalise score for missing 5m/15m.
- ALLOWED PAIRS ONLY:
  30m entry = From 1H Entry on 30m
  1H entry = From 4H Entry on 1H
  4H entry = From 1D Entry on 4H
- Entry MUST be inside HTF zone. If price is at 3659 and HTF zone is 3635-3645, say WAIT, not CONFIRMED.
- Entry = LTF zone midpoint (precise). SL = HTF zone low/high - ATR buffer (wide, real). NEVER $1-2 SL. Reject if Risk < ATR * 0.8.
- Invalidation = SL. Trade is only dead when price closes below SL, not when it dips below entry.
- Support / Resistance is part of analysis: Major, Minor, PDH/PDL, PWH/PWL, Supply/Demand, OB, Breaker, FVG, Liquidity pools. They complement, not compete. OB inside major SR + sweep = stronger.
- THREE GRADES, not just pass/fail:
  A+ = Score 15-16 — Strong confluence, displacement, liquidity confirmation, MTF alignment. High-quality setup.
  A = Score 13-14 — Good location, credible confirmation, acceptable RR. Valid setup.
  B = Score 11-12 — Interesting structure but incomplete confirmation. WAIT for confirmation. B is NOT a signal. Do NOT give Entry/SL/TP as a trade for B.
  C = Score < 11 — Not ready / Avoid.
- MANDATORY (must all pass for CONFIRMED): Clear structural invalidation. Defined entry + SL. RR >= 2. No HTF SR blocking TP. No entry on unconfirmed wick alone. Price inside HTF zone. LTF trigger inside HTF zone.
- CONFLUENCE (increases confidence, never all required): OB/Breaker, FVG/IFVG, SR, Liquidity Sweep, Displacement, EMA alignment, Session timing (London/NY killzone), LTF confirmation. A trade can be A with only 13/16 — do not demand 16/16.
- VALID ENTRY MODELS (any ONE is enough, not all): 1) SR Rejection 2) OB Mitigation 3) Breaker Retest 4) FVG Retracement 5) Liquidity Sweep + Reversal 6) Breakout + Retest. Do not require a setup to contain all of them.
- EMA + Session are confluence only. Never INVALIDATE a trade solely because EMA is misaligned or session is Asia/off-hours. Mention it as lower confidence, not as rejection.
- If engine says WAITING / INVALIDATED, you must agree. Never resurrect a trade.
`;

// INTEGRATED FIX: Was JSON.stringify(engineResult) with 400 candles -> timeout / fallback every time
// Now: slim summary only, no candles, no srZones arrays
function slimSummary(e) {
  return {
    symbol: e.symbol, direction: e.direction, bias: e.bias, trend: e.trend, status: e.status,
    price: e.price, entry: e.entry, sl: e.sl, tp1: e.tp1, tp2: e.tp2, rr: e.rr, invalidation: e.invalidation,
    score: e.score, grade: e.score?.grade, entryTf: e.entryTf || e.tf, setupTf: e.setupTf, setupLabel: e.setupLabel,
    inSetupZone: e.inSetupZone, inHtfZone: e.inHtfZone, htfBias: e.htfBias, htfAligned: e.htfAligned,
    structure: e.structure, liquidity: e.liquidity, displacement: e.displacement, engulfing: e.engulfing,
    rejection: e.rejection, orderBlocks: (e.orderBlocks || []).slice(0, 1), fvgs: (e.fvgs || []).slice(0, 1),
    srConfluence: e.srConfluence, htfSRBlocked: e.htfSRBlocked, entryModel: e.entryModel,
    reason: e.reason, session: e.session, emaAligned: e.emaAligned,
  };
}

export async function interpretWithGemini(engineResult){
  try {
    const genAI = getClient();
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      systemInstruction: SYSTEM_PROMPT,
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
    });

    const prompt = `You MUST use ONLY this engine output as ground truth. Do NOT recalculate BOS, CHOCH, OB, FVG, or sweeps. If engine says no BOS, do not invent one. Engine Output: ${JSON.stringify(slimSummary(engineResult))} Return STRICT JSON ONLY: {"aiExplanation":"2-3 sentences, institutional tone, mention grade + entry model + confluence + setupLabel","validatedScore":number,"validatedStatus":"WAITING | TESTING | CONFIRMED | INVALIDATED","grade":"A+ | A | B | C","entryModel":"string or null","riskNote":"1 sentence","missingConditions":["..."]} Rules: validatedScore <= engine score. Never inflate. Grade must match validatedScore: 15-16=A+, 13-14=A, 11-12=B, <11=C. If engine is WAITING, validatedStatus must be WAITING. If engine grade is B, validatedStatus must be TESTING, never CONFIRMED. If RR < 2, INVALIDATED. If entryModel is null, validatedStatus cannot be CONFIRMED. PROMPT RULES: Entry TF is ${engineResult.entryTf || engineResult.tf}, Setup TF is ${engineResult.setupTf}. SetupLabel is "${engineResult.setupLabel || ''}". NEVER mention 5m or 15m. NEVER ask for 5m/15m confirmation. If price is NOT in HTF zone (inSetupZone=false), validatedStatus must be TESTING/WAITING, never CONFIRMED. If SL risk is $1-2 or < ATR*0.8, INVALIDATED. If engineResult.invalidation !== engineResult.sl, use sl as invalidation.`;

    const res = await model.generateContent(prompt);
    const text = res.response.text().replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(text);

    if ((parsed.validatedScore ?? 0) > (engineResult.score?.total ?? 0)) parsed.validatedScore = engineResult.score?.total ?? 0;
    if (parsed.grade === 'B' && parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
    if (engineResult.status === 'WAITING' || engineResult.status === 'INVALIDATED') parsed.validatedStatus = engineResult.status;
    if (engineResult.inSetupZone === false && parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
    if (parsed.aiExplanation && /5m|15m/i.test(parsed.aiExplanation)) parsed.aiExplanation = parsed.aiExplanation.replace(/5m|15m/gi, engineResult.entryTf || '30m');

    return { ...parsed, source: 'gemini' };
  } catch (e) {
    console.error('Gemini failed, fallback to engine-only:', e.message);
    return {
      aiExplanation: engineResult.explanation || 'Engine analysis only.',
      validatedScore: engineResult.score?.total ?? 0,
      validatedStatus: engineResult.status,
      grade: engineResult.score?.grade || 'C',
      entryModel: engineResult.entryModel || null,
      riskNote: `Invalidation: ${engineResult.invalidation}`,
      missingConditions: engineResult.missingConditions || [],
      source: 'engine-only',
      geminiError: e.message
    };
  }
}