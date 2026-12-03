import { Router } from 'express';
import { getCandles } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import { runSMCEngine } from '../engine/index.js';
import { calcATR, findSRZones } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini } from '../services/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
import { getTradesToday, getTradesForZone } from '../services/history.js';
import { decimalsFor, fmt, sendTelegram, formatSignalAlert } from '../services/telegram.js';

const router = Router();
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'];
const ALLOWED_ENTRY_TFS = ['30m', '1H', '4H'];
const SETUP_MAP = { '30m': '1H', '1H': '4H', '4H': '1D' };

function stripFakeLevels(r) {
  if (r.status !== 'CONFIRMED' && r.status !== 'TESTING') {
    r.entry = null; r.sl = null; r.tp1 = null; r.tp2 = null; r.invalidation = null;
    r.srWarning = null; r.htfSRBlocked = false; r.htfSRBlockingZone = null;
    r.entryModel = null;
    if (r.srConfluence) r.srConfluence = { ...r.srConfluence, atSR: false };
  }
  return r;
}
function clampScore(score) {
  if (!score || typeof score.total !== 'number') return score;
  if (score.total <= 16) return score;
  return { ...score, total: 16, grade: 'A+', label: 'High-quality setup' };
}
function inZone(price, zone, atr) {
  const tol = Math.max(atr * 0.5, 0.0001);
  return price >= zone.low - tol && price <= zone.high + tol;
}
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
  if (!shouldSendAlert(settings, result)) {
    console.log(`[Telegram] Skipped ${symbol} status=${result.status} alerts=${settings.alertsEnabled} telegram=${settings.alertTelegram} confirmed=${settings.alertOnConfirmed} testing=${settings.alertOnTesting} invalidated=${settings.alertOnInvalidated}`);
    return;
  }
  const grade = result.score?.grade || '';
  if (result.status === 'CONFIRMED' && grade !== 'A' && grade !== 'A+') { console.log(`[Telegram] Skipped ${symbol} CONFIRMED grade=${grade} — need A/A+`); return; }
  const key = telegramKey(symbol, `${result.status}-${result.entry || result.reason || ''}`);
  if (sentSignals.has(key)) { console.log(`[Telegram] Skipped ${symbol} already sent ${key}`); return; }
  sentSignals.add(key); if (sentSignals.size > 100) sentSignals.delete([...sentSignals][0]);
  sendTelegram(formatSignalAlert(result, symbol)).catch(e => console.log('[Telegram] Failed:', e.message));
}

router.get('/:symbol', async (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  let entryTf = req.query.tf || '1H';
  if (!ALLOWED_ENTRY_TFS.includes(entryTf)) entryTf = '30m';
  const setupTf = SETUP_MAP[entryTf] || '4H';
  const cacheKey = `${symbol}:${entryTf}:setup-${setupTf}:v2`;
  const cached = getCached(cacheKey); if (cached) return res.json({ ...cached, cached: true });
  try {
    const settings = getSettings();
    const dec = decimalsFor(symbol);
    const [setupCandles, candles, h1Candles, h4Candles, dailyCandles, weeklyCandles] = await Promise.all([
      getCandles(symbol, setupTf),
      getCandles(symbol, entryTf),
      getCandles(symbol, '1h'),
      getCandles(symbol, '4h'),
      getCandles(symbol, '1D'),
      getCandles(symbol, '1W'),
    ]);
    const mtf = { '30m': entryTf === '30m' ? candles : await getCandles(symbol, '30m').catch(() => []), '1H': h1Candles, '4H': h4Candles, '1h': h1Candles, '4h': h4Candles };
    const prevDay = dailyCandles.length >= 2 ? dailyCandles[dailyCandles.length - 2] : null;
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
      if (engineResult.direction !== htfDirection) {
        if (engineResult.status === 'CONFIRMED') engineResult.status = 'TESTING';
        engineResult.reason = `${entryTf} ${engineResult.direction} conflicts with ${setupTf} ${htfDirection} — waiting for alignment`;
        engineResult.direction = htfDirection;
      }
      if (!inHtfZone) {
        if (engineResult.status === 'CONFIRMED') engineResult.status = 'TESTING';
        engineResult.reason = `Waiting for price to reach ${setupTf} ${htfZone.type} ${fmt(symbol, htfZone.low)} - ${fmt(symbol, htfZone.high)}`;
      } else if (engineResult.status === 'CONFIRMED' || engineResult.status === 'TESTING') {
        const ltfZone = engineResult.orderBlocks?.[0] || null;
        if (ltfZone) {
          const atr = calcATR(candles, 14);
          const slBuffer = atr * 0.35;
          const entry = ltfZone.midpoint;
          const sl = htfDirection === 'Bullish' ? htfZone.low - slBuffer : htfZone.high + slBuffer;
          const risk = Math.abs(entry - sl);
          const minRisk = atr * 0.8;
          if (risk < minRisk) {
            engineResult.status = 'TESTING';
            engineResult.reason = `Risk ${fmt(symbol, risk)} too small — HTF zone too tight, waiting`;
          } else {
            engineResult.entry = +entry.toFixed(dec); engineResult.sl = +sl.toFixed(dec); engineResult.invalidation = sl;
            // INTEGRATED RR FIX: Was tp1 = risk*2, tp2 = risk*3, rr = 2 — hardcoded, ignored Settings minRR 2.5, then got INVALIDATED for rr < 2.5.
            // Now: TP1 = risk * settings.minRR, TP2 = risk * (minRR + 1), rr = minRR.
            const targetRR = settings.minRR || 2.5;
            engineResult.tp1 = +(htfDirection === 'Bullish' ? entry + risk * targetRR : entry - risk * targetRR).toFixed(dec);
            engineResult.tp2 = +(htfDirection === 'Bullish' ? entry + risk * (targetRR + 1) : entry - risk * (targetRR + 1)).toFixed(dec);
            engineResult.rr = targetRR;
            engineResult.zoneSource = `${setupTf} ${htfZone.type} + ${entryTf} ${ltfZone.type}`;
            engineResult.htfZone = htfZone; engineResult.ltfZone = ltfZone; engineResult.setupZoneUsed = true;
          }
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
      let pdhZones = [];
      const cur = candles[candles.length - 1]?.close ?? engineResult.price;
      if (prev.pdh) pdhZones.push({ price: prev.pdh, type: prev.pdh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDH', source: 'PDH' });
      if (prev.pdl) pdhZones.push({ price: prev.pdl, type: prev.pdl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDL', source: 'PDL' });
      if (prev.pwh) pdhZones.push({ price: prev.pwh, type: prev.pwh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWH', source: 'PWH' });
      if (prev.pwl) pdhZones.push({ price: prev.pwl, type: prev.pwl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWL', source: 'PWL' });
      engineResult.previousLevels = prev;
      engineResult.srDaily = srDaily; engineResult.srWeekly = srWeekly; engineResult.srPrevious = pdhZones;
      engineResult.srZonesHTF = [...srDaily, ...srWeekly, ...pdhZones];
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
    const sessionName = typeof session === 'string' ? session : (session?.session || session?.name || '');
    const tradesToday = getTradesToday(symbol);
    if (tradesToday.length >= (settings.maxTradesPerDay || 2)) { engineResult.status = 'TESTING'; engineResult.reason = `GOD MODE: Max ${settings.maxTradesPerDay || 2} trades today reached — AI stopped, human would revenge-trade`; }
    if (engineResult.status === 'CONFIRMED' && htfZone) {
      const zoneKey = `${htfZone.low.toFixed(dec)}-${htfZone.high.toFixed(dec)}`;
      const zoneTrades = getTradesForZone(symbol, zoneKey);
      if (zoneTrades.length >= 1) { engineResult.status = 'TESTING'; engineResult.reason = `GOD MODE: Zone ${zoneKey} already traded — waiting for new zone`; }
    }
    if (settings.blockAsiaUnlessAPlus && sessionName === 'Asia') {
      const isAPlus = (engineResult.score?.total ?? 0) >= 15; const hasSweep = !!engineResult.liquidity?.liquiditySwept;
      if (!isAPlus || !hasSweep) { if (engineResult.status === 'CONFIRMED') engineResult.status = 'TESTING'; engineResult.reason = `GOD MODE: Asia session — only A+ + Sweep allowed`; }
    }
    if (engineResult.status === 'CONFIRMED') {
      if (settings.requireSweep && !engineResult.liquidity?.liquiditySwept) { engineResult.status = 'TESTING'; engineResult.reason = `GOD MODE: No liquidity sweep — A+ requires sweep`; }
      if (settings.requireDisplacement && !engineResult.displacement?.isDisplacement) { engineResult.status = 'TESTING'; engineResult.reason = `GOD MODE: No displacement — waiting for impulse`; }
    }
    if (engineResult.status === 'CONFIRMED' && engineResult.htfSRBlockingZone) {
      const srPrice = engineResult.htfSRBlockingZone.price; const distToSR = Math.abs(srPrice - engineResult.entry); const risk = Math.abs(engineResult.entry - engineResult.sl);
      // INTEGRATED RR FIX: Was hardcoded 2.5 here too. Now uses settings.minRR, so adaptive TP stays consistent with TP1.
      const minRR = settings.minRR || 2.5;
      if (risk > 0 && distToSR / risk < minRR && distToSR / risk >= 1.5) {
        engineResult.tp1 = +(engineResult.direction === 'Bullish' ? engineResult.entry + distToSR * 0.85 : engineResult.entry - distToSR * 0.85).toFixed(dec);
        engineResult.rr = +((Math.abs(engineResult.tp1 - engineResult.entry) / risk).toFixed(2)); engineResult.adaptiveTP = true;
        engineResult.reason = `GOD MODE: Adaptive TP — HTF SR at ${fmt(symbol, srPrice)}, taking ${engineResult.rr}R instead of forcing ${minRR}R`;
      }
    }
    if (engineResult.status === 'CONFIRMED') {
      if (settings.requireHTFAlignment && htfBias !== 'Neutral' && engineResult.direction && htfBias !== engineResult.direction) engineResult.status = 'TESTING';
      if (settings.requireFreshZone && engineResult.orderBlocks?.[0]?.mitigated) engineResult.status = 'TESTING';
      if ((engineResult.score?.total ?? 0) < settings.minScore) engineResult.status = 'TESTING';
      if ((engineResult.rr ?? 0) < settings.minRR) engineResult.status = 'INVALIDATED';
      if (engineResult.htfSRBlocked) { engineResult.status = 'INVALIDATED'; engineResult.reason = engineResult.srWarning; }
      if (engineResult.status === 'TESTING' && engineResult.score?.grade === 'A+') engineResult.score = { ...engineResult.score, grade: 'A' };
    }
    let ai = null;
    if (!settings.geminiEnabled) {
      const out = { ...engineResult, mtf: summarizeMTF(mtf), aiExplanation: engineResult.explanation, source: 'engine-only (Gemini off)' };
      if (out.status === 'CONFIRMED') addTrade({ ...out, id: `${symbol}-${out.entry}-${Date.now()}`, rulesSnapshot: settings.rulesFrozen ? settings.frozenRules : { minRR: settings.minRR, minScore: settings.minScore, requireSweep: settings.requireSweep, requireDisplacement: settings.requireDisplacement, requireHTFAlignment: settings.requireHTFAlignment, requireFreshZone: settings.requireFreshZone }, mode: settings.mode });
      maybeSendTelegram(settings, out, symbol);
      setCached(cacheKey, entryTf, out); return res.json(out);
    }
    ai = await interpretWithGemini(engineResult);
    const finalStatus = ai.validatedStatus || engineResult.status;
    const finalResult = { ...engineResult, status: finalStatus };
    if (ai.grade) finalResult.score = { ...engineResult.score, grade: ai.grade };
    if (ai.validatedScore !== undefined) finalResult.score = { ...finalResult.score, total: ai.validatedScore };
    if (ai.entryModel) finalResult.entryModel = ai.entryModel;
    stripFakeLevels(finalResult);
    if (finalResult.status === 'CONFIRMED') {
      addTrade({ ...finalResult, id: `${symbol}-${finalResult.entry}-${Date.now()}`, rulesSnapshot: settings.rulesFrozen ? settings.frozenRules : { minRR: settings.minRR, minScore: settings.minScore, requireSweep: settings.requireSweep, requireDisplacement: settings.requireDisplacement, requireHTFAlignment: settings.requireHTFAlignment, requireFreshZone: settings.requireFreshZone }, mode: settings.mode });
    }
    maybeSendTelegram(settings, finalResult, symbol);
    const out = { ...finalResult, ...ai, mtf: summarizeMTF(mtf), source: ai.source || 'engine-only', geminiError: ai.geminiError || null };
    out.status = finalStatus; out.validatedStatus = finalStatus;
    if (out.status !== 'CONFIRMED' && out.status !== 'TESTING') { out.entry = null; out.sl = null; out.tp1 = null; out.tp2 = null; out.entryModel = null; }
    if (out.score) out.score = clampScore(out.score);
    out.tf = entryTf; out.entryTf = entryTf; out.setupTf = setupTf; out.setupLabel = engineResult.setupLabel; out.selectedTF = entryTf;
    if (engineResult.gates) out.gates = { ...engineResult.gates, htfSRBlocked: !!out.htfSRBlocked };
    if (out.srZones) out.srZones = out.srZones.map(z => ({ ...z, tf: entryTf }));
    setCached(cacheKey, entryTf, out); res.json(out);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

router.get('/', async (req, res) => {
  const settings = getSettings();
  const symbols = settings.symbols || SYMBOLS;
  const results = await Promise.allSettled(symbols.map(async s => {
    const candles = await getCandles(s, '1H', 100);
    const engine = runSMCEngine(candles, s, 'Neutral', '1H');
    // INTEGRATED RR FIX: Was rr: engine.rr (engine placeholder 2) for every row, any status — dashboard averaged it to 2.00R with 0 trades.
    // Now: rr only for CONFIRMED, else null. Dashboard skips nulls.
    return { symbol: s, price: engine.price, status: engine.status, score: clampScore(engine.score || { total: 0, grade: 'C', label: 'Avoid' }), grade: engine.score?.grade || 'C', direction: engine.direction, bias4H: engine.trend, rr: engine.status === 'CONFIRMED' ? (engine.rr ?? null) : null, setupType: engine.structure?.type, zoneType: engine.orderBlocks?.[0]?.type, entryModel: engine.entryModel || null, hasSweep: engine.liquidity?.liquiditySwept, sweepReversal: engine.liquidity?.sweepReversal || null, breakoutRetest: engine.breakoutRetest || null, trend: engine.trend, structure: engine.structure, liquidity: engine.liquidity };
  }));
  const list = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  list.sort((a, b) => { const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3 }; if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status]; if ((b.score?.total ?? 0) !== (a.score?.total ?? 0)) return (b.score?.total ?? 0) - (a.score?.total ?? 0); return (b.rr || 0) - (a.rr || 0); });
  res.json(list.slice(0, 20));
});
function summarizeMTF(mtf) { const out = {}; for (const [tf, candles] of Object.entries(mtf)) { if (!candles?.length) { out[tf] = { direction: 'Unknown' }; continue; } const r = runSMCEngine(candles, 'MTF', 'Neutral', tf); out[tf] = { direction: r.direction, trend: r.trend, structure: r.structure?.type, score: r.score?.total }; } return out; }
export default router;