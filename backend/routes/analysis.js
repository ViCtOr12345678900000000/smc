import { Router } from 'express';
import { getCandles, getMTFCandles, getHTFSRCandles, getPreviousLevels } from '../services/marketData.js';
import { getCached, setCached } from '../services/cache.js';
import { runSMCEngine } from '../engine/index.js';
import { calcATR, findSRZones } from '../engine/zones.js';
import { getEMAAlignment, getSession } from '../engine/structure.js';
import { interpretWithGemini } from '../ai/gemini.js';
import { addTrade } from '../services/history.js';
import { getSettings } from '../services/settings.js';
const router = Router();
const SYMBOLS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'];
function stripFakeLevels(r) {
  if (r.status !== 'CONFIRMED' && r.status !== 'TESTING') {
    r.entry = null; r.sl = null; r.tp1 = null; r.tp2 = null; r.invalidation = null;
    r.srWarning = null; r.htfSRBlocked = false; r.htfSRBlockingZone = null;
    r.entryModel = null;
    if (r.srConfluence) r.srConfluence = { ...r.srConfluence, atSR: false };
  }
  return r;
}
// FIX: Score can never be >16 (8 categories x 2). Clamps the 18/16 bug.
function clampScore(score) {
  if (!score || typeof score.total !== 'number') return score;
  if (score.total <= 16) return score;
  const total = 16;
  const grade = total >= 15 ? 'A+' : total >= 13 ? 'A' : total >= 11 ? 'B' : 'C';
  return { ...score, total, grade, label: total >= 15 ? 'High-quality setup' : 'Valid setup' };
}
router.get('/:symbol', async (req, res) => {
  const symbol = req.params.symbol.toUpperCase(); const tf = req.query.tf || '15m'; const cacheKey = `${symbol}:${tf}`;
  const cached = getCached(cacheKey); if (cached) return res.json({ ...cached, cached: true });
  try {
    const settings = getSettings();
    const candles = await getCandles(symbol, tf);
    const mtf = await getMTFCandles(symbol);
    // FIX: Pass TF through — was runSMCEngine(mtf['4H'], symbol) with no TF, defaulted to 15m
    const htfResult = runSMCEngine(mtf['4H'], symbol, 'Neutral', '4H');
    const htfBias = htfResult.direction || 'Neutral';
    // FIX: Pass TF through — was runSMCEngine(candles, symbol, htfBias) with no TF
    const engineResult = runSMCEngine(candles, symbol, htfBias, tf);
    engineResult.tf = tf; engineResult.htfBias = htfBias;
    engineResult.htfAligned = htfBias === 'Neutral' ? true : (engineResult.direction === htfBias);
    engineResult.candles = candles;
    // FIX: Re-tag srZones with selected TF as safety net + clamp score
    if (engineResult.srZones) engineResult.srZones = engineResult.srZones.map(z => ({ ...z, tf }));
    if (engineResult.score) engineResult.score = clampScore(engineResult.score);
    engineResult.selectedTF = tf;

    try {
      const ema = getEMAAlignment(candles);
      engineResult.ema = ema;
      engineResult.emaAligned = ema.emaAligned;
    } catch { engineResult.ema = { emaAligned: false }; engineResult.emaAligned = false; }
    const session = getSession();
    engineResult.session = session;
    engineResult.sessionAligned = session.sessionAligned;

    try {
      const htfCandles = await getHTFSRCandles(symbol);
      const srDaily = findSRZones(htfCandles['1D'], calcATR(htfCandles['1D'], 14)).map(z => ({ ...z, tf: '1D' }));
      const srWeekly = findSRZones(htfCandles['1W'], calcATR(htfCandles['1W'], 14)).map(z => ({ ...z, tf: '1W' }));

      let pdhZones = [];
      try {
        const prev = await getPreviousLevels(symbol);
        const cur = candles[candles.length - 1]?.close ?? engineResult.price;
        if (prev.pdh) pdhZones.push({ price: prev.pdh, type: prev.pdh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDH', source: 'PDH' });
        if (prev.pdl) pdhZones.push({ price: prev.pdl, type: prev.pdl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Medium', tf: 'PDL', source: 'PDL' });
        if (prev.pwh) pdhZones.push({ price: prev.pwh, type: prev.pwh > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWH', source: 'PWH' });
        if (prev.pwl) pdhZones.push({ price: prev.pwl, type: prev.pwl > cur ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength: 'Strong', tf: 'PWL', source: 'PWL' });
        engineResult.previousLevels = prev;
      } catch (e) { console.warn('Previous levels failed:', e.message); engineResult.previousLevels = null; }

      engineResult.srDaily = srDaily; engineResult.srWeekly = srWeekly;
      engineResult.srPrevious = pdhZones;
      engineResult.srZonesHTF = [...srDaily, ...srWeekly, ...pdhZones];
      if (engineResult.entry && engineResult.tp1 && engineResult.direction) {
        let blocking = null;
        for (const z of engineResult.srZonesHTF) {
          if (engineResult.direction === 'Bullish' && z.type === 'RESISTANCE' && z.price > engineResult.entry && z.price < engineResult.tp1) { blocking = z; break; }
          if (engineResult.direction === 'Bearish' && z.type === 'SUPPORT' && z.price < engineResult.entry && z.price > engineResult.tp1) { blocking = z; break; }
        }
        engineResult.htfSRBlocked = !!blocking; engineResult.htfSRBlockingZone = blocking || null;
        if (blocking) engineResult.srWarning = `HTF ${blocking.tf} ${blocking.type} ${blocking.price.toFixed(2)} (${blocking.touches}x) blocks TP1 - DO NOT TAKE`;
        else {
          const inFavor = engineResult.srZonesHTF.find(z => (engineResult.direction === 'Bullish' && z.type === 'SUPPORT' && Math.abs(engineResult.entry - z.price) <= calcATR(candles, 14) * 2) || (engineResult.direction === 'Bearish' && z.type === 'RESISTANCE' && Math.abs(engineResult.entry - z.price) <= calcATR(candles, 14) * 2));
          engineResult.htfSRConfluence = !!inFavor; engineResult.htfSRConfluenceZone = inFavor || null;
        }
      }
    } catch (e) { console.warn('HTF SR failed:', e.message); engineResult.srDaily = []; engineResult.srWeekly = []; engineResult.srPrevious = []; engineResult.srZonesHTF = []; }

    if (engineResult.status === 'CONFIRMED') {
      if (settings.requireHTFAlignment && htfBias !== 'Neutral' && engineResult.direction && htfBias !== engineResult.direction) engineResult.status = 'TESTING';
      if (settings.requireFreshZone && engineResult.orderBlocks?.[0]?.mitigated) engineResult.status = 'TESTING';
      if ((engineResult.score?.total ?? 0) < settings.minScore) engineResult.status = 'TESTING';
      if ((engineResult.rr ?? 0) < settings.minRR) engineResult.status = 'INVALIDATED';
      if (engineResult.htfSRBlocked) { engineResult.status = 'INVALIDATED'; engineResult.reason = engineResult.srWarning; }
      if (engineResult.status === 'TESTING' && engineResult.score?.grade === 'A+') engineResult.score = { ...engineResult.score, grade: 'A' };
    }
    stripFakeLevels(engineResult);
    if (engineResult.status === 'CONFIRMED') addTrade({ ...engineResult, id: `${symbol}-${engineResult.entry}-${Date.now()}`, rulesSnapshot: settings.rulesFrozen ? settings.frozenRules : { minRR: settings.minRR, minScore: settings.minScore, requireSweep: settings.requireSweep, requireDisplacement: settings.requireDisplacement, requireHTFAlignment: settings.requireHTFAlignment, requireFreshZone: settings.requireFreshZone }, mode: settings.mode });
    if (engineResult.noTrade || (engineResult.status !== 'CONFIRMED' && engineResult.status !== 'TESTING')) { const out = { ...engineResult, mtf: summarizeMTF(mtf), aiExplanation: 'No valid setup. Monitoring for confirmation.', source: 'engine-only' }; setCached(cacheKey, tf, out); return res.json(out); }
    if (!settings.geminiEnabled) { const out = { ...engineResult, mtf: summarizeMTF(mtf), aiExplanation: engineResult.explanation, source: 'engine-only (Gemini off)' }; setCached(cacheKey, tf, out); return res.json(out); }
    const ai = await interpretWithGemini(engineResult);
    const out = { ...stripFakeLevels(engineResult), ...ai, mtf: summarizeMTF(mtf), source: 'engine+gemini-3.5-flash-lite' };
    if (out.status !== 'CONFIRMED' && out.status !== 'TESTING') { out.entry = null; out.sl = null; out.tp1 = null; out.tp2 = null; out.entryModel = null; }
    if (!out.score?.grade && engineResult.score?.grade) out.score = { ...out.score, grade: engineResult.score.grade };
    if (!out.grade && engineResult.score?.grade) out.grade = engineResult.score.grade;
    // FIX: Clamp again after Gemini merge + preserve TF
    if (out.score) out.score = clampScore(out.score);
    out.tf = tf; out.selectedTF = tf;
    if (out.srZones) out.srZones = out.srZones.map(z => ({ ...z, tf }));
    setCached(cacheKey, tf, out); res.json(out);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
router.get('/', async (req, res) => {
  const settings = getSettings();
  const symbols = settings.symbols || SYMBOLS;
  const results = await Promise.allSettled(symbols.map(async s => {
    const candles = await getCandles(s, '15m', 100);
    const engine = runSMCEngine(candles, s, 'Neutral', '15m');
    return {
      symbol: s, price: engine.price, status: engine.status,
      score: clampScore(engine.score || { total: 0, grade: 'C', label: 'Avoid' }),
      grade: engine.score?.grade || 'C',
      direction: engine.direction, bias4H: engine.trend, rr: engine.rr,
      setupType: engine.structure?.type, zoneType: engine.orderBlocks?.[0]?.type,
      entryModel: engine.entryModel || null,
      hasSweep: engine.liquidity?.liquiditySwept,
      sweepReversal: engine.liquidity?.sweepReversal || null,
      breakoutRetest: engine.breakoutRetest || null,
      trend: engine.trend, structure: engine.structure, liquidity: engine.liquidity,
    };
  }));
  const list = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  list.sort((a, b) => { const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3 }; if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status]; if ((b.score?.total ?? 0) !== (a.score?.total ?? 0)) return (b.score?.total ?? 0) - (a.score?.total ?? 0); return (b.rr || 0) - (a.rr || 0); });
  res.json(list.slice(0, 20));
});
function summarizeMTF(mtf) { const out = {}; for (const [tf, candles] of Object.entries(mtf)) { if (!candles.length) { out[tf] = { direction: 'Unknown' }; continue; } const r = runSMCEngine(candles, 'MTF', 'Neutral', tf); out[tf] = { direction: r.direction, trend: r.trend, structure: r.structure?.type, score: r.score?.total }; } return out; }
export default router;