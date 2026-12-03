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
import { generateSignal } from './services/signalEngine.js';
import { interpretWithGemini } from './services/gemini.js';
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

async function geminiDecide(symbol, tf = '1H') {
  const settings = getSettings();
  const [candles, h1, h4, d1, w1] = await Promise.all([
    getCandles(symbol, tf, 120),
    getCandles(symbol, '1H', 120),
    getCandles(symbol, '4H', 120),
    getCandles(symbol, '1D', 80),
    getCandles(symbol, '1W', 60),
  ]);
  if (!candles.length) throw new Error('No candles returned');
  if (livePrices.has(symbol) && candles.length > 0) {
    candles[candles.length - 1] = { ...candles[candles.length - 1], close: livePrices.get(symbol) };
  }
  const engine = runSMCEngine(candles, symbol, 'Neutral', tf);
  engine.tf = tf; engine.entryTf = tf; engine.setupTf = '4H'; engine.status = 'CANDIDATE'; engine.engineStatus = 'CANDIDATE';
  if (!settings.geminiEnabled) {
    return { ...engine, symbol, status: 'TESTING', validatedStatus: 'TESTING', score20: 0, scoreBreakdown: null, alertType: 'NO ALERT', alertReason: 'Gemini OFF — holding', source: 'gemini-off-hold', live: true };
  }
  // INTEGRATED VISION: live price so Gemini chart is live, not stale candle close
  const ai = await interpretWithGemini(engine, { settings, candles: { '30m': [], '1H': h1, '4H': h4, '1D': d1, '1W': w1 }, livePrice: livePrices.get(symbol) ?? engine.price });
  return {
    ...engine, symbol,
    status: ai.validatedStatus, validatedStatus: ai.validatedStatus,
    direction: ai.direction || engine.direction,
    entry: ai.entry ?? null, sl: ai.sl ?? null, tp1: ai.tp1 ?? null, tp2: ai.tp2 ?? null, rr: ai.rr ?? null,
    score20: ai.score20 ?? 0, scoreBreakdown: ai.scoreBreakdown || null,
    score: { total: ai.validatedScore ?? 0, grade: ai.grade || 'C', label: ai.finalDecision || '' },
    grade: ai.grade || 'C', entryModel: ai.entryModel || null, finalDecision: ai.finalDecision || null,
    reasoningFor: ai.reasoningFor || null, reasoningAgainst: ai.reasoningAgainst || null, missingConditions: ai.missingConditions || [],
    reactionZones: ai.reactionZones || [], activeZone: ai.activeZone || null,
    signalType: ai.signalType || null, alertType: ai.alertType || 'NO ALERT', alertReason: ai.alertReason || '',
    aiExplanation: ai.aiExplanation || '', source: ai.source || 'gemini-decider',
    geminiMTF: ai.geminiMTF || null, geminiSMC: ai.geminiSMC || null, geminiSR: ai.geminiSR || null,
    mtf: ai.geminiMTF || null,
    live: true,
  };
}

app.get('/api/scanner', async (req, res) => {
  try {
    const settings = getSettings();
    console.log('📡 /api/scanner called (Gemini-first), symbols:', settings.symbols);
    const results = [];
    for (const symbol of settings.symbols) {
      try {
        const decided = await geminiDecide(symbol, '1H');
        results.push(decided);
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        const fallbackPrice = livePrices.get(symbol) || 0;
        results.push({ symbol, status: 'TESTING', validatedStatus: 'TESTING', price: fallbackPrice, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, live: false, source: 'gemini-failed-hold', alertType: 'NO ALERT' });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
    results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0) || (b.rr || 0) - (a.rr || 0));
    res.json({ data: results, source: 'gemini-decider', timestamp: Date.now() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const signal = await generateSignal(req.params.symbol.toUpperCase());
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
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// INTEGRATED VISION: Live chart JPEG — exact image Gemini sees. Refresh = new snapshot.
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
      symbol: 'BTCUSD',
      timeframe: 'H1',
      status: 'TESTING',
      direction: 'LONG',
      price: 97350,
      entry: 97350,
      sl: 96800,
      tp1: 98500,
      tp2: 99200,
      rr: 2.1,
      score: { total: 9, max: 14, label: 'Watch' },
      reason: 'Sample: Trend + BOS + OB + Displacement. Missing sweep + FVG.',
      id: `SAMPLE-${Date.now()}`,
    };
    const alert = await checkAndAlert(sampleEngine, true);
    res.json({
      ok: !!alert?.telegramOk,
      message: alert?.telegramOk ? 'Sample sent to Telegram' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check Render logs - token/chatId missing or bot not started'),
      alert
    });
  } catch (e) {
    console.error('Test-setup error:', e.message);
    res.json({ ok: false, error: e.message });
  }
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
    try {
      const d = JSON.parse(msg.toString());
      if (d.type === 'subscribe') { client.symbol = d.symbol; client.tf = d.tf || '15m'; }
    } catch {}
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
async function sendGeminiAlert(decided, symbol) {
  const settings = getSettings();
  if (!decided.alertType || decided.alertType === 'NO ALERT') return null;
  if (settings.alertsEnabled === false || settings.alertTelegram === false) {
    globalThis.__broadcastAlert({ type: 'alert', symbol, validatedStatus: decided.status, alertType: decided.alertType, alertReason: decided.alertReason, activeZone: decided.activeZone, signalType: decided.signalType, score20: decided.score20, time: Date.now() });
    return null;
  }
  if (decided.status === 'CONFIRMED' && settings.alertOnConfirmed === false) return null;
  if (decided.status === 'TESTING' && settings.alertOnTesting !== true) return null;
  if (decided.status === 'INVALIDATED' && settings.alertOnInvalidated !== true) return null;
  if (decided.status === 'CONFIRMED' && decided.grade !== 'A' && decided.grade !== 'A+') return null;
  const key = telegramKeyFor(decided, symbol);
  if (sentTelegramKeys.has(key)) return null;
  sentTelegramKeys.add(key);
  if (sentTelegramKeys.size > 100) sentTelegramKeys.delete([...sentTelegramKeys][0]);
  try {
    await sendTelegram(formatSignalAlert(decided, symbol));
    globalThis.__broadcastAlert({ type: 'alert', symbol, validatedStatus: decided.status, alertType: decided.alertType, alertReason: decided.alertReason, activeZone: decided.activeZone, signalType: decided.signalType, score20: decided.score20, time: Date.now() });
    return { telegramOk: true };
  } catch (e) {
    console.log('[Telegram] Failed:', e.message);
    return { telegramOk: false, telegramError: e.message };
  }
}

async function runEngineFor(symbol, tf) {
  try {
    const decided = await geminiDecide(symbol, tf);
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
  let tf = '15m';
  for (const c of clients) if (c.symbol === symbol) { tf = c.tf; break; }
  await runEngineFor(symbol, tf);
});

setInterval(async () => {
  try {
    const settings = getSettings();
    console.log('🔄 Background scan (Gemini-first):', settings.symbols.join(', '));
    for (const symbol of settings.symbols) {
      await runEngineFor(symbol, '15m');
      await new Promise(r => setTimeout(r, 2000));
    }
  } catch (e) {
    console.error('Background scan error:', e.message);
  }
}, 300000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini 3.5 Flash Lite`);
  startTwelveDataWS();
});