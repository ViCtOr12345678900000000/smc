import { getCandles } from './marketData.js';
import { sendTelegram, formatSignalAlert, decimalsFor, fmt } from './telegram.js';
import { runSMCEngine } from '../engine/index.js';
import { interpretWithGemini } from './gemini.js';
import { getSettings } from './settings.js';

// INTEGRATED: generateSignal is now Gemini-first. Engine = hints only.
// Old version: bias + BOS = CONFIRMED, entry = OB midpoint, SL = ATR*1.5, Telegram on engine CONFIRMED.
// New version: Engine builds hints -> Gemini sees live chart image + candles -> Gemini decides status / entry / SL / TP / zones / alert.
// This file NEVER decides CONFIRMED / direction / entry / SL on its own anymore.

export async function generateSignal(symbol) {
  const settings = getSettings();
  const [m30, h1, h4, d1, w1] = await Promise.all([
    getCandles(symbol, '30m', 200),
    getCandles(symbol, '1h', 200),
    getCandles(symbol, '4h', 200),
    getCandles(symbol, '1D', 80),
    getCandles(symbol, '1W', 60),
  ]);

  if (!m30?.length || !h1?.length || !h4?.length) {
    throw new Error(`No candles for ${symbol}`);
  }

  const currentPrice = m30[m30.length - 1].close;
  const dec = decimalsFor(symbol);

  // Engine hints only — NEVER used to decide. Gemini verifies on chart image.
  const engine = runSMCEngine(h1, symbol, 'Neutral', '1H');
  engine.symbol = symbol;
  engine.tf = '1H'; engine.entryTf = '1H'; engine.setupTf = '4H';
  engine.setupLabel = 'From 4H Entry on 1H';
  engine.status = 'CANDIDATE'; engine.engineStatus = 'CANDIDATE';
  engine.candles = h1;
  engine.price = currentPrice;

  if (!settings.geminiEnabled) {
    return {
      symbol, direction: null, bias: engine.direction || 'Neutral', confidence: 0, status: 'TESTING',
      validatedStatus: 'TESTING', entry: null, sl: null, tp1: null, tp2: null, rr: 0,
      reason: 'Gemini OFF — holding. No signal.',
      bos: 'No BOS', atr: 0, currentPrice: +currentPrice.toFixed(dec),
      timestamp: new Date().toISOString(), source: 'gemini-off-hold',
      alertType: 'NO ALERT', alertReason: '', reactionZones: [], activeZone: null,
      geminiMTF: null, geminiSMC: null, geminiSR: null,
    };
  }

  // Gemini decides — sees live chart image (JPEG) + candles + hints
  const ai = await interpretWithGemini(engine, {
    settings,
    candles: { '30m': m30, '1H': h1, '4H': h4, '1D': d1, '1W': w1 },
    livePrice: currentPrice,
  });

  const validatedStatus = ai.validatedStatus || 'TESTING';
  // Keep old shape for any caller expecting direction BUY/SELL + confidence, but values come from Gemini
  const direction = ai.direction === 'Bullish' ? 'BUY' : ai.direction === 'Bearish' ? 'SELL' : null;
  const confidence = Math.round(((ai.score20 ?? 0) / 20) * 100);
  const isConfirmed = validatedStatus === 'CONFIRMED' && ai.entry != null && ai.sl != null && ai.tp1 != null;

  const signal = {
    symbol,
    direction: isConfirmed || validatedStatus === 'TESTING' ? direction : null,
    bias: ai.direction || engine.direction || 'Neutral',
    confidence,
    status: validatedStatus,
    validatedStatus,
    grade: ai.grade || 'C',
    score20: ai.score20 ?? 0,
    scoreBreakdown: ai.scoreBreakdown || null,
    score: { total: ai.validatedScore ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
    entry: ai.entry ?? null,
    sl: ai.sl ?? null,
    stopLoss: ai.sl ?? null,
    tp1: ai.tp1 ?? null,
    takeProfit: ai.tp1 ?? null,
    tp2: ai.tp2 ?? null,
    rr: ai.rr ?? 0,
    reason: ai.aiExplanation || ai.reasoningFor || 'Gemini decided.',
    reasoningFor: ai.reasoningFor || null,
    reasoningAgainst: ai.reasoningAgainst || null,
    missingConditions: ai.missingConditions || [],
    bos: 'Gemini-decided — see geminiSMC',
    entryModel: ai.entryModel || null,
    finalDecision: ai.finalDecision || null,
    invalidation: ai.invalidation || ai.sl || null,
    reactionZones: ai.reactionZones || [],
    activeZone: ai.activeZone || null,
    signalType: ai.signalType || null,
    alertType: ai.alertType || 'NO ALERT',
    alertReason: ai.alertReason || '',
    geminiMTF: ai.geminiMTF || null,
    geminiSMC: ai.geminiSMC || null,
    geminiSR: ai.geminiSR || null,
    currentPrice: +currentPrice.toFixed(dec),
    timestamp: new Date().toISOString(),
    source: ai.source || 'gemini-decider-vision',
    geminiError: ai.geminiError || null,
  };

  // INTEGRATED: Telegram ONLY from Gemini CONFIRMED + A/A+ + real alertType. Never from engine BOS/bias.
  if (isConfirmed && (ai.grade === 'A' || ai.grade === 'A+') && ai.alertType && ai.alertType !== 'NO ALERT') {
    if (settings.alertsEnabled !== false && settings.alertTelegram !== false && settings.alertOnConfirmed !== false) {
      sendTelegram(formatSignalAlert(signal, symbol)).catch(() => {});
    }
  }

  // INTEGRATED: Strip fake levels if not CONFIRMED / TESTING — same rule as analysis.js
  if (validatedStatus !== 'CONFIRMED' && validatedStatus !== 'TESTING') {
    signal.entry = null; signal.sl = null; signal.stopLoss = null;
    signal.tp1 = null; signal.takeProfit = null; signal.tp2 = null; signal.rr = 0;
    signal.entryModel = null;
  }

  return signal;
}