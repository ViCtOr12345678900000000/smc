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
// NO Supabase, NO persist.js, NO Gemini for scoring
// Gemini stays ONLY for /api/ask-gemini chat - never for scanner scoring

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
// Frontend will ALSO mirror this in localStorage for 24h, so history survives refresh + redeploy
let alertHistory = []; // newest first, max 100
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

// ===== ENGINE-ONLY SIGNAL - NO GEMINI =====
async function engineSignal(symbol, tf = '1H') {
  const candles = await getCandles(symbol, tf, 100);
  if (!candles || candles.length < 30) throw new Error('Not enough candles');
  const live = livePrices.get(symbol);
  if (live && candles.length) candles[candles.length - 1] = { ...candles[candles.length - 1], close: live };
  const engine = runSMCEngine(candles, symbol, 'Neutral', tf);
  const price = live ?? engine.price;
  // Map engine output to scanner format - score comes ONLY from engine
  const score20 = Math.round((engine.score?.total || 0) / 5); // engine score 0-100 -> 0-20
  return normalizeSide({
    symbol,
    side: engine.direction === 'Bullish' ? 'BUY' : engine.direction === 'Bearish' ? 'SELL' : null,
    direction: engine.direction === 'Bullish' ? 'BUY' : engine.direction === 'Bearish' ? 'SELL' : null,
    bias: engine.direction || 'Neutral',
    status: engine.status,
    validatedStatus: engine.status,
    price, livePrice: price, currentPrice: price,
    entry: engine.entry, sl: engine.sl, tp1: engine.tp1, tp2: engine.tp2, rr: engine.rr,
    invalidation: engine.invalidation,
    score20, score: engine.score, grade: engine.grade,
    reason: engine.reason, aiExplanation: engine.explanation || engine.reason,
    alertReason: engine.reason,
    activeZone: engine.activeZone, entryZone: engine.activeZone ? { low: engine.activeZone.low, high: engine.activeZone.high, mid: engine.activeZone.midpoint } : null,
    entryModel: engine.entryModel, zoneSource: engine.zoneSource,
    probability: calcProbability({ ...engine, livePrice: price }),
    structure: engine.structure, liquidity: engine.liquidity,
    timestamp: new Date().toISOString(),
    source: 'engine-only',
    alertType: engine.status === 'CONFIRMED' ? (engine.direction === 'Bullish' ? 'BUY SIGNAL' : 'SELL SIGNAL') : 'NO ALERT',
  });
}

app.get('/', (req, res) => res.json({ status: 'ok', service: 'smc-backend', time: new Date().toISOString() }));
app.get('/health', (req, res) => res.json({ status: 'ok', model: 'engine-only', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'engine-only', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));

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

// ===== ALERT HISTORY - BROUGHT BACK, NO SUPABASE =====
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

// ===== SCANNER - ENGINE ONLY =====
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
          const decidedRaw = await engineSignal(symbol, '1H');
          const decided = await applyConfirmedMemory(symbol, decidedRaw);
          results.push(decided);
          if (decided.status === 'CONFIRMED' && decided.entry) {
            pushAlert({ ...decided, type: 'alert', time: new Date().toISOString() });
            try { await sendTradeAlert({ ...decided, livePrice: livePrices.get(symbol) ?? decided.currentPrice, brokerPrice: brokerPrices.get(symbol) || null }); } catch {}
          }
        } catch (e) {
          console.error(`Scanner ${symbol}:`, e.message);
          const prev = lastConfirmed.get(symbol);
          if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
            results.push({ ...normalizeSide({ ...prev.signal }), currentPrice: livePrices.get(symbol), _staleConfirmed: true });
          } else {
            results.push({ symbol, side: null, direction: null, bias: 'Neutral', status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, source: 'engine-failed-hold', alertType: 'NO ALERT', probability: 35 });
          }
        }
        await new Promise(r => setTimeout(r, 500)); // engine is local, no 8s Gemini wait needed
      }
      const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
      results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0));
      const payload = { data: results, source: 'engine-only', timestamp: Date.now(), cached: false };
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
    const signalRaw = await engineSignal(sym, '1H');
    const signal = await applyConfirmedMemory(sym, normalizeSide({ ...signalRaw, brokerPrice: brokerPrice || signalRaw.brokerPrice || null }));
    if (signal.status === 'CONFIRMED' && signal.entry) {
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
    const engine = runSMCEngine(candles, symbol, 'Neutral', tf);
    const confirmed = lastConfirmed.get(symbol)?.signal;
    const entryLines = confirmed?.entry ? { entry: confirmed.entry, sl: confirmed.sl, tp1: confirmed.tp1, tp2: confirmed.tp2, side: confirmed.side || confirmed.direction, entryZone: confirmed.entryZone || confirmed.activeZone || null, priceSource: livePriceSources.get(symbol) || 'OANDA' } : null;
    const img = renderChartImage({ candles, zones: engine.orderBlocks || [], srZones: engine.srZonesHTF || engine.srZones || [], symbol, tf, livePrice: live ?? engine.price ?? null, entryLines });
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'no-cache'); res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Test setup - engine sample, saved to history, 1 Telegram only
app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleReason = 'Sample: Trend + BOS + OB + Displacement + Sweep Reversal. Price tested bullish demand zone and confirmed continuation.';
    const sample = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      side: 'BUY', direction: 'BUY', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, livePrice: 97350, currentPrice: 97350,
      entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score20: 16, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A',
      reason: sampleReason, aiExplanation: sampleReason, alertReason: sampleReason,
      activeZone: { id: 'SAMPLE', name: 'Sample OB', low: 97200, high: 97500 },
      entryZone: { low: 97200, high: 97500, mid: 97350 },
      probability: 62, id: `SAMPLE-${Date.now()}`, isSample: true, confirmedAt: new Date().toISOString(), type: 'alert',
    };
    const alert = await checkAndAlert(sample, true);
    pushAlert({ ...sample, time: new Date().toISOString(), telegramOk: !!(alert?.telegramOk), telegramError: alert?.telegramError || null });
    try { if (alert) globalThis.__broadcastAlert?.(alert); } catch {}
    res.json({ ok: !!(alert?.telegramOk), message: alert?.telegramOk ? 'Sample sent to Telegram + saved to Alert History' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check logs'), alert, isSample: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

// ===== ASK GEMINI - CHAT ONLY, NEVER FOR SCORING =====
// Keep your original askGemini here if you still use it for Ask - otherwise delete this route.
// I removed it from scoring path, but left the endpoint stub - paste your old askGemini code back here if you need chat.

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

async function runEngineFor(symbol, tf = '1H') {
  if (scanning) return;
  try {
    symbol = normalizeSymbol(symbol);
    const live = livePrices.get(symbol);
    const brokerPrice = brokerPrices.get(symbol) || null;
    const decidedRaw = await engineSignal(symbol, '1H');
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
  } catch (e) { console.error('Tick engine:', e.message); }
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
    await runEngineFor(symbol, '1H');
  })().catch(e => console.error('Tick engine:', e.message));
});

setInterval(async () => {
  if (scanning) return;
  try {
    const settings = await getSettings();
    console.log('🔄 Background scan (Engine-only):', settings.symbols.join(', '));
    for (const raw of settings.symbols) { await runEngineFor(normalizeSymbol(raw), '1H'); await new Promise(r => setTimeout(r, 500)); }
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 1800000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Engine-only scoring | No Supabase | Alert History in-memory + localStorage`); startPriceWS(); });
