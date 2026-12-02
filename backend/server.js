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

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

const livePrices = new Map();
const lastTickRun = new Map();
const TICK_THROTTLE = 120000; // 2 mins - WS ticks use cached candles, no extra API cost

app.use('/api/optimization', optimizationRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/history', historyRouter);
app.use('/api/settings', settingsRouter);

app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));

// --- SCANNER ---
app.get('/api/scanner', async (req, res) => {
  try {
    const settings = getSettings();
    console.log('📡 /api/scanner called, symbols:', settings.symbols);
    const results = [];
    for (const symbol of settings.symbols) {
      try {
        const candles = await getCandles(symbol, '15m', 100);
        if (livePrices.has(symbol) && candles.length > 0) {
          candles[candles.length - 1] = { ...candles[candles.length - 1], close: livePrices.get(symbol) };
        }
        if (!candles.length) throw new Error('No candles returned');
        const engine = runSMCEngine(candles, symbol, 'Neutral');
        results.push({ ...engine, symbol, live: true, source: 'live' });
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        // FIX: never show 0 - show last live WS price if we have it
        const fallbackPrice = livePrices.get(symbol) || 0;
        results.push({ symbol, status: 'WAITING', price: fallbackPrice, score: { total: 0, label: 'Avoid' }, reason: e.message, live: false });
      }
      // Stagger scanner loop - don't burst 6 API calls at once
      await new Promise(r => setTimeout(r, 500));
    }
    res.json({ data: results, source: 'live', timestamp: Date.now() });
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

// --- TEST SAMPLE SETUP ---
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

// --- DEBUG TELEGRAM ---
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

async function runEngineFor(symbol, tf) {
  try {
    const candles = await getCandles(symbol, tf, 100);
    if (!candles.length) { console.warn(`runEngineFor ${symbol}: no candles, skipping`); return; }
    if (livePrices.has(symbol) && candles.length > 0) {
      candles[candles.length - 1] = { ...candles[candles.length - 1], close: livePrices.get(symbol) };
    }
    const engine = runSMCEngine(candles, symbol, 'Neutral');
    if (engine.status === 'CONFIRMED') addTrade({ ...engine, id: `${symbol}-${engine.entry}-${Date.now()}` });
    const alert = await checkAndAlert(engine);
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: engine.price, status: engine.status, score: engine.score, candle: candles[candles.length - 1], candles, engine, alert: alert || null });
    for (const c of clients) if (c.ws.readyState === 1 && c.symbol === symbol) c.ws.send(payload);
    if (alert) for (const c of clients) if (c.ws.readyState === 1) c.ws.send(JSON.stringify(alert));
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

// --- BACKGROUND SCANNER: runs even with 0 clients, 5 min, staggered ---
setInterval(async () => {
  try {
    const settings = getSettings();
    console.log('🔄 Background scan:', settings.symbols.join(', '));
    for (const symbol of settings.symbols) {
      await runEngineFor(symbol, '15m');
      await new Promise(r => setTimeout(r, 2000)); // 2s gap = no burst, stays under 8/min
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