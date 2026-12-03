import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import http from 'http';
import analysisRouter from './routes/analysis.js';
import backtestRouter from './routes/backtest.js';
import historyRouter from './routes/history.js';
import settingsRouter from './routes/settings.js';
import optimizationRouter from './routes/optimization.js';
import { getCandles } from './services/marketData.js';
import { runSMCEngine } from './engine/index.js';
import { checkAndAlert } from './services/alerts.js';
import { addTrade } from './services/history.js';
import { startTwelveDataWS, onPriceTick } from './services/twelvedataWS.js';
import { getSettings } from './services/settings.js';
import { generateSignal } from './services/signalEngine.js'; // INTEGRATED: single decider
import { sendTelegram, formatSignalAlert } from './services/telegram.js';
import { renderChartImage } from './services/chartImage.js';

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

const livePrices = new Map();
const lastTickRun = new Map();
const TICK_THROTTLE = 120000;

app.use('/api/optimization', optimizationRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/history', historyRouter);
app.use('/api/settings', settingsRouter);

app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));

// INTEGRATED: Deleted old geminiDecide() — it duplicated generateSignal on a different TF (15m).
// Everything now calls generateSignal(symbol, '1H') — one path, one TF, one result.

// Scanner — used by frontend Alerts / Dashboard
app.get('/api/scanner', async (req, res) => {
  try {
    const settings = getSettings();
    const results = [];
    for (const symbol of settings.symbols) {
      try {
        const decided = await generateSignal(symbol, '1H');
        results.push(decided);
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        results.push({ symbol, status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, live: false, source: 'gemini-failed-hold', alertType: 'NO ALERT' });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
    results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0) || (b.rr || 0) - (a.rr || 0));
    res.json({ data: results, source: 'gemini-decider', timestamp: Date.now() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Single signal — PURE READ, never sends Telegram (old bug: opening page sent Telegram)
app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const signal = await generateSignal(req.params.symbol.toUpperCase(), '1H');
    res.json(signal);
  } catch (e) {
    console.error('Signal error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/candles/:symbol', async (req, res) => {
  try {
    const { tf = '15m' } = req.query;
    const candles = await getCandles(req.params.symbol.toUpperCase(), tf, 100);
    res.json(candles);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/chart/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const tf = req.query.tf || '1H';
    const candles = await getCandles(symbol, tf, 100);
    if (!candles.length) return res.status(404).send('No candles');
    const live = livePrices.get(symbol);
    if (live && candles.length) candles[candles.length - 1] = { ...candles[candles.length - 1], close: live };
    const engine = runSMCEngine(candles, symbol, 'Neutral', tf);
    const img = renderChartImage({
      candles,
      zones: engine.orderBlocks || [],
      srZones: engine.srZonesHTF || engine.srZones || [],
      symbol, tf, livePrice: live ?? engine.price ?? null,
    });
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleEngine = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'TESTING', direction: 'LONG',
      price: 97350, entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score: { total: 9, max: 14, label: 'Watch' },
      reason: 'Sample: Trend + BOS + OB + Displacement. Missing sweep + FVG.',
      id: `SAMPLE-${Date.now()}`,
    };
    const alert = await checkAndAlert(sampleEngine, true);
    res.json({ ok: !!alert?.telegramOk, message: alert?.telegramOk ? 'Sample sent to Telegram' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check Render logs - token/chatId missing or bot not started'), alert });
  } catch (e) { console.error('Test-setup error:', e.message); res.json({ ok: false, error: e.message }); }
});

app.get('/api/debug-telegram', (req, res) => {
  const s = getSettings();
  res.json({
    settings_alertsEnabled: s.alertsEnabled,
    settings_alertTelegram: s.alertTelegram,
    settings_hasToken: !!s.telegramBotToken,
    settings_hasChatId: !!s.telegramChatId,
    env_has_TOKEN: !!process.env.TELEGRAM_BOT_TOKEN,
    env_has_CHATID: !!process.env.TELEGRAM_CHAT_ID,
    allEnvKeys_with_TELEGRAM: Object.keys(process.env).filter(k => k.toUpperCase().includes('TELEGRAM')),
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();
wss.on('connection', (ws) => {
  const client = { ws, symbol: 'XAUUSD', tf: '15m' };
  clients.add(client);
  ws.on('message', (msg) => {
    try { const d = JSON.parse(msg.toString()); if (d.type === 'subscribe') { client.symbol = d.symbol; client.tf = d.tf || '15m'; } } catch {}
  });
  ws.on('close', () => clients.delete(client));
});

globalThis.__broadcastAlert = (msg) => {
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    if (msg.symbol && c.symbol && msg.symbol !== c.symbol) continue;
    try { c.ws.send(JSON.stringify(msg)); } catch {}
  }
};

const sentTelegramKeys = new Set();
function telegramKeyFor(result, symbol) {
  return `${symbol}-${result.status}-${result.alertType || ''}-${result.activeZone?.id || result.entry || result.reason || ''}`;
}

// INTEGRATED: ONLY place that sends Telegram in the whole app.
// formatSignalAlert() already returns null unless CONFIRMED + A/A+ + alertType + levels.
// So TESTING / WAITING / INVALIDATED can never reach Telegram, even if a setting is ON.
async function sendGeminiAlert(decided, symbol) {
  const settings = getSettings();
  const msg = formatSignalAlert(decided, symbol);
  if (!msg) return null;
  if (settings.alertsEnabled === false || settings.alertTelegram === false) return null;
  if (settings.alertOnConfirmed === false) return null;
  const key = telegramKeyFor(decided, symbol);
  if (sentTelegramKeys.has(key)) return null;
  sentTelegramKeys.add(key);
  if (sentTelegramKeys.size > 100) sentTelegramKeys.delete([...sentTelegramKeys][0]);
  try {
    await sendTelegram(msg);
    globalThis.__broadcastAlert({ type: 'alert', symbol, validatedStatus: decided.status, alertType: decided.alertType, alertReason: decided.alertReason, activeZone: decided.activeZone, signalType: decided.signalType, score20: decided.score20, time: Date.now() });
    return { telegramOk: true };
  } catch (e) { console.log('[Telegram] Failed:', e.message); return { telegramOk: false, telegramError: e.message }; }
}

async function runEngineFor(symbol, tf = '1H') {
  try {
    const decided = await generateSignal(symbol, '1H'); // INTEGRATED: always 1H, same as website
    const candles = await getCandles(symbol, tf, 100);
    if (decided.status === 'CONFIRMED' && decided.entry) {
      addTrade({ ...decided, id: `${symbol}-${decided.entry}-${Date.now()}` });
    }
    const alert = await sendGeminiAlert(decided, symbol);
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null });
    for (const c of clients) if (c.ws.readyState === 1 && c.symbol === symbol) c.ws.send(payload);
    if (alert) for (const c of clients) if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: 'alert', symbol, validatedStatus: decided.status, alertType: decided.alertType, alertReason: decided.alertReason, activeZone: decided.activeZone, signalType: decided.signalType, score20: decided.score20, time: Date.now() }));
  } catch (e) { console.error('Tick engine:', e.message); }
}

onPriceTick(async ({ symbol, price }) => {
  livePrices.set(symbol, price);
  const settings = getSettings();
  if (!settings.symbols.includes(symbol)) return;
  const now = Date.now();
  const last = lastTickRun.get(symbol) || 0;
  if (now - last < TICK_THROTTLE) return;
  lastTickRun.set(symbol, now);
  await runEngineFor(symbol, '1H');
});

setInterval(async () => {
  try {
    const settings = getSettings();
    console.log('🔄 Background scan (Gemini-first):', settings.symbols.join(', '));
    for (const symbol of settings.symbols) {
      await runEngineFor(symbol, '1H');
      await new Promise(r => setTimeout(r, 2000));
    }
  } catch (e) { console.error('Background scan error:', e.message); }
}, 300000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini 3.5 Flash Lite`);
  startTwelveDataWS();
});