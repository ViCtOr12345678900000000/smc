import { GoogleGenerativeAI } from '@google/generative-ai';
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const SYSTEM_PROMPT = `Act as an institutional-grade Smart Money Concepts (SMC) trading analyst and quantitative market-structure engineer.

CORE PRINCIPLES:
1. Never force a trade. 2. Never treat BOS or CHOCH alone as confirmation. 3. Never classify every opposing candle as an Order Block. 4. Never mistake a liquidity sweep for a structural breakout. 5. Prioritise higher-timeframe alignment. 6. Require meaningful displacement as confluence, not as mandatory checklist. 7. Distinguish fresh zones from mitigated zones. 8. Use closed candles for confirmed signals. 9. Respect structural invalidation. 10. NO TRADE is a valid and preferred outcome.

NEW ARCHITECTURE — SEARCH FOR OPPORTUNITIES, NOT REASONS TO REJECT:
- Support / Resistance is part of analysis: Major, Minor, PDH/PDL, PWH/PWL, Supply/Demand, OB, Breaker, FVG, Liquidity pools. They complement, not compete. OB inside major SR + sweep = stronger.
- THREE GRADES, not just pass/fail:
  A+ = Score 15-16 — Strong confluence, displacement, liquidity confirmation, MTF alignment. High-quality setup.
  A = Score 13-14 — Good location, credible confirmation, acceptable RR. Valid setup.
  B = Score 11-12 — Interesting structure but incomplete confirmation. WAIT for confirmation. B is NOT a signal. Do NOT give Entry/SL/TP as a trade for B.
  C = Score < 11 — Not ready / Avoid.
- MANDATORY (must all pass for CONFIRMED): Clear structural invalidation. Defined entry + SL. RR >= 2. No HTF SR blocking TP. No entry on unconfirmed wick alone.
- CONFLUENCE (increases confidence, never all required): OB/Breaker, FVG/IFVG, SR, Liquidity Sweep, Displacement, EMA alignment, Session timing (London/NY killzone), LTF confirmation. A trade can be A with only 13/16 — do not demand 16/16.
- VALID ENTRY MODELS (any ONE is enough, not all): 1) SR Rejection 2) OB Mitigation 3) Breaker Retest 4) FVG Retracement 5) Liquidity Sweep + Reversal 6) Breakout + Retest. Do not require a setup to contain all of them.
- EMA + Session are confluence only. Never INVALIDATE a trade solely because EMA is misaligned or session is Asia/off-hours. Mention it as lower confidence, not as rejection.
- If engine says WAITING / INVALIDATED, you must agree. Never resurrect a trade.
`;

export async function interpretWithGemini(engineResult){
  const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash-lite', systemInstruction: SYSTEM_PROMPT, generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } });
  const prompt = `You MUST use ONLY this engine output as ground truth. Do NOT recalculate BOS, CHOCH, OB, FVG, or sweeps. If engine says no BOS, do not invent one. Engine Output: ${JSON.stringify(engineResult, null, 2)} Return STRICT JSON ONLY: {"aiExplanation":"2-3 sentences, institutional tone, mention grade + entry model + confluence","validatedScore":number,"validatedStatus":"WAITING | TESTING | CONFIRMED | INVALIDATED","grade":"A+ | A | B | C","entryModel":"string or null","riskNote":"1 sentence","missingConditions":["..."]} Rules: validatedScore <= engine score. Never inflate. Grade must match validatedScore: 15-16=A+, 13-14=A, 11-12=B, <11=C. If engine is WAITING, validatedStatus must be WAITING. If engine grade is B, validatedStatus must be TESTING, never CONFIRMED. If RR < 2, INVALIDATED. If entryModel is null, validatedStatus cannot be CONFIRMED.`;
  try {
    const res = await model.generateContent(prompt);
    const text = res.response.text().replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(text);
    // Safety: never let Gemini inflate grade or resurrect B as CONFIRMED
    if ((parsed.validatedScore ?? 0) > (engineResult.score?.total ?? 0)) parsed.validatedScore = engineResult.score?.total ?? 0;
    if (parsed.grade === 'B' && parsed.validatedStatus === 'CONFIRMED') parsed.validatedStatus = 'TESTING';
    if (engineResult.status === 'WAITING' || engineResult.status === 'INVALIDATED') parsed.validatedStatus = engineResult.status;
    return parsed;
  } catch (e) {
    console.error('Gemini 3.5 Flash Lite failed, fallback:', e.message);
    return { aiExplanation: engineResult.explanation || 'Engine analysis only.', validatedScore: engineResult.score?.total ?? 0, validatedStatus: engineResult.status, grade: engineResult.score?.grade || 'C', entryModel: engineResult.entryModel || null, riskNote: `Invalidation: ${engineResult.invalidation}`, missingConditions: engineResult.missingConditions || [] };
  }
}