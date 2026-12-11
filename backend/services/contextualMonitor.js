import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from './marketData.js';
import { getSettings } from './settings.js';
import { sendTelegram, fmt } from './telegram.js';
import { calcProbability } from './alerts.js';
import { addTrade, getHistory, updateTradeResult } from './history.js';
import * as EngineModule from '../engine/index.js';

const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC;
const TIMEFRAMES = ['30m', '1H', '4H'];
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const STATE_FILE = path.join(DATA_DIR, 'contextual-alert-state.json');
const sent = new Map();
let timer = null;
let running = false;

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    for (const [key, value] of Object.entries(parsed.sent || {})) sent.set(key, value);
  } catch {}
}
function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const recent = Object.fromEntries([...sent.entries()].slice(-1500));
    fs.writeFileSync(STATE_FILE, JSON.stringify({ sent: recent, savedAt: new Date().toISOString() }));
  } catch (error) { console.warn('[Contextual monitor] Could not persist dedupe state:', error.message); }
}
function finiteLevel(v) { return v != null && Number.isFinite(Number(v)) && Number(v) > 0; }
function makeKey(s) {
  return [s.symbol, s.tf, s.side, Number(s.entry).toPrecision(12), Number(s.sl).toPrecision(12), Number(s.tp1).toPrecision(12)].join(':');
}
function formatContextual(s) {
  const emoji = s.side === 'BUY' ? '🟢' : '🔴';
  const probability = `${s.probability}% model-estimated probability`;
  return `${emoji} <b>CONTEXTUAL SETUP — NOT A MAIN SIGNAL</b>\n\n` +
    `<b>Instrument:</b> ${s.symbol}\n` +
    `<b>Timeframe:</b> ${s.tf}\n` +
    `<b>Direction:</b> ${s.side}\n` +
    `<b>Entry:</b> ${fmt(s.symbol, s.entry)}\n` +
    `<b>Stop Loss:</b> ${fmt(s.symbol, s.sl)}\n` +
    `<b>Take Profit:</b> ${fmt(s.symbol, s.tp1)}${finiteLevel(s.tp2) ? ` / ${fmt(s.symbol, s.tp2)}` : ''}\n` +
    `<b>Risk:Reward:</b> ${Number(s.rr).toFixed(2)}R\n` +
    `<b>Score:</b> ${s.score20}/20\n` +
    `<b>Probability:</b> ${probability}\n\n` +
    `<i>This is a contextual chart setup detected by the background monitor. It is separate from the app's main confirmed trade alerts. Probability is a heuristic model score, not a verified win rate.</i>\n` +
    `<b>Detected:</b> ${new Date().toISOString()}`;
}

async function scanOne(symbol, tf, settings) {
  const [candles1h, candles4h, candles1d, candles1w, candles] = await Promise.all([
    getCandles(symbol, '1H', 180), getCandles(symbol, '4H', 150),
    getCandles(symbol, '1D', 100), getCandles(symbol, '1W', 80),
    getCandles(symbol, tf, 180),
  ]);
  if (!Array.isArray(candles) || candles.length < 60) return;
  const livePrice = Number(candles.at(-1)?.close);
  if (!Number.isFinite(livePrice) || livePrice <= 0) return;
  const context = { candles1H: candles1h, candles4H: candles4h, candles1D: candles1d, candles1W: candles1w };
  let htf;
  try { htf = runSMCEngine(candles4h, symbol, 'Neutral', '4H', context); } catch { htf = null; }
  let engine;
  try { engine = runSMCEngine(candles, symbol, 'Neutral', tf, context); } catch (error) {
    console.warn(`[Contextual monitor] ${symbol} ${tf} engine error:`, error.message); return;
  }
  if (!engine) return;
  const side = engine.direction === 'Bullish' ? 'BUY' : engine.direction === 'Bearish' ? 'SELL' : null;
  const entry = Number(engine.entry), sl = Number(engine.sl), tp1 = Number(engine.tp1), tp2 = Number(engine.tp2);
  if (!side || !finiteLevel(entry) || !finiteLevel(sl) || !finiteLevel(tp1)) return;
  if ((side === 'BUY' && !(sl < entry && tp1 > entry)) || (side === 'SELL' && !(sl > entry && tp1 < entry))) return;
  const risk = Math.abs(entry - sl), reward = Math.abs(tp1 - entry);
  const rr = risk > 0 ? reward / risk : 0;
  if (!Number.isFinite(rr) || rr <= 0) return;
  const aligned = !htf?.direction || htf.direction === 'Neutral' || htf.direction === engine.direction;
  const probability = calcProbability({
    symbol, score20: Number(engine.score?.total || 0), livePrice, side, entry, sl, tp1, rr,
    activeZone: engine.activeZone, displacement: engine.displacement, htfAligned: aligned,
  });
  const detectedAt = new Date().toISOString();
  const alert = { symbol, tf, timeframe: tf, side, direction: side, entry, sl, tp1, tp2, rr, score20: Number(engine.score?.total || 0), probability, detectedAt };
  const key = makeKey(alert);
  if (sent.has(key)) return;
  const id = `CONTEXTUAL-${Buffer.from(key).toString('hex').slice(0, 32)}`;
  const prior = (await getHistory()).find(t => String(t.id) === id);
  if (prior) {
    // The history row may already exist after a Telegram delivery failure; retry delivery without rewriting the tracked trade.
    const retryOk = await sendTelegram(formatContextual(alert));
    if (retryOk) { sent.set(key, Date.now()); saveState(); }
    return;
  }
  const saved = await addTrade({
    ...alert, id, symbol, signalOrigin: 'CONTEXTUAL', system: 'CONTEXTUAL', isContextual: true,
    status: 'OPEN', validatedStatus: 'CONTEXTUAL', result: 'OPEN', createdAt: detectedAt,
    source: 'background-contextual-monitor', entryTf: tf,
    reason: 'Existing SMC engine entry/SL/TP levels captured by contextual monitor.',
  }, { force: true });
  if (!saved) return;
  try { globalThis.__broadcastAlert?.({ ...alert, id, signalOrigin: 'CONTEXTUAL', isContextual: true, alertType: 'CONTEXTUAL', status: 'CONTEXTUAL', validatedStatus: 'CONTEXTUAL', newStatus: 'CONTEXTUAL', reason: 'CONTEXTUAL SETUP — not a main confirmed signal. Click to track its outcome.', time: detectedAt }); } catch {}
  const ok = await sendTelegram(formatContextual(alert));
  if (ok) {
    sent.set(key, Date.now());
    if (sent.size > 1500) sent.delete(sent.keys().next().value);
    saveState();
    console.info(`[Contextual monitor] Telegram sent: ${symbol} ${tf} ${side} (${probability}%)`);
  } else { console.info(`[Contextual monitor] Saved onsite contextual setup: ${symbol} ${tf} ${side}; Telegram delivery will retry.`); }
}

async function evaluateOpenContextualSetups() {
  let rows = [];
  try { rows = (await getHistory()).filter(t => t.signalOrigin === 'CONTEXTUAL' && String(t.result || t.status).toUpperCase() === 'OPEN'); }
  catch (error) { console.warn('[Contextual monitor] Could not load contextual history:', error.message); return; }
  for (const trade of rows) {
    try {
      const tf = trade.tf || trade.timeframe || trade.entryTf;
      if (!tf) continue;
      const candles = await getCandles(trade.symbol, tf, 180);
      const created = new Date(trade.createdAt || trade.detectedAt || 0).getTime();
      const later = (candles || []).filter(c => {
        const ts = new Date(c.time || c.timestamp || c.openTime || c.date || 0).getTime();
        return Number.isFinite(ts) && ts >= created;
      });
      if (!later.length) continue;
      const isBuy = String(trade.direction || trade.side).toUpperCase() === 'BUY';
      const entry = Number(trade.entry), initialSl = Number(trade.initialSl ?? trade.sl), activeSl = Number(trade.sl), tp = Number(trade.tp1);
      if (![entry, initialSl, activeSl, tp].every(Number.isFinite)) continue;
      const initialRisk = Math.abs(entry - initialSl);
      if (!initialRisk) continue;
      let outcome = null;
      let entryTriggered = false;
      for (const candle of later) {
        const high = Number(candle.high), low = Number(candle.low);
        if (!Number.isFinite(high) || !Number.isFinite(low)) continue;
        if (!entryTriggered) entryTriggered = low <= entry && high >= entry;
        if (!entryTriggered) continue;
        const stopHit = isBuy ? low <= activeSl : high >= activeSl;
        const targetHit = isBuy ? high >= tp : low <= tp;
        // Conservative OHLC handling: if both levels fall inside one candle, count SL first.
        if (stopHit) { outcome = { exit: activeSl, r: (isBuy ? activeSl - entry : entry - activeSl) / initialRisk }; break; }
        if (targetHit) { outcome = { exit: tp, r: Math.abs(tp - entry) / initialRisk }; break; }
      }
      if (outcome) {
        await updateTradeResult(trade.id, null, outcome.exit, outcome.r);
        try { globalThis.__broadcastAlert?.({ ...trade, type: 'alert', alertType: 'CONTEXTUAL_RESULT', isContextual: true, signalOrigin: 'CONTEXTUAL', status: outcome.r > 0 ? 'WIN' : 'LOSS', validatedStatus: outcome.r > 0 ? 'WIN' : 'LOSS', newStatus: outcome.r > 0 ? 'WIN' : 'LOSS', reason: `Contextual setup auto-tracked: ${outcome.r > 0 ? 'TP1 HIT' : 'STOP LOSS HIT'}.`, time: new Date().toISOString() }); } catch {}
      }
    } catch (error) { console.warn(`[Contextual monitor] Outcome evaluation failed for ${trade.symbol}:`, error.message); }
  }
}

export async function runContextualMonitorOnce() {
  if (running) return;
  running = true;
  try {
    await evaluateOpenContextualSetups();
    const settings = await getSettings();
    if (settings.contextualAlertsEnabled === false || settings.alertsEnabled === false) return;
    const symbols = [...new Set((settings.symbols || []).map(s => String(s).toUpperCase().trim()).filter(Boolean))];
    for (const symbol of symbols) {
      for (const tf of TIMEFRAMES) {
        try { await scanOne(symbol, tf, settings); }
        catch (error) { console.warn(`[Contextual monitor] ${symbol} ${tf} scan failed:`, error.message); }
      }
    }
  } catch (error) { console.error('[Contextual monitor] Cycle failed:', error.message); }
  finally { running = false; }
}

export function startContextualMonitor() {
  if (timer) return;
  loadState();
  const intervalMs = Math.max(60_000, Number(process.env.CONTEXTUAL_SCAN_INTERVAL_MS || 120_000));
  console.info(`[Contextual monitor] Starting for scanner symbols on ${TIMEFRAMES.join(', ')} (interval ${intervalMs}ms)`);
  runContextualMonitorOnce();
  timer = setInterval(runContextualMonitorOnce, intervalMs);
  timer.unref?.();
}
