// backend/routes/analysis.js — PATCHED: side + entryZone + probability + broker gap + STILL VALID proof + 4 Engines + Lifecycle + prevWeek fix
import { Router } from 'express';
import { getCandles, normalizeSymbol } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import { runSMCEngine } from '../engine/index.js';
import { calcATR, findSRZones } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini } from '../services/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
import { getTradesToday, getTradesForZone } from '../services/history.js';
import { decimalsFor, fmt, sendTelegram, formatSignalAlert } from '../services/telegram.js';
import { calcProbability, buildEntryZone, stillValidCheck } from '../services/alerts.js';
// NEW ENGINES
import { runPriceActionEngine } from '../engine/priceAction.js';
import { runReactionZoneEngine } from '../engine/reactionZone.js';
import { runRegimeEngine } from '../engine/regime.js';
import { runBreakoutEngine } from '../engine/breakout.js';

const router = Router();
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'];
const ALLOWED_ENTRY_TFS = ['30m', '1H', '4H'];
const SETUP_MAP = { '30m': '1H', '1H': '4H', '4H': '1D' };
function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}
function stripFakeLevels(r) {
  if (r.status !== 'CONFIRMED' && r.status !== 'TESTING') {
    r.entry = null; r.sl = null; r.tp1 = null; r.tp2 = null; r.invalidation = null;
    r.srWarning = null; r.htfSRBlocked = false; r.htfSRBlockingZone = null; r.entryModel = null;
    if (r.srConfluence) r.srConfluence = { ...r.srConfluence, atSR: false };
  }
  return r;
}
function clampScore(score) {
  if (!score || typeof score.total !== 'number') return score;
  if (score.total <= 16) return score;
  return { ...score, total: 16, grade: 'A+', label: 'High-quality setup' };
}
function inZone(price, zone, atr) { const tol = Math.max(atr * 0.5, 0.0001); return price >= zone.low - tol && price <= zone.high + tol; }
const sentSignals = new Set();
function telegramKey(symbol, entry) { return `${symbol}-${entry}`; }
function shouldSendAlert(settings, result) {
  if (settings.alertsEnabled === false) return false;
  if (settings.alertTelegram === false) return false;
  if (result.status === 'CONFIRMED') return settings.alertOnConfirmed !== false;
  if (result.status === 'TESTING') return settings.alertOnTesting === true;
  if (result.status === 'INVALIDATED') return settings.alertOnInvalidated === true;
  return false;
}
function maybeSendTelegram(settings, result, symbol) {
  if (!shouldSendAlert(settings, result)) { console.log(`[Telegram] Skipped ${symbol} status=${result.status}`); return; }
  const grade = result.score?.grade || '';
  if (result.status === 'CONFIRMED' && grade !== 'A' && grade !== 'A+') { console.log(`[Telegram] Skipped ${symbol} CONFIRMED grade=${grade} — need A/A+`); return; }
  if (result.status === 'CONFIRMED' && result._isReconfirm) {
    const chk = stillValidCheck(result, result.price);
    if (!chk.valid) { console.log(`[Telegram] Skipped ${symbol} reconfirm — ${chk.reason}`); return; }
  }
  const key = telegramKey(symbol, `${result.status}-${result.alertType || ''}-${result.activeZone?.id || result.entry || result.reason || ''}`);
  if (sentSignals.has(key)) { console.log(`[Telegram] Skipped ${symbol} already sent ${key}`); return; }
  sentSignals.add(key); if (sentSignals.size > 100) sentSignals.delete([...sentSignals][0]);
  sendTelegram(formatSignalAlert(result, symbol)).catch(e => console.log('[Telegram] Failed:', e.message));
}
function broadcastGeminiAlert(result, symbol) {
  if (!result.alertType || result.alertType === 'NO ALERT') return;
  try {
    if (typeof globalThis.__broadcastAlert === 'function') {
      globalThis.__broadcastAlert({ type: 'alert', symbol, validatedStatus: result.status, alertType: result.alertType, alertReason: result.alertReason, activeZone: result.activeZone, entryZone: result.entryZone, probability: result.probability, signalType: result.signalType, score20: result.score20, time: Date.now() });
    }
  } catch {}
}
router.get('/:symbol', async (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol);
  let entryTf = req.query.tf || '1H';
  if (!ALLOWED_ENTRY_TFS.includes(entryTf)) entryTf = '30m';
  const setupTf = SETUP_MAP[entryTf] || '4H';
  const cacheKey = `${symbol}:${entryTf}:setup-${setupTf}:v2`;
  const cached = getCached(cacheKey); if (cached) return res.json({ ...cached, cached: true });
  try {
    const settings = getSettings();
    const dec = decimalsFor(symbol);
    const brokerPrice = req.query.brokerPrice ? Number(req.query.brokerPrice) : null;
    const [setupCandles, candles, h1Candles, h4Candles, dailyCandles, weeklyCandles] = await Promise.all([
      getCandles(symbol, setupTf), getCandles(symbol, entryTf), getCandles(symbol, '1h'), getCandles(symbol, '4h'), getCandles(symbol, '1D'), getCandles(symbol, '1W'),
    ]);
    const mtf = { '30m': entryTf === '30m' ? candles : await getCandles(symbol, '30m').catch(() => []), '1H': h1Candles, '4H': h4Candles, '1h': h1Candles, '4h': h4Candles };
    const prevDay = dailyCandles.length >= 2 ? dailyCandles[dailyCandles.length - 2] : null;
    // FIXED: was using dailyCandles.length to index weeklyCandles
    const prevWeek = weeklyCandles.length >= 2 ? weeklyCandles[weeklyCandles.length - 2] : null;
    const prev = { pdh: prevDay?.high ?? null, pdl: prevDay?.low ?? null, pwh: prevWeek?.high ?? null, pwl: prevWeek?.low ?? null, prevDayTime: prevDay?.time ?? null, prevWeekTime: prevWeek?.time ?? null, prevDay, prevWeek };
    const setupResult = runSMCEngine(setupCandles, symbol, 'Neutral', setupTf);
    const htfZone = setupResult.orderBlocks?.[0] || null;
    const htfDirection = setupResult.direction;
    const htfScore = setupResult.score;
    const htfResult = runSMCEngine(mtf['4H'], symbol, 'Neutral', '4H');
    const htfBias = htfResult.direction || 'Neutral';
    const engineResult = runSMCEngine(candles, symbol, htfDirection || htfBias, entryTf);
    engineResult.tf = entryTf; engineResult.entryTf = entryTf; engineResult.setupTf = setupTf;
    engineResult.setupLabel = `From ${setupTf} Entry on ${entryTf}`;
    engineResult.htfBias = htfBias; engineResult.setupDirection = htfDirection; engineResult.setupZone = htfZone;
    engineResult.setupScore = htfScore; engineResult.htfAligned = htfBias === 'Neutral' ? true : (htfDirection === htfBias);
    engineResult.candles = candles; engineResult.setupCandles = setupCandles;
    if (htfZone && htfDirection) {
      const atrForZone = calcATR(candles, 14);
      const inHtfZone = inZone(engineResult.price, htfZone, atrForZone);
      engineResult.inSetupZone = inHtfZone; engineResult.inHtfZone = inHtfZone;
      if (engineResult.direction !== htfDirection) { engineResult.reason = `${entryTf} ${engineResult.direction} conflicts with ${setupTf} ${htfDirection} — AI to judge`; engineResult.direction = htfDirection; }
      if (!inHtfZone) { engineResult.reason = `Waiting for price to reach ${setupTf} ${htfZone.type} ${fmt(symbol, htfZone.low)} - ${fmt(symbol, htfZone.high)}`; }
      else {
        const ltfZone = engineResult.orderBlocks?.[0] || null;
        if (ltfZone) {
          const atr = calcATR(candles, 14); const slBuffer = atr * 0.35; const entry = ltfZone.midpoint;
          const sl = htfDirection === 'Bullish' ? htfZone.low - slBuffer : htfZone.high + slBuffer;
          const risk = Math.abs(entry - sl); const targetRR = settings.minRR || 2.5;
          engineResult.entry = +entry.toFixed(dec); engineResult.sl = +sl.toFixed(dec); engineResult.invalidation = sl;
          engineResult.tp1 = +(htfDirection === 'Bullish' ? entry + risk * targetRR : entry - risk * targetRR).toFixed(dec);
          engineResult.tp2 = +(htfDirection === 'Bullish' ? entry + risk * (targetRR + 1) : entry - risk * (targetRR + 1)).toFixed(dec);
          engineResult.rr = targetRR; engineResult.zoneSource = `${setupTf} ${htfZone.type} + ${entryTf} ${ltfZone.type}`;
          engineResult.htfZone = htfZone; engineResult.ltfZone = ltfZone; engineResult.setupZoneUsed = true;
        }
      }
      engineResult.gates = { bos: !!(engineResult.structure?.type && engineResult.structure.type !== 'NONE'), atZone: inHtfZone, displacement: !!engineResult.displacement?.isDisplacement, sweepReversal: !!(engineResult.liquidity?.sweepReversal?.isReversal || engineResult.liquidity?.liquiditySwept), htfSRBlocked: !!engineResult.htfSRBlocked, entryModel: engineResult.entryModel || null };
    }
    if (engineResult.srZones) engineResult.srZones = engineResult.srZones.map(z => ({ ...z, tf: entryTf }));
    if (engineResult.score) engineResult.score = clampScore(engineResult.score);
    engineResult.selectedTF = entryTf;
    try { const ema = getEMAAlignment(candles); engineResult.ema = ema; engineResult.emaAligned = ema.emaAligned; } catch { engineResult.ema = { emaAligned: false }; engineResult.emaAligned = false; }
    const session = getSession(); engineResult.session = session; engineResult.sessionAligned = session.sessionAligned;
    try {
      const srDaily = findSRZones(dailyCandles, calcATR(dailyCandles, 14)).map(z => ({ ...z, tf: '1D' }));
      const srWeekly = findSRZones(weeklyCandles, calcATR(weeklyCandles, 14)).map(z => ({ ...z, tf: '1W' }));
      let pdhZones = []; const cur = candles[candles.length - 1]?.close ?? engineResult.price;
      if (prev.pdh) pdhZones.push({ price: prev.pdh, type: prev.pdh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDH', source: 'PDH' });
      if (prev.pdl) pdhZones.push({ price: prev.pdl, type: prev.pdl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDL', source: 'PDL' });
      if (prev.pwh) pdhZones.push({ price: prev.pwh, type: prev.pwh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWH', source: 'PWH' });
      if (prev.pwl) pdhZones.push({ price: prev.pwl, type: prev.pwl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWL', source: 'PWL' });
      engineResult.previousLevels = prev; engineResult.srDaily = srDaily; engineResult.srWeekly = srWeekly; engineResult.srPrevious = pdhZones; engineResult.srZonesHTF = [...srDaily, ...srWeekly, ...pdhZones];
      if (engineResult.entry && engineResult.tp1 && engineResult.direction) {
        let blocking = null;
        for (const z of engineResult.srZonesHTF) {
          if (engineResult.direction === 'Bullish' && z.type === 'RESISTANCE' && z.price > engineResult.entry && z.price < engineResult.tp1) { blocking = z; break; }
          if (engineResult.direction === 'Bearish' && z.type === 'SUPPORT' && z.price < engineResult.entry && z.price > engineResult.tp1) { blocking = z; break; }
        }
        engineResult.htfSRBlocked = !!blocking; engineResult.htfSRBlockingZone = blocking || null;
        if (blocking) engineResult.srWarning = `HTF ${blocking.tf} ${blocking.type} ${fmt(symbol, blocking.price)} (${blocking.touches}x) blocks TP1 - DO NOT TAKE`;
        else { const inFavor = engineResult.srZonesHTF.find(z => (engineResult.direction === 'Bullish' && z.type === 'SUPPORT' && Math.abs(engineResult.entry - z.price) <= calcATR(candles, 14) * 2) || (engineResult.direction === 'Bearish' && z.type === 'RESISTANCE' && Math.abs(engineResult.entry - z.price) <= calcATR(candles, 14) * 2)); engineResult.htfSRConfluence = !!inFavor; engineResult.htfSRConfluenceZone = inFavor || null; }
      }
    } catch (e) { console.warn('HTF SR failed:', e.message); engineResult.srDaily = []; engineResult.srWeekly = []; engineResult.srPrevious = []; engineResult.srZonesHTF = []; }

    // ===== NEW: 4 ENGINES — Advisor only, Gemini decides =====
    try {
      engineResult.priceAction = runPriceActionEngine({ candles1H: h1Candles, candles4H: h4Candles, srZonesHTF: engineResult.srZonesHTF, orderBlocks: engineResult.orderBlocks });
      engineResult.reactionZone = runReactionZoneEngine({ price: engineResult.price, zones: [...(engineResult.orderBlocks||[]), ...(engineResult.srZonesHTF||[])], atr: calcATR(candles, 14) });
      engineResult.regime = runRegimeEngine({ candles1H: h1Candles, candles4H: h4Candles, candles1D: dailyCandles });
      engineResult.breakout = runBreakoutEngine({ candles: h1Candles, srZonesHTF: engineResult.srZonesHTF });
    } catch(e){ console.warn('New engines failed:', e.message); engineResult.priceAction=null; engineResult.reactionZone=null; engineResult.regime=null; engineResult.breakout=null; }

    engineResult.status = 'CANDIDATE'; engineResult.engineStatus = 'CANDIDATE';
    let ai = null;
    if (!settings.geminiEnabled) {
      const out = { ...engineResult, status: 'TESTING', mtf: summarizeMTF(mtf), aiExplanation: 'Gemini OFF — AI decider disabled, holding. No signal.', source: 'gemini-off-hold', reactionZones: [], activeZone: null, signalType: null, alertType: 'NO ALERT', alertReason: '', geminiMTF: null, geminiSMC: null, geminiSR: null };
      stripFakeLevels(out); maybeSendTelegram(settings, out, symbol); setCached(cacheKey, entryTf, out); return res.json(out);
    }
    ai = await interpretWithGemini(engineResult, { settings, candles: { '30m': mtf['30m'], '1H': h1Candles, '4H': h4Candles, '1D': dailyCandles, '1W': weeklyCandles }, livePrice: engineResult.price });
    const finalStatus = ai.validatedStatus || 'TESTING';
    const side = toSide(ai.side || ai.direction || engineResult.direction);
    const finalResult = {
      ...engineResult, status: finalStatus,
      side, direction: side,
      entry: ai.entry ?? null, sl: ai.sl ?? null, tp1: ai.tp1 ?? null, tp2: ai.tp2 ?? null, rr: ai.rr ?? null,
      invalidation: ai.sl ?? ai.invalidation ?? null, score20: ai.score20 ?? null, scoreBreakdown: ai.scoreBreakdown || null,
      reasoningFor: ai.reasoningFor || null, reasoningAgainst: ai.reasoningAgainst || null, missingConditions: ai.missingConditions || [],
      reactionZones: ai.reactionZones || [], activeZone: ai.activeZone || null, signalType: ai.signalType || null, alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
      geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null,
      brokerPrice: brokerPrice || null,
    };
    finalResult.entryZone = buildEntryZone({ ...finalResult, entryZone: ai.entryZone || null });
    finalResult.probability = calcProbability({ ...finalResult, livePrice: finalResult.price, brokerPrice: finalResult.brokerPrice, htfAligned: finalResult.htfAligned, displacement: finalResult.displacement });
    finalResult.priceGap = brokerPrice ? Math.abs(brokerPrice - finalResult.price) : null;
    finalResult.distanceFromEntryPct = finalResult.entry ? (Math.abs(finalResult.price - finalResult.entry) / finalResult.price * 100) : null;
    finalResult.confirmedAt = finalResult.status === 'CONFIRMED' ? new Date().toISOString() : null;
    // Lifecycle: CONFIRMED leaves Main Scanner — frontend splits by this field
    finalResult.lifecycle = finalResult.status === 'CONFIRMED' ? 'PREVIOUSLY_CONFIRMED' : 'LIVE';
    if (ai.grade) finalResult.score = { ...engineResult.score, grade: ai.grade };
    if (ai.validatedScore !== undefined) finalResult.score = { ...finalResult.score, total: ai.validatedScore };
    if (ai.entryModel) finalResult.entryModel = ai.entryModel;
    if (ai.finalDecision) finalResult.finalDecision = ai.finalDecision;
    if (finalResult.status === 'CONFIRMED') {
      const tradesToday = getTradesToday(symbol);
      if (tradesToday.length >= (settings.maxTradesPerDay || 2)) { finalResult.status = 'TESTING'; finalResult.lifecycle='LIVE'; finalResult.reason = `Max ${settings.maxTradesPerDay || 2} trades today reached`; }
    }
    if (finalResult.status === 'CONFIRMED' && htfZone) {
      const zoneKey = `${htfZone.low.toFixed(dec)}-${htfZone.high.toFixed(dec)}`;
      const zoneTrades = getTradesForZone(symbol, zoneKey);
      if (zoneTrades.length >= 1) { finalResult.status = 'TESTING'; finalResult.lifecycle='LIVE'; finalResult.reason = `Zone ${zoneKey} already traded`; }
    }
    stripFakeLevels(finalResult);
    if (finalResult.status === 'CONFIRMED') addTrade({ ...finalResult, id: `${symbol}-${finalResult.entry}-${Date.now()}`, rulesSnapshot: settings.rulesFrozen ? settings.frozenRules : { minRR: settings.minRR, minScore: settings.minScore, requireSweep: settings.requireSweep, requireDisplacement: settings.requireDisplacement, requireHTFAlignment: settings.requireHTFAlignment, requireFreshZone: settings.requireFreshZone }, mode: settings.mode });
    maybeSendTelegram(settings, finalResult, symbol);
    broadcastGeminiAlert(finalResult, symbol);
    const out = { ...finalResult, ...ai, side, direction: side, source: ai.source || 'gemini-decider', geminiError: ai.geminiError || null };
    out.mtf = ai.geminiMTF || summarizeMTF(mtf);
    out.geminiMTF = ai.geminiMTF || null; out.geminiSMC = ai.geminiSMC || null; out.geminiSR = ai.geminiSR || null;
    out.status = finalResult.status; out.validatedStatus = finalResult.status;
    out.entry = finalResult.entry; out.sl = finalResult.sl; out.tp1 = finalResult.tp1; out.tp2 = finalResult.tp2; out.rr = finalResult.rr;
    out.reactionZones = finalResult.reactionZones; out.activeZone = finalResult.activeZone; out.entryZone = finalResult.entryZone; out.probability = finalResult.probability; out.priceGap = finalResult.priceGap; out.distanceFromEntryPct = finalResult.distanceFromEntryPct; out.brokerPrice = finalResult.brokerPrice;
    out.signalType = finalResult.signalType; out.alertType = finalResult.alertType; out.alertReason = finalResult.alertReason;
    out.score20 = finalResult.score20; out.scoreBreakdown = finalResult.scoreBreakdown;
    out.lifecycle = finalResult.lifecycle; out.priceAction = finalResult.priceAction; out.reactionZone = finalResult.reactionZone; out.regime = finalResult.regime; out.breakout = finalResult.breakout;
    if (out.status !== 'CONFIRMED' && out.status !== 'TESTING') { out.entry = null; out.sl = null; out.tp1 = null; out.tp2 = null; out.entryModel = null; }
    if (out.score) out.score = clampScore(out.score);
    out.tf = entryTf; out.entryTf = entryTf; out.setupTf = setupTf; out.setupLabel = engineResult.setupLabel; out.selectedTF = entryTf;
    if (engineResult.gates) out.gates = { ...engineResult.gates, htfSRBlocked: !!out.htfSRBlocked };
    if (out.srZones) out.srZones = out.srZones.map(z => ({ ...z, tf: entryTf }));
    setCached(cacheKey, entryTf, out); res.json(out);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
router.get('/', async (req, res) => {
  const settings = getSettings(); const symbols = (settings.symbols || SYMBOLS).map(normalizeSymbol);
  const results = await Promise.allSettled(symbols.map(async s => {
    try {
      const [candles, h1, h4, d1, w1] = await Promise.all([getCandles(s, '1H', 120), getCandles(s, '1H', 120), getCandles(s, '4H', 120), getCandles(s, '1D', 80), getCandles(s, '1W', 60)]);
      const engine = runSMCEngine(candles, s, 'Neutral', '1H');
      engine.tf = '1H'; engine.entryTf = '1H'; engine.setupTf = '4H'; engine.setupLabel = 'From 4H Entry on 1H';
      if (!settings.geminiEnabled) {
        return { symbol: s, price: engine.price, status: 'TESTING', validatedStatus: 'TESTING', score20: 0, scoreBreakdown: null, score: { total: 0, grade: 'C', label: 'Hold' }, grade: 'C', direction: engine.direction, side: toSide(engine.direction), bias4H: engine.trend, rr: null, setupType: engine.structure?.type, zoneType: engine.orderBlocks?.[0]?.type, entryModel: null, hasSweep: engine.liquidity?.liquiditySwept, trend: engine.trend, structure: engine.structure, liquidity: engine.liquidity, reactionZones: [], activeZone: null, signalType: null, alertType: 'NO ALERT', alertReason: 'Gemini OFF — holding', source: 'gemini-off-hold', geminiMTF: null, geminiSMC: null, geminiSR: null };
      }
      const ai = await interpretWithGemini(engine, { settings, candles: { '30m': [], '1H': h1, '4H': h4, '1D': d1, '1W': w1 }, livePrice: engine.price });
      const side = toSide(ai.side || ai.direction || engine.direction);
      const entryZone = buildEntryZone({ ...ai, entryZone: ai.entryZone || null, activeZone: ai.activeZone || null });
      return {
        symbol: s, price: engine.price, status: ai.validatedStatus, validatedStatus: ai.validatedStatus,
        lifecycle: ai.validatedStatus==='CONFIRMED' ? 'PREVIOUSLY_CONFIRMED' : 'LIVE',
        score20: ai.score20 ?? 0, scoreBreakdown: ai.scoreBreakdown || null,
        score: { total: ai.validatedScore ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
        grade: ai.grade || 'C', direction: side, side, bias4H: engine.trend,
        rr: ai.validatedStatus === 'CONFIRMED' ? ai.rr ?? null : null,
        setupType: engine.structure?.type, zoneType: engine.orderBlocks?.[0]?.type,
        entryModel: ai.entryModel || null, entry: ai.entry ?? null, sl: ai.sl ?? null, tp1: ai.tp1 ?? null, tp2: ai.tp2 ?? null, entryZone,
        probability: calcProbability({ ...ai, symbol: s, side, livePrice: engine.price, htfAligned: engine.htfAligned }),
        hasSweep: engine.liquidity?.liquiditySwept, trend: engine.trend, structure: engine.structure, liquidity: engine.liquidity,
        reactionZones: ai.reactionZones || [], activeZone: ai.activeZone || null,
        signalType: ai.signalType || null, alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
        finalDecision: ai.finalDecision || null, aiExplanation: ai.aiExplanation || '', source: ai.source || 'gemini-decider',
        geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null, mtf: ai.geminiMTF || null,
      };
    } catch (e) {
      return { symbol: s, price: null, status: 'TESTING', validatedStatus: 'TESTING', lifecycle:'LIVE', score20: 0, scoreBreakdown: null, score: { total: 0, grade: 'C' }, grade: 'C', direction: null, side: null, rr: null, source: 'gemini-failed-hold', geminiError: e.message };
    }
  }));
  const list = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  list.sort((a, b) => { const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 }; if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status]; if ((b.score20 ?? 0) !== (a.score20 ?? 0)) return (b.score20 ?? 0) - (a.score20 ?? 0); return (b.rr || 0) - (a.rr || 0); });
  res.json(list.slice(0, 20));
});
function summarizeMTF(mtf) { const out = {}; for (const [tf, candles] of Object.entries(mtf)) { if (!candles?.length) { out[tf] = { direction: 'Unknown' }; continue; } const r = runSMCEngine(candles, 'MTF', 'Neutral', tf); out[tf] = { direction: r.direction, trend: r.trend, structure: r.structure?.type, score: r.score?.total }; } return out; }
export default router;