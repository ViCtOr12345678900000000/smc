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
import tradeReviewRouter from './routes/tradeReview.js';
import { getCandles } from './services/marketData.js';
import { runSMCEngine } from './engine/index.js';
import { checkAndAlert, calcProbability, buildEntryZone, stillValidCheck, normalizeSymbol } from './services/alerts.js';
import { sendTradeAlert } from './services/telegram.js';
import { addTrade } from './services/history.js';
import { startPriceWS, onPriceTick, getPriceFeedHealth } from './services/priceWS.js';
import { getSettings } from './services/settings.js';
import { renderChartImage } from './services/chartImage.js';
import { generateSignal } from './services/signalEngine.js';
// GEMINI BOSS - Gemini analyzes + supplies zones + sends setups. Engine = data feed only.
// NO Supabase, NO persist.js. History = in-memory + frontend localStorage 24h.

const app = express();
const ALLOWED_ORIGINS = [
  'https://smc-gamma-ochre.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:3001',
];
app.use(cors({
  origin: (origin, cb) => cb(null, true),
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
}));
app.use(express.json({ limit: '10mb' }));

// ===== IN-MEMORY STORE - replaces Supabase =====
let alertHistory = [];
let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_TTL = 300000;
let scanning = false;
const lastConfirmed = new Map();
const CONFIRMED_TTL_MS = 4 * 60 * 60 * 1000;
const brokerPrices = new Map();
const livePrices = new Map();
const livePriceSources = new Map();
const lastTickRun = new Map();
const TICK_THROTTLE = 120000;

function pushAlert(alert) {
  if (!alert) return;
  alert.time = alert.time || new Date().toISOString();
  alert.id = alert.id || `${alert.symbol}-${Date.now()}`;
  // Dedupe same symbol+status+entry within 60s
  const top = alertHistory[0];
  if (top && top.symbol === alert.symbol && String(top.validatedStatus || top.status) === String(alert.validatedStatus || alert.status) && Number(top.entry ?? -1) === Number(alert.entry ?? -1)) return;
  alertHistory.unshift(alert);
  if (alertHistory.length > 100) alertHistory = alertHistory.slice(0, 100);
}

function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}
function normalizeSide(d) {
  if (!d || typeof d !== 'object') return d;
  if (d.symbol) d.symbol = normalizeSymbol(d.symbol);
  const side = toSide(d.side || d.direction || d.finalDecision || d.bias || '');
  if (side) { d.side = side; d.direction = side; }
  const live = d.livePrice ?? d.currentPrice ?? d.price;
  if (d.entry != null) {
    d.entryZone = buildEntryZone(d);
    d.probability = d.probability ?? calcProbability({ ...d, livePrice: live });
    d.distanceFromEntryPct = live ? (Math.abs(Number(live) - Number(d.entry)) / Number(live) * 100) : null;
  }
  return d;
}

function isStillValidConfirmed(prev, currentPrice) {
  if (!prev || !currentPrice) return false;
  if (Date.now() - prev.at > CONFIRMED_TTL_MS) return false;
  const s = prev.signal;
  if (!s?.entry || !s?.sl || !s?.tp1) return false;
  const chk = stillValidCheck(s, currentPrice);
  if (!chk.valid) return false;
  return true;
}

async function applyConfirmedMemory(symbol, decided) {
  symbol = normalizeSymbol(symbol);
  normalizeSide(decided);
  if (decided?.symbol) decided.symbol = symbol;
  if (decided?.brokerPrice == null && brokerPrices.get(symbol)) decided.brokerPrice = brokerPrices.get(symbol);
  if (decided?.validatedStatus === 'CONFIRMED' && decided.entry) {
    decided.confirmedAt = decided.confirmedAt || new Date().toISOString();
    lastConfirmed.set(symbol, { signal: decided, at: Date.now() });
    return decided;
  }
  let prev = lastConfirmed.get(symbol);
  if (prev && isStillValidConfirmed(prev, decided?.currentPrice ?? decided?.price)) {
    const merged = { ...normalizeSide({ ...prev.signal }), currentPrice: decided.currentPrice ?? decided.price, price: decided.price ?? decided.currentPrice, timestamp: decided.timestamp || new Date().toISOString(), _staleConfirmed: true, _isReconfirm: true, _liveStatus: decided.validatedStatus || decided.status };
    return normalizeSide(merged);
  }
  if (prev) lastConfirmed.delete(symbol);
  return decided;
}

// ===== GEMINI BOSS SIGNAL - Gemini runs the show =====
// Engine is data feed only inside signalEngine.js. Gemini supplies zones, entry/SL/TP, score, status.
// If Gemini is down -> TESTING waiting, NO engine trade.
async function geminiSignal(symbol, tf = '1H', purpose = 'scanner') {
  const live = livePrices.get(symbol);
  const priorConfirmed = lastConfirmed.get(normalizeSymbol(symbol))?.signal || null;
  const sig = await generateSignal(symbol, tf, {
    geminiPurpose: purpose,
    livePrice: live ?? undefined,
    priorConfirmed,
  });
  // Keep broker price + live price in sync
  const price = live ?? sig.price ?? sig.currentPrice;
  if (price) { sig.price = price; sig.currentPrice = price; sig.livePrice = price; }
  return normalizeSide(sig);
}

app.get('/', (req, res) => res.json({ status: 'ok', service: 'smc-backend', time: new Date().toISOString() }));
app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-boss', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-boss', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));

app.use('/api/optimization', optimizationRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/history', historyRouter);
app.use('/api/settings', settingsRouter);
app.use(tradeReviewRouter);

app.post('/api/broker-price', (req, res) => {
  const sym = normalizeSymbol(req.body?.symbol || req.query.symbol || '');
  const price = Number(req.body?.price ?? req.query.brokerPrice ?? req.query.price);
  if (!sym || !Number.isFinite(price)) return res.status(400).json({ error: 'symbol + price required' });
  brokerPrices.set(sym, price);
  res.json({ symbol: sym, brokerPrice: price, appPrice: livePrices.get(sym) ?? null });
});
app.get('/api/broker-price/:symbol', (req, res) => {
  const sym = normalizeSymbol(req.params.symbol);
  res.json({ symbol: sym, brokerPrice: brokerPrices.get(sym) ?? null, appPrice: livePrices.get(sym) ?? null });
});

// ===== ALERT HISTORY - NO SUPABASE =====
app.get('/api/alerts/history', (req, res) => {
  res.json({ data: alertHistory.map(normalizeSide), count: alertHistory.length, source: 'memory+localStorage' });
});
app.get('/api/scanner/last', (req, res) => {
  if (!scannerCache) return res.json({ data: [], cached: false, empty: true });
  res.json({ ...scannerCache, cached: true, source: 'memory' });
});
app.get('/api/signals', (req, res) => {
  const rows = scannerCache?.data || [];
  const printed = rows.filter(r => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry).map(normalizeSide);
  res.json({ data: printed, count: printed.length, source: 'printed-signals', timestamp: Date.now() });
});

// ===== SCANNER - GEMINI BOSS, sequential, 8s apart, SCANNER key =====
app.get('/api/scanner', async (req, res) => {
  try {
    const force = req.query.force === 'true';
    if (!force && scannerCache && Date.now() - scannerCacheTime < SCANNER_TTL) return res.json({ ...scannerCache, cached: true });
    if (scanning) return res.json({ ...scannerCache, cached: true, scanning: true });
    scanning = true;
    try {
      const settings = await getSettings();
      const results = [];
      for (const rawSymbol of settings.symbols) {
        const symbol = normalizeSymbol(rawSymbol);
        try {
          const decidedRaw = await geminiSignal(symbol, '1H', 'scanner');
          const decided = await applyConfirmedMemory(symbol, decidedRaw);
          results.push(decided);
          if (decided.status === 'CONFIRMED' && decided.entry && !decided._staleConfirmed) {
            pushAlert({ ...decided, type: 'alert', time: new Date().toISOString() });
            try { await sendTradeAlert({ ...decided, livePrice: livePrices.get(symbol) ?? decided.currentPrice, brokerPrice: brokerPrices.get(symbol) || null }); } catch {}
          }
        } catch (e) {
          console.error(`Scanner ${symbol}:`, e.message);
          const prev = lastConfirmed.get(symbol);
          if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
            results.push({ ...normalizeSide({ ...prev.signal }), currentPrice: livePrices.get(symbol), _staleConfirmed: true });
          } else {
            // Gemini down - waiting, NO engine trade
            results.push({ symbol, side: null, direction: null, bias: 'Neutral', status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Waiting Gemini' }, grade: 'C', reason: `Gemini down: ${e.message}. Waiting.`, source: 'gemini-down-waiting', alertType: 'NO ALERT', probability: 35, reactionZones: [], activeZone: null, zoneSource: 'GEMINI' });
          }
        }
        await new Promise(r => setTimeout(r, 8000)); // Gemini sequential - avoids 429
      }
      const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
      results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0));
      const payload = { data: results, source: 'gemini-boss', timestamp: Date.now(), cached: false };
      scannerCache = payload; scannerCacheTime = Date.now();
      res.json(payload);
    } finally { scanning = false; }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const sym = normalizeSymbol(req.params.symbol);
    const brokerPrice = req.query.brokerPrice ? Number(req.query.brokerPrice) : (brokerPrices.get(sym) || null);
    if (brokerPrice) brokerPrices.set(sym, brokerPrice);
    // Single signal = SIGNALS key
    const signalRaw = await geminiSignal(sym, '1H', 'signals');
    const signal = await applyConfirmedMemory(sym, normalizeSide({ ...signalRaw, brokerPrice: brokerPrice || signalRaw.brokerPrice || null }));
    if (signal.status === 'CONFIRMED' && signal.entry && !signal._staleConfirmed) {
      pushAlert({ ...signal, type: 'alert', time: new Date().toISOString() });
      try { await sendTradeAlert({ ...signal, livePrice: livePrices.get(sym) ?? signal.currentPrice, brokerPrice: brokerPrice || null }); } catch {}
    }
    res.json(signal);
  } catch (e) { console.error('Signal error:', e.message); res.status(500).json({ error: e.message }); }
});

app.get('/api/candles/:symbol', async (req, res) => {
  try {
    const { tf = '15m' } = req.query;
    const candles = await getCandles(normalizeSymbol(req.params.symbol), tf, 100);
    res.json(candles);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/chart/:symbol', async (req, res) => {
  try {
    const symbol = normalizeSymbol(req.params.symbol);
    const tf = req.query.tf || '1H';
    const candles = await getCandles(symbol, tf, 100);
    if (!candles.length) return res.status(404).send('No candles');
    const live = livePrices.get(symbol);
    if (live && candles.length) candles[candles.length - 1] = { ...candles[candles.length - 1], close: live };
    const engine = runSMCEngine(candles, symbol, 'Neutral', tf); // chart zones only, NOT for scoring
    const confirmed = lastConfirmed.get(symbol)?.signal;
    const entryLines = confirmed?.entry ? { entry: confirmed.entry, sl: confirmed.sl, tp1: confirmed.tp1, tp2: confirmed.tp2, side: confirmed.side || confirmed.direction, entryZone: confirmed.entryZone || confirmed.activeZone || null, priceSource: livePriceSources.get(symbol) || 'OANDA' } : null;
    const img = renderChartImage({ candles, zones: engine.orderBlocks || [], srZones: engine.srZonesHTF || engine.srZones || [], symbol, tf, livePrice: live ?? engine.price ?? null, entryLines });
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'no-cache'); res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Test setup - Gemini sample, saved to history, 1 Telegram only
app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleReason = 'Sample: Gemini analyzed trend + BOS + OB + Displacement + Sweep Reversal. Price tested Gemini supply zone and confirmed continuation.';
    const sample = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      side: 'BUY', direction: 'BUY', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, livePrice: 97350, currentPrice: 97350,
      entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score20: 16, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A',
      reason: sampleReason, aiExplanation: sampleReason, alertReason: sampleReason,
      activeZone: { id: 'SAMPLE', name: 'Sample OB (Gemini)', low: 97200, high: 97500 },
      entryZone: { low: 97200, high: 97500, mid: 97350 },
      probability: 62, id: `SAMPLE-${Date.now()}`, isSample: true, confirmedAt: new Date().toISOString(), type: 'alert', zoneSource: 'GEMINI', source: 'gemini-sample',
    };
    const alert = await checkAndAlert(sample, true);
    pushAlert({ ...sample, time: new Date().toISOString(), telegramOk: !!(alert?.telegramOk), telegramError: alert?.telegramError || null });
    try { if (alert) globalThis.__broadcastAlert?.(alert); } catch {}
    res.json({ ok: !!(alert?.telegramOk), message: alert?.telegramOk ? 'Sample sent to Telegram + saved to Alert History' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check logs'), alert, isSample: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

// ===== ASK GEMINI - CHAT ONLY, NEVER FOR SCORING =====
// Paste your old askGemini chat code here if you need chat. Scoring is now via signalEngine.js -> interpretWithGemini.

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();
wss.on('connection', (ws) => {
  const client = { ws, symbols: new Set(['XAUUSD']), tf: '15m', symbol: 'XAUUSD' };
  clients.add(client);
  ws.on('message', (msg) => {
    try {
      const d = JSON.parse(msg.toString());
      if (d.type === 'subscribe') {
        const sym = normalizeSymbol(d.symbol);
        client.symbols.add(sym); client.symbol = sym; client.tf = d.tf || '15m';
        if (d.brokerPrice) brokerPrices.set(sym, Number(d.brokerPrice));
        const p = livePrices.get(sym);
        if (p != null) ws.send(JSON.stringify({ type: 'price', symbol: sym, price: p, priceSource: livePriceSources.get(sym) || null, time: Date.now() }));
      }
    } catch {}
  });
  ws.on('close', () => clients.delete(client));
});
globalThis.__broadcastAlert = (msg) => {
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    if (msg.symbol && c.symbols && !c.symbols.has(normalizeSymbol(msg.symbol))) continue;
    try { c.ws.send(JSON.stringify(msg)); } catch {}
  }
};

async function runGeminiFor(symbol, tf = '1H') {
  if (scanning) return;
  try {
    symbol = normalizeSymbol(symbol);
    const live = livePrices.get(symbol);
    const brokerPrice = brokerPrices.get(symbol) || null;
    const decidedRaw = await geminiSignal(symbol, '1H', 'scanner');
    const decided = await applyConfirmedMemory(symbol, normalizeSide({ ...decidedRaw, brokerPrice: brokerPrice || decidedRaw.brokerPrice || null }));
    decided.currentPrice = live ?? decided.currentPrice ?? decided.price;
    decided.price = decided.currentPrice;
    const candles = await getCandles(symbol, tf, 100);
    if (decided.status === 'CONFIRMED' && decided.entry && !decided._staleConfirmed) {
      try { await addTrade({ ...decided, score20: decided.score20 ?? 0, score: { total: decided.score20 ?? 0, grade: decided.grade || 'C', label: '' }, id: `${symbol}-${decided.entry}-${Date.now()}` }); } catch {}
      pushAlert({ ...decided, type: 'alert', time: new Date().toISOString() });
    }
    const alert = await checkAndAlert({ ...decided, livePrice: live ?? decided.currentPrice, currentPrice: live ?? decided.currentPrice, price: live ?? decided.price, brokerPrice });
    if (alert) globalThis.__broadcastAlert(alert);
    try { await sendTradeAlert({ ...decided, livePrice: live ?? decided.currentPrice, brokerPrice }); } catch {}
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, probability: decided.probability, entryZone: decided.entryZone, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null, priceSource: livePriceSources.get(symbol) || null });
    for (const c of clients) if (c.ws.readyState === 1 && (!c.symbols || c.symbols.has(symbol))) c.ws.send(payload);
  } catch (e) { console.error('Tick Gemini:', e.message); }
}

onPriceTick(({ symbol, price, source }) => {
  symbol = normalizeSymbol(symbol);
  livePrices.set(symbol, price);
  if (source) livePriceSources.set(symbol, source);
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    if (c.symbols && !c.symbols.has(symbol)) continue;
    try { c.ws.send(JSON.stringify({ type: 'price', symbol, price, priceSource: source || null, time: Date.now() })); } catch {}
  }
  (async () => {
    const settings = await getSettings();
    if (!settings.symbols.map(normalizeSymbol).includes(symbol)) return;
    const now = Date.now();
    const last = lastTickRun.get(symbol) || 0;
    if (now - last < TICK_THROTTLE) return;
    lastTickRun.set(symbol, now);
    await runGeminiFor(symbol, '1H');
  })().catch(e => console.error('Tick Gemini:', e.message));
});

setInterval(async () => {
  if (scanning) return;
  try {
    const settings = await getSettings();
    console.log('🔄 Background scan (Gemini Boss):', settings.symbols.join(', '));
    for (const raw of settings.symbols) { await runGeminiFor(normalizeSymbol(raw), '1H'); await new Promise(r => setTimeout(r, 8000)); }
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 1800000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini Boss scoring | No Supabase | Alert History in-memory + localStorage`); startPriceWS(); });
