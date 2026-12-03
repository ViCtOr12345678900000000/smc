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
import { renderChartImage } from './services/chartImage.js';

const app = express();

const ALLOWED_ORIGINS = [
  'https://smc-gamma-ochre.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:3001',
];
const corsOptions = {
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    if (origin.endsWith('.vercel.app')) return cb(null, true);
    if (process.env.FRONTEND_URL && origin === process.env.FRONTEND_URL) return cb(null, true);
    return cb(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json());

const livePrices = new Map();
const lastTickRun = new Map();
const TICK_THROTTLE = 120000;

let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_TTL = 300000;

// INTEGRATED FIX #2 + #1: Last CONFIRMED memory — scanner must not overwrite CONFIRMED with WAITING next cycle.
// Key: symbol -> { signal, at }. TTL 4H, cleared when SL/TP hit or invalidated.
const lastConfirmed = new Map();
const CONFIRMED_TTL_MS = 4 * 60 * 60 * 1000;
function isStillValidConfirmed(prev, currentPrice) {
  if (!prev || !currentPrice) return false;
  if (Date.now() - prev.at > CONFIRMED_TTL_MS) return false;
  const s = prev.signal;
  if (!s?.entry || !s?.sl || !s?.tp1) return false;
  // Invalidated if price hit SL or TP1
  const lo = Math.min(s.sl, s.tp1), hi = Math.max(s.sl, s.tp1);
  if (currentPrice < lo || currentPrice > hi) return false;
  if (s.invalidation && typeof s.invalidation === 'number') {
    if (s.direction === 'SELL' && currentPrice > s.invalidation) return false;
    if (s.direction === 'BUY' && currentPrice < s.invalidation) return false;
  }
  return true;
}
function applyConfirmedMemory(symbol, decided) {
  if (decided?.validatedStatus === 'CONFIRMED' && decided.entry) {
    lastConfirmed.set(symbol, { signal: decided, at: Date.now() });
    return decided;
  }
  const prev = lastConfirmed.get(symbol);
  if (prev && isStillValidConfirmed(prev, decided?.currentPrice ?? decided?.price)) {
    // Return PREV confirmed, but with FRESH price so chart / stats don't look stale
    return { ...prev.signal, currentPrice: decided.currentPrice ?? decided.price, price: decided.price ?? decided.currentPrice, timestamp: decided.timestamp || new Date().toISOString(), _staleConfirmed: true, _liveStatus: decided.validatedStatus || decided.status };
  }
  if (prev) lastConfirmed.delete(symbol);
  return decided;
}

app.use('/api/optimization', optimizationRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/history', historyRouter);
app.use('/api/settings', settingsRouter);

app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));

app.get('/api/scanner', async (req, res) => {
  try {
    const force = req.query.force === 'true';
    if (!force && scannerCache && Date.now() - scannerCacheTime < SCANNER_TTL) {
      return res.json({ ...scannerCache, cached: true });
    }
    const settings = getSettings();
    const results = [];
    for (const symbol of settings.symbols) {
      try {
        // INTEGRATED: Pass prior CONFIRMED so Gemini judges the OPEN trade first (STILL VALID / INVALIDATED / EXPIRED)
        // instead of inventing a new zone 1800 away. signalEngine -> gemini.js -> PRIOR_CONFIRMED in prompt.
        const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null });
        // INTEGRATED: Never lose CONFIRMED to WAITING
        const decided = applyConfirmedMemory(symbol, decidedRaw);
        results.push(decided);
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        // INTEGRATED: On error, fall back to last CONFIRMED if still valid, else TESTING hold
        const prev = lastConfirmed.get(symbol);
        if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
          results.push({ ...prev.signal, currentPrice: livePrices.get(symbol), price: livePrices.get(symbol), _staleConfirmed: true });
        } else {
          results.push({ symbol, status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, live: false, source: 'gemini-failed-hold', alertType: 'NO ALERT' });
        }
      }
      await new Promise(r => setTimeout(r, 500));
    }
    const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
    results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0) || (b.rr || 0) - (a.rr || 0));
    const payload = { data: results, source: 'gemini-decider', timestamp: Date.now(), cached: false };
    scannerCache = payload;
    scannerCacheTime = Date.now();
    res.json(payload);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const sym = req.params.symbol.toUpperCase();
    // INTEGRATED: Same prior wiring for single-symbol endpoint
    const signalRaw = await generateSignal(sym, '1H', { priorConfirmed: lastConfirmed.get(sym)?.signal || null });
    const signal = applyConfirmedMemory(sym, signalRaw);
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
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      direction: 'Bullish', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score20: 16, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A',
      reason: 'Sample: Trend + BOS + OB + Displacement + Sweep Reversal.',
      activeZone: { id: 'SAMPLE', name: 'Sample OB' },
      id: `SAMPLE-${Date.now()}`,
    };
    const alert = await checkAndAlert(sampleEngine, true);
    res.json({ ok: !!alert?.telegramOk, message: alert?.telegramOk ? 'Sample sent to Telegram' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check logs - token/chatId missing or bot not started'), alert });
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

async function runEngineFor(symbol, tf = '1H') {
  try {
    // INTEGRATED: Same prior wiring for background / tick engine — this is the path that actually fires Telegram + History
    const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null });
    const decided = applyConfirmedMemory(symbol, decidedRaw);
    const candles = await getCandles(symbol, tf, 100);
    // INTEGRATED FIX: Was addTrade() on EVERY scan while CONFIRMED = duplicates in History.
    // Now: only save if it's a NEW confirmed (not the stale one we are re-serving) and no open trade with same symbol+entry.
    if (decided.status === 'CONFIRMED' && decided.entry && !decided._staleConfirmed) {
      // INTEGRATED: score20 must be saved, not validatedScore (/16). addTrade in history.js must also map it — see history route fix below.
      addTrade({ ...decided, score20: decided.score20 ?? 0, score: { total: decided.score20 ?? 0, grade: decided.grade || 'C', label: decided.finalDecision || '' }, id: `${symbol}-${decided.entry}-${Date.now()}` });
    }
    const alert = await checkAndAlert(decided);
    if (alert) globalThis.__broadcastAlert(alert);
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null });
    for (const c of clients) if (c.ws.readyState === 1 && c.symbol === symbol) c.ws.send(payload);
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
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 900000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini 3.5 Flash Lite`);
  startTwelveDataWS();
});
