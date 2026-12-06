// backend/services/gemini.js
// HYBRID v4.4: Engine proposes, Gemini disposes. Gemini = TRADER.
// Structural Gate — score can NOT override structure.
// v4.4: PA wired in — FVG + OB + real BOS/CHoCH + displacement + sweep now score + gate.
// Prompt OP: scoring rubric is explicit, no invented zones, PA + SMC must agree.

import { renderChartImage } from './chartImage.js';

const GEMINI_MODELS = ['gemini-3.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash','gemini-2.5-flash-lite','gemini-2.5-flash','gemini-2.0-flash','gemini-1.5-flash','gemini-1.5-flash-8b'];
export function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}
const DEAD_MODELS = [];
function isDeadModel(m) { return DEAD_MODELS.some(d => String(m || '').toLowerCase().includes(d)); }
function markDeadModel(m) {
  const n = String(m || '').trim().toLowerCase();
  if (n && !DEAD_MODELS.includes(n)) DEAD_MODELS.push(n);
}
function isQuotaError(msg) {
  const m = String(msg || '').toLowerCase();
  if (m.includes('broken json') || m.includes('expected double-quoted')) return false;
  return m.includes('429') || m.includes('503') || m.includes('500') || m.includes('overloaded') || m.includes('high demand') || m.includes('unavailable') || m.includes('quota') || m.includes('exceeded') || m.includes('rate limit') || m.includes('resource exhausted') || m.includes('404') || m.includes('not found') || m.includes('no longer available') || m.includes('thinking level') || m.includes('thinkingconfig') || m.includes('timeout') || m.includes('timed out') || m.includes('abort');
}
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
// ===== v4.3: ORDER TYPE — computed from numbers, never trusted from Gemini =====
export function getOrderType(side, entry, live) {
  if (!Number.isFinite(Number(entry)) || !Number.isFinite(Number(live))) return 'MARKET';
  const diffPct = (Number(entry) - Number(live)) / Number(live);
  if (Math.abs(diffPct) < 0.0005) return 'MARKET';
  const s = toSide(side);
  if (s === 'BUY' && Number(entry) > Number(live)) return 'BUY STOP';
  if (s === 'BUY' && Number(entry) < Number(live)) return 'BUY LIMIT';
  if (s === 'SELL' && Number(entry) < Number(live)) return 'SELL STOP';
  if (s === 'SELL' && Number(entry) > Number(live)) return 'SELL LIMIT';
  return 'MARKET';
}
export function maxEntryDistFor(orderType, symbol) {
  const isCrypto = ['BTCUSD', 'ETHUSD'].includes(String(symbol || '').toUpperCase());
  if (orderType === 'BUY STOP' || orderType === 'SELL STOP') return isCrypto ? 0.03 : 0.015;
  if (orderType === 'BUY LIMIT' || orderType === 'SELL LIMIT') return isCrypto ? 0.015 : 0.008;
  return isCrypto ? 0.01 : 0.005;
}
export function hardMaxEntryDistFor(symbol) {
  const isCrypto = ['BTCUSD', 'ETHUSD'].includes(String(symbol || '').toUpperCase());
  return isCrypto ? 0.05 : 0.02;
}
function htfDirectionFromStructured(parsed, engineResult) {
  const raw = parsed?.geminiMTF?.['4H']?.direction || parsed?.geminiMTF?.['4H']?.trend || parsed?.htfBias || engineResult?.htfBias || engineResult?.htfDirection || '';
  const s = String(raw).toLowerCase();
  if (s.includes('bear')) return 'BEARISH';
  if (s.includes('bull')) return 'BULLISH';
  return 'NEUTRAL';
}

export function countZoneTouches(candles, low, high, direction) {
  if (!candles?.length || !low || !high) return 0;
  let touches = 0;
  let wasInside = false;
  const isBullish = String(direction || '').toLowerCase().includes('bull') || String(direction || '').toLowerCase().includes('demand');
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const inside = c.low <= high && c.high >= low;
    if (inside && !wasInside) { touches++; wasInside = true; continue; }
    if (wasInside && !inside) {
      const held = isBullish ? c.close > high : c.close < low;
      if (held) touches++;
      wasInside = false;
    }
  }
  return touches;
}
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
    return { ...z, touches, reactions: touches, strength, quality: touches >= 3 ? 'HIGH' : touches === 2 ? 'MEDIUM' : 'LOW', freshness: touches >= 5 ? 'Tested 5x+ FORTRESS' : touches >= 3 ? 'Tested 3x+' : touches === 2 ? 'Tested 2x' : touches === 1 ? 'Tested 1x' : 'Fresh' };
  }).filter(z => z.touches > 0).sort((a, b) => b.touches - a.touches);
}
function resolveActiveZone(parsed, enrichedZones) {
  if (!parsed?.activeZone) return enrichedZones[0] || null;
  const id = parsed.activeZone.id, name = parsed.activeZone.name;
  const found = enrichedZones.find(z => (id && z.id === id) || (name && z.name === name));
  if (found) return found;
  if (enrichedZones[0]) return { ...enrichedZones[0], id: id || enrichedZones[0].id, name: name || enrichedZones[0].name };
  return { ...parsed.activeZone };
}

// ===== STRUCTURAL GATE v4.4 =====
// Score is a checklist. Structure is truth. Structure caps score.
// Now also gates on PA: real BOS/CHoCH, displacement, sweep+reversal.
export function enforceStructuralGate(parsed, opts = {}) {
  const { livePrice, symbol, htfBias, candles1H, priceAction } = opts;
  const failures = [];
  let score = Number(parsed.score20 ?? 0);
  const side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
  const entry = Number(parsed.entry);
  const sl = Number(parsed.sl);
  const tp1 = Number(parsed.tp1);
  const live = Number(livePrice);
  const pa = priceAction || parsed.priceAction || null;

  // 1) HTF CONFLICT — structured only
  const htfDir = htfDirectionFromStructured(parsed, { htfBias });
  if ((side === 'BUY' && htfDir === 'BEARISH') || (side === 'SELL' && htfDir === 'BULLISH')) {
    failures.push(`HTF CONFLICT: ${side} fights 4H ${htfDir} trend`);
    score -= 6;
  }

  // 1b) PA STRUCTURE CONFLICT — NEW: engine's real swing BOS/CHoCH vs Gemini side
  // PA direction is from swing breaks, not "top half of last 20". If PA says Bearish and Gemini says BUY, that's a conflict.
  if (pa?.structure?.direction) {
    const paDir = String(pa.structure.direction).toLowerCase();
    if (side === 'BUY' && paDir.includes('bear')) {
      failures.push(`PA STRUCTURE CONFLICT: PA structure is ${pa.structure.type} ${pa.structure.direction} (${pa.structure.trend}) — fights BUY`);
      score -= 4;
    }
    if (side === 'SELL' && paDir.includes('bull')) {
      failures.push(`PA STRUCTURE CONFLICT: PA structure is ${pa.structure.type} ${pa.structure.direction} (${pa.structure.trend}) — fights SELL`);
      score -= 4;
    }
  }

  // 2) WEAK ZONE
  const az = parsed.activeZone || (parsed.reactionZones || [])[0];
  const azTouches = Number(az?.touches ?? az?.reactions ?? 0);
  const azStrength = String(az?.strength || '').toUpperCase();
  if (az && (azStrength === 'WEAK' || azTouches <= 1)) {
    failures.push(`WEAK ZONE: activeZone ${azTouches}x / ${azStrength || 'WEAK'} — 1 touch is not structure`);
    score -= 4;
  }

  // 3) SL NOT BEYOND STRUCTURE
  if (az && Number.isFinite(entry) && Number.isFinite(sl) && Number.isFinite(Number(az.low)) && Number.isFinite(Number(az.high))) {
    const buf = Math.abs(Number(az.high) - Number(az.low)) * 0.1;
    if (side === 'BUY' && sl > (Number(az.low) - buf)) {
      failures.push(`SL NOT STRUCTURAL: BUY SL ${sl} is not below zone low ${az.low} + buffer — SL is inside noise, will be swept`);
      score -= 6;
    }
    if (side === 'SELL' && sl < (Number(az.high) + buf)) {
      failures.push(`SL NOT STRUCTURAL: SELL SL ${sl} is not above zone high ${az.high} + buffer — SL is inside noise, will be swept`);
      score -= 6;
    }
  }

  // 4) SL TOO CLOSE TO LIVE PRICE
  if (Number.isFinite(live) && Number.isFinite(sl) && Number.isFinite(entry)) {
    const slDistPct = Math.abs(live - sl) / live;
    const entryDistPct = Math.abs(live - entry) / live;
    if (slDistPct < 0.003) {
      failures.push(`SL ALREADY AT PRICE: live ${live} is ${(slDistPct*100).toFixed(2)}% from SL ${sl} — trade already invalidated`);
      score -= 6;
    }
    // 5) ENTRY FAR — SPLIT BY ORDER TYPE
    const orderType = parsed.orderType || getOrderType(side, entry, live);
    const softMax = maxEntryDistFor(orderType, symbol);
    const hardMax = hardMaxEntryDistFor(symbol);
    if (entryDistPct > hardMax) {
      failures.push(`ENTRY HALLUCINATED: ${orderType} entry ${entry} is ${(entryDistPct*100).toFixed(2)}% from live ${live} — stale / fake level`);
      score -= 6;
    } else if (entryDistPct > softMax) {
      failures.push(`ENTRY FAR: ${orderType} entry ${entry} is ${(entryDistPct*100).toFixed(2)}% from live ${live} — max for ${orderType} is ${(softMax*100).toFixed(1)}% — wait, do not chase`);
      score -= 4;
    }
    parsed.orderType = orderType;
  }

  // 5b) DISPLACEMENT WITHOUT VOLUME / NO DISPLACEMENT — NEW
  // If Gemini claims CONFIRMED on a reversal/continuation but PA shows no real impulse, it's chop.
  // Only gate CONFIRMED, not TESTING/WAITING — we don't want to kill early ideas.
  if (pa && parsed.validatedStatus === 'CONFIRMED') {
    if (pa.displacement && pa.displacement.isDisplacement === false) {
      failures.push(`NO DISPLACEMENT: PA shows no real impulse (${pa.displacement.reason}) — CONFIRMED needs displacement or sweep+reversal`);
      score -= 3;
    } else if (pa.displacement && pa.displacement.isDisplacement && !pa.displacement.confirmed) {
      failures.push(`FAKE DISPLACEMENT: impulse without volume confirmation (${pa.displacement.reason})`);
      score -= 3;
    }
    // Sweep claimed but no reversal candle — wait
    if (pa.sweepReversal && pa.liquidity?.isSweep && !pa.sweepReversal.isReversal) {
      failures.push(`SWEEP WITHOUT REVERSAL: liquidity swept but no engulfing/rejection yet — wait for reversal candle`);
      score -= 3;
    }
  }

  // 6) TP INTO OPPOSING HTF ZONE
  const againstText = String(parsed.reasoningAgainst || parsed.aiExplanation || '').toLowerCase();
  if (/tp.*(block|resist|supply|htf sr|opposing)|htf.*block.*tp/i.test(againstText)) {
    failures.push('TP BLOCKED: TP1 is into opposing HTF zone / SR');
    score -= 4;
  }

  score = Math.max(0, Math.min(20, Math.round(score)));

  let prob = 35;
  if (score >= 19) prob = 74;
  else if (score >= 18) prob = 70;
  else if (score >= 17) prob = 66;
  else if (score >= 16) prob = 62;
  else if (score >= 15) prob = 58;
  else if (score >= 12) prob = 50;
  else if (score >= 8) prob = 42;
  else prob = 35;
  if (failures.length) prob = Math.min(prob, 45);

  let status = parsed.validatedStatus;
  if (status === 'CONFIRMED' && failures.length > 0) status = 'TESTING';
  if (status === 'CONFIRMED' && prob < 50) status = 'TESTING';

  return { score20: score, validatedStatus: status, structuralFailures: failures, probability: prob, originalScore20: Number(parsed.score20 ?? 0), orderType: parsed.orderType };
}

async function callGemini(systemPrompt, userPrompt, chartB64 = null, model = GEMINI_MODELS[0], apiKey = null, purpose = 'signals') {
  const key = apiKey || keyFor(purpose);
  if (!key) throw new Error('GEMINI_API_KEY missing in env — add GEMINI_API_KEY_SIGNALS / GEMINI_API_KEY_SCANNER in Render > Environment');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const parts = [];
  if (chartB64) parts.push({ inlineData: { mimeType: 'image/png', data: chartB64 } });
  parts.push({ text: userPrompt });
  const res = await fetch(`${url}?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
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
... [KEEP YOUR FULL SYSTEM_PROMPT §§1-15 HERE, DO NOT CHANGE] ...
`;

// v4.4: slimHints now exposes PA as FIRST-CLASS fields, not a buried blob.
// Gemini can no longer claim "I didn't see the FVG/OB".
function slimHints(e) {
  const eng = e.engineContext || e;
  const pa = e.priceAction || {};
  return {
    symbol: e.symbol,
    engineDirection: eng.direction,
    engineTrend: eng.trend,
    engineScore16: eng.score?.total,
    engineGrade: eng.score?.grade,
    engineEntry: eng.entry, engineSL: eng.sl, engineTP1: eng.tp1, engineTP2: eng.tp2, engineRR: eng.rr,
    engineStructure: eng.structure,
    engineLiquidity: eng.liquidity,
    engineDisplacement: eng.displacement,
    engineEntryModel: eng.entryModel,
    engineOrderBlocks: (eng.orderBlocks || []).slice(0, 4).map(ob => ({ type: ob.type, direction: ob.direction, low: ob.low, high: ob.high, midpoint: ob.midpoint ?? ((ob.low + ob.high) / 2), tf: ob.tf || ob.timeframe, status: ob.status || ob.freshness, touches: ob.touches })),
    engineReactionZone: e.reactionZone || null,
    engineRegime: e.regime || null,
    engineBreakout: e.breakout || null,
    engineFVGs: (eng.fvgs || []).slice(0, 2),
    entryTf: e.entryTf || e.tf, setupTf: e.setupTf, setupLabel: e.setupLabel,
    htfBias: e.htfBias, htfDirection: e.htfDirection,
    // --- PRICE ACTION (from priceAction.js — REAL swing BOS/CHoCH, not invented) ---
    paStructure: pa.structure || e.paStructure || null,
    paDisplacement: pa.displacement || e.paDisplacement || null,
    paEngulfing: pa.engulfing || null,
    paRejection: pa.rejection || null,
    paSweep: pa.liquidity || e.paSweepReversal || null,
    paSweepReversal: pa.sweepReversal || null,
    paVolume: pa.volume || null,
    paSession: pa.session || null,
    paATR: pa.atr ?? null,
    paFVG: pa.fvg || e.fvg || null,
    paOrderBlock: pa.orderBlock || e.orderBlockPA || null,
    paGates: pa.gates || null,
    paSlimHints: pa.slimHints || null,
    priceAction: pa,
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
    if (purpose !== 'scanner') {
      try {
        const chartCandles = candles[engineResult.entryTf] || candles['1H'] || candles['30m'] || [];
        const chartBuf = renderChartImage({
          candles: chartCandles,
          zones: engineResult.orderBlocks || engineResult.engineContext?.orderBlocks || [],
          srZones: engineResult.staticSR ? [...(engineResult.staticSR.weekly || []), ...(engineResult.staticSR.daily || []), ...(engineResult.staticSR.h1 || [])] : (engineResult.srZonesHTF || engineResult.srZones || []),
          symbol: engineResult.symbol || '', tf: engineResult.entryTf || engineResult.tf || '1H',
          livePrice: opts.livePrice ?? engineResult.price ?? null,
        });
        chartB64 = chartBuf.toString('base64');
      } catch (e) { console.warn('Chart render failed, falling back to text candles:', e.message); }
    }

    const prompt = `You are the TRADER. Engine is your terminal — it calculated price, zones, structure, liquidity, score from REAL candles.
ENGINE PROPOSES, YOU DISPOSE. You verify on CHART IMAGE + YOUR SYSTEM PROMPT RULES. If engine is right, CONFIRM it. If engine missed mitigation / fake sweep / HTF block, INVALIDATE it.
You NEVER invent a zone/score from nothing — you pick from engine proposal, or add only what you clearly see on chart. Only YOU can send CONFIRMED. Engine can NEVER send CONFIRMED.
USER SETTINGS: minRR = ${minRR} | minScore20 = ${minScore20} | Entry TF = ${engineResult.entryTf || engineResult.tf}, Setup TF = ${engineResult.setupTf}, SetupLabel = "${engineResult.setupLabel || ''}" | LIVE PRICE = ${opts.livePrice ?? engineResult.price} — ALL entry/SL/TP/zones MUST be within 2% of this (5% for BTC/ETH).
${prior ? `PRIOR_CONFIRMED (LOCKED): ${JSON.stringify({ symbol: prior.symbol, side: prior.side || prior.direction, direction: prior.direction, entry: prior.entry, sl: prior.sl, tp1: prior.tp1, tp2: prior.tp2, rr: prior.rr, score20: prior.score20, entryModel: prior.entryModel, activeZone: prior.activeZone, invalidation: prior.invalidation, confirmedAt: prior.confirmedAt })} — Current price is ${opts.livePrice ?? engineResult.price}. Judge THIS trade first: STILL VALID / INVALIDATED / EXPIRED.` : `PRIOR_CONFIRMED: none — fresh analysis.`}
ENGINE PROPOSAL (verify on chart, do not blindly copy): ${JSON.stringify(slimHints(engineResult))}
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
  "reactionZones": [{"id":"HTF-DEMAND-1","name":"HTF DEMAND ZONE","type":"DEMAND | SUPPLY | BULLISH OB | BEARISH OB | BULLISH BREAKER | BEARISH BREAKER | BULLISH FVG | BEARISH FVG | MAJOR SUPPORT | MAJOR RESISTANCE","direction":"Bullish | Bearish | Neutral","low":number,"high":number,"midpoint":number,"timeframe":"1H | 4H | 1D | 1W","quality":"HIGH | MEDIUM | LOW","strength":"VERY STRONG | STRONG | MEDIUM | WEAK","touches":number,"reactions":number,"status":"APPROACHING | TESTING | REACTION DETECTED | CONFIRMED | BROKEN | INVALIDATED | EXPIRED","freshness":"Fresh | Tested 1x | Tested 2x | Tested 3x+ | Tested 5x+ FORTRESS | Mitigated","distanceToPrice":number,"whyItMatters":"1 sentence"}],
  "activeZone": {"id":"...","name":"..."} | null,
  "signalType": "Reversal | Continuation | Retest | null",
  "alertType": "ZONE APPROACHING | ZONE TESTED | BULLISH REJECTION | BEARISH REJECTION | BULLISH BREAKOUT | BEARISH BREAKDOWN | BUY SIGNAL | SELL SIGNAL | ZONE INVALIDATED | NO ALERT",
  "alertReason": "1 sentence"
}
Rules:
- ZONES vs SR: reactionZones = BOXES (low-high, predictive, from vision). geminiSR = LINES (single price, historical, from staticSR only). Never copy one into the other.
- ZONE STRENGTH: Every reactionZone MUST have touches + strength. touches = count of past reactions in that box. NO CAP. 5+ = VERY STRONG, 3-4 = STRONG, 2 = MEDIUM, 1 = WEAK. Never return touches=0. Sort by touches DESC.
- STATIC S/R: geminiSR MUST be ONLY levels from ENGINE PROPOSAL > staticSR. If null, geminiSR=[].
- ORDER BLOCK: If ENGINE PROPOSAL > engineOrderBlocks has OB, MUST include it as reactionZone BULLISH OB / BEARISH OB with exact low/high.
- side MUST match direction: Bullish -> BUY, Bearish -> SELL, Neutral -> null.
- CONFIRMED ONLY if: score20 >= ${minScore20} AND RR >= ${minRR} AND entry inside HTF zone AND closed-candle confirmation AND invalidation AND no HTF SR blocking TP1 AND SMC + PA BOTH support it.
- *** PRICE ACTION — OP RUBRIC, USE ENGINE pa* FIELDS, DO NOT RE-INVENT THEM: ***
- paStructure: If paStructure.type = BOS/CHoCH and direction matches your side, structure = 2. If paStructure = RANGE / UNKNOWN, structure = max 1. If paStructure direction fights your side, structure = 0 and you MUST put it in reasoningAgainst.
- paFVG / paOrderBlock: obFvg scoring is EXPLICIT: 2 = FVG + OB BOTH present, unmitigated, in direction of trade, entry inside/near them. 1 = ONE of FVG/OB present and unmitigated. 0 = none, OR mitigated, OR opposite direction. A mitigated OB/FVG = 0, never 1. Do NOT score 2 for "OB exists somewhere".
- paDisplacement: displacement scoring: 2 = isDisplacement=true AND confirmed=true (volume confirmed). 1 = isDisplacement=true but volume weak (forex tick volume = soft, not a kill). 0 = no displacement AND no sweep+reversal. If displacement=0 and sweepReversal=false, you CANNOT CONFIRM — it's chop.
- paSweepReversal: If paSweep.isSweep=true AND sweepReversal.isReversal=true (sweep + engulfing/rejection), liquidity = 2, candleConfirmation = 2. If sweep without reversal, liquidity = 1, candleConfirmation = 0, status = TESTING — wait for reversal candle. If no sweep, liquidity comes from zone touches only.
- paEngulfing / paRejection: candleConfirmation: 2 = engulfing (bigger body than prev) OR rejection (wick >55% of range) IN direction of trade, at the zone. 1 = weak wick / small engulfing. 0 = no confirmation candle. Do NOT count a doji as rejection.
- paSession: Asia / Off-hours = max 1 for ltfConfirmation. London / London+NY / NY = up to 2. Do NOT CONFIRM an Asia chop trade on PA alone.
- *** STRUCTURAL SOUNDNESS — HARD RULES. VIOLATION = NEVER CONFIRMED, MUST BE TESTING: ***
- 1) SL MUST BE BEYOND STRUCTURE: For BUY, SL must be BELOW activeZone.low + buffer (10% of zone height). For SELL, SL must be ABOVE activeZone.high + buffer. If SL is inside the zone or inside noise, score = max 10, status = TESTING.
- 2) HTF ALIGNMENT: If 4H trend is Bearish, you CANNOT CONFIRM a BUY. If 4H trend is Bullish, you CANNOT CONFIRM a SELL. If HTF conflicts, score = max 10, status = TESTING. Put the conflict in reasoningAgainst.
- 3) WEAK ZONE: If activeZone touches <=1 OR strength = WEAK, score = max 10, status = TESTING. 1 touch is not structure.
- 4) SL ALREADY AT PRICE: If live price is within 0.3% of SL, trade is already invalidated. Status = TESTING / INVALIDATED, never CONFIRMED.
- 5) ENTRY FAR — SPLIT BY ORDER TYPE: Compute orderType from numbers: BUY+entry>live=BUY STOP, BUY+entry<live=BUY LIMIT, SELL+entry<live=SELL STOP, SELL+entry>live=SELL LIMIT. LIMIT max: 1.5% crypto / 0.8% forex. STOP max: 3% crypto / 1.5% forex. HARD KILL: 5% crypto / 2% forex = INVALIDATED for any type. Do not chase a LIMIT that is too far.
- 6) SCORE MUST MATCH PROBABILITY: If you list strong evidence AGAINST (HTF bearish, weak zone, TP blocked), you MUST score <=12. You CANNOT print 16/20 + "HTF bearish" in the same reply. Score and reasoningAgainst must agree.
- 7) SCORE BREAKDOWN MUST SUM TO score20: score20 = sum of all 10 breakdown fields. If breakdown sums to 13, score20 = 13, not 16. Check your math before returning.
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
          if (isDeadError(e.message)) { markDeadModel(model); break; }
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
      const repairIdx = Math.min(tryOrder.indexOf(usedModel) + 1, tryOrder.length - 1);
      const repairModel = tryOrder[repairIdx] || usedModel;
      const repairText = await callGemini(SYSTEM_PROMPT, prompt + `\n\nIMPORTANT: Your last reply was INVALID JSON (${parseErr.message.slice(0, 150)}). Return STRICT JSON ONLY, no markdown, no trailing commas. Keep reactionZones to max 2 zones.`, chartB64, repairModel, geminiKey, purpose);
      rawText = repairText;
      usedModel = repairModel;
      try { parsed = safeParseGeminiJSON(rawText); } catch (e2) { throw new Error(`Gemini returned broken JSON [${usedModel}]: ${e2.message}`); }
    }
    parsed.side = toSide(parsed.side || parsed.direction || parsed.finalDecision);
    if (parsed.side === 'BUY') parsed.direction = 'Bullish'; else if (parsed.side === 'SELL') parsed.direction = 'Bearish'; else if (!parsed.direction) parsed.direction = 'Neutral';
    const rrOk = parsed.entry != null && parsed.sl != null && parsed.tp1 != null && Math.abs(parsed.entry - parsed.sl) > 0;
    if (rrOk) parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
    const live = opts.livePrice ?? engineResult.price;
    if (live && parsed.entry != null) parsed.orderType = getOrderType(parsed.side, parsed.entry, live);
    if (live && parsed.entry != null) {
      const distPct = Math.abs(Number(parsed.entry) - Number(live)) / Number(live);
      const maxPct = hardMaxEntryDistFor(engineResult.symbol);
      if (distPct > maxPct) { parsed.validatedStatus = 'INVALIDATED'; parsed.missingConditions = [...(parsed.missingConditions || []), `Hallucinated entry ${parsed.entry} rejected — ${(distPct * 100).toFixed(2)}% away from live ${live}`]; parsed.entry = null; parsed.sl = null; parsed.tp1 = null; parsed.tp2 = null; parsed.rr = 0; parsed.score20 = 0; }
    }
    if (prior && parsed.validatedStatus === 'CONFIRMED' && prior.entry && parsed.entry && Math.abs(parsed.entry - prior.entry) / Math.abs(prior.entry) < 0.002 && !parsed.missingConditions?.some(m => /INVALIDATED|EXPIRED/i.test(m))) {
      parsed.entry = prior.entry; parsed.sl = prior.sl; parsed.tp1 = prior.tp1; parsed.tp2 = prior.tp2 || parsed.tp2;
      parsed.rr = +((Math.abs(parsed.tp1 - parsed.entry) / Math.abs(parsed.entry - parsed.sl)).toFixed(2));
      parsed.activeZone = prior.activeZone || parsed.activeZone;
      if (live && parsed.entry != null) parsed.orderType = getOrderType(parsed.side, parsed.entry, live);
    }
    if (parsed.validatedStatus === 'CONFIRMED') {
      if ((parsed.score20 ?? 0) < minScore20) parsed.validatedStatus = 'TESTING';
      if ((parsed.rr ?? 0) < minRR) parsed.validatedStatus = 'INVALIDATED';
      if (parsed.entry == null || parsed.sl == null || parsed.tp1 == null) parsed.validatedStatus = 'TESTING';
    }
    if (parsed.validatedStatus === 'INVALIDATED' && (parsed.score20 ?? 0) >= 12) parsed.score20 = 0;

    // ===== ENRICH FIRST, THEN GATE =====
    const validatedScore16 = Math.round(((parsed.score20 ?? 0) / 20) * 16);
    // FIXED: was A+ for both 18+ and 15+ — 15+ is A
    const grade = (parsed.score20 ?? 0) >= 18 ? 'A+' : (parsed.score20 ?? 0) >= 15 ? 'A' : (parsed.score20 ?? 0) >= 12 ? 'B' : (parsed.score20 ?? 0) >= 8 ? 'C' : 'D';
    const strengthCandles = candles['1H'] || candles['30m'] || candles[engineResult.entryTf] || [];
    const enrichedZones = enrichZonesWithStrength(parsed.reactionZones || [], strengthCandles);
    const enrichedSR = (parsed.geminiSR || []).map(s => {
      const t = countZoneTouches(strengthCandles, s.low || s.price, s.high || s.price, s.type);
      return { ...s, touches: t > 0 ? t : (s.touches || 1), strength: strengthFromTouches(t > 0 ? t : (s.touches || 1)) };
    });
    const enrichedActiveZone = resolveActiveZone(parsed, enrichedZones);
    const parsedForGate = { ...parsed, reactionZones: enrichedZones, activeZone: enrichedActiveZone, priceAction: engineResult.priceAction || null };
    const gate = enforceStructuralGate(parsedForGate, {
      livePrice: live,
      symbol: engineResult.symbol,
      htfBias: engineResult.htfBias || engineResult.htfDirection,
      candles1H: candles['1H'] || [],
      priceAction: engineResult.priceAction || null,
    });
    // NEW: breakdown must sum to score20 — if Gemini inflated, clamp to sum
    if (parsed.scoreBreakdown) {
      const sum = Object.values(parsed.scoreBreakdown).reduce((a, b) => a + (Number(b) || 0), 0);
      if (sum !== Number(parsed.score20)) {
        console.log(`[Gemini] Breakdown sum ${sum} != score20 ${parsed.score20} for ${engineResult.symbol} — clamping to sum`);
        parsed.score20 = Math.max(0, Math.min(20, sum));
      }
    }
    if (gate.structuralFailures.length > 0) {
      console.log(`[StructuralGate] ${engineResult.symbol} ${parsed.score20} -> ${gate.score20} | ${parsed.validatedStatus} -> ${gate.validatedStatus} | ${gate.structuralFailures.join(' | ')}`);
      parsed.score20 = gate.score20;
      parsed.validatedStatus = gate.validatedStatus;
      parsed.probability = gate.probability;
      parsed.structuralFailures = gate.structuralFailures;
      parsed.missingConditions = [...(parsed.missingConditions || []), ...gate.structuralFailures];
      if (gate.validatedStatus !== 'CONFIRMED') parsed.alertType = 'NO ALERT';
    } else {
      parsed.probability = gate.probability;
    }
    if (gate.orderType) parsed.orderType = gate.orderType;

    return {
      ...parsed, side: parsed.side || null, validatedScore: validatedScore16, score20: parsed.score20 ?? 0, grade,
      entry: parsed.entry, sl: parsed.sl, tp1: parsed.tp1, tp2: parsed.tp2, rr: parsed.rr,
      orderType: parsed.orderType || (live && parsed.entry != null ? getOrderType(parsed.side, parsed.entry, live) : 'MARKET'),
      reactionZones: enrichedZones, activeZone: enrichedActiveZone,
      signalType: parsed.signalType || null, alertType: parsed.alertType || 'NO ALERT', alertReason: parsed.alertReason || '',
      geminiMTF: parsed.geminiMTF || null, geminiSMC: parsed.geminiSMC || null, geminiSR: enrichedSR,
      source: 'gemini-trader-hybrid-v4', _usedModel: usedModel,
    };
  } catch (e) {
    console.error('Gemini failed, NO fallback to engine CONFIRMED:', e.message);
    const eng = engineResult?.engineContext || engineResult || {};
    const engScore16 = eng.score?.total ?? 0;
    const engScore20 = engScore16 ? Math.round((engScore16 / 16) * 20) : 0;
    return {
      aiExplanation: 'Gemini unavailable — holding. Engine proposal below, waiting for Gemini to confirm. Not a signal.',
      validatedScore: engScore16, score20: engScore20, grade: 'C',
      validatedStatus: 'TESTING', finalDecision: 'WAIT FOR CONFIRMATION',
      side: null, direction: eng.direction || engineResult.direction || 'Neutral',
      entryModel: eng.entryModel || null, entry: null, sl: null, tp1: null, tp2: null, rr: null,
      orderType: 'MARKET',
      missingConditions: ['Gemini unavailable — waiting for Gemini trader'],
      reactionZones: eng.orderBlocks || engineResult.orderBlocks || [],
      activeZone: (eng.orderBlocks || [])[0] || null,
      signalType: null, alertType: 'NO ALERT', alertReason: '',
      geminiMTF: null, geminiSMC: null, geminiSR: null,
      source: 'engine-hybrid + gemini-pending', geminiError: e.message,
      engineProposal: { score20: engScore20, score16: engScore16, direction: eng.direction, orderBlocks: eng.orderBlocks || [], entry: eng.entry, sl: eng.sl, tp1: eng.tp1, tp2: eng.tp2, rr: eng.rr, entryModel: eng.entryModel },
    };
  }
}
