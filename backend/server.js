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
import { generateSignal } from './services/signalEngine.js';
import { renderChartImage } from './services/chartImage.js';
// ✅ FIX: saveAlert imported — sample was never explicitly saved, so history could drop it
import { saveConfirmed, loadConfirmed, clearConfirmed, loadAlerts, saveScanner, loadScanner, saveAlert } from './services/persist.js';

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
app.options(/.*/, cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.get('/', (req, res) => res.json({ status: 'ok', service: 'smc-backend', time: new Date().toISOString() }));
app.get('/health', (req, res) => {
  try { res.json({ status: 'ok', model: 'gemini-multi-fallback', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }); }
  catch { res.json({ status: 'ok', model: 'gemini-multi-fallback', time: new Date().toISOString() }); }
});
app.get('/api/health', (req, res) => {
  try { res.json({ status: 'ok', model: 'gemini-multi-fallback', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }); }
  catch { res.json({ status: 'ok', model: 'gemini-multi-fallback', time: new Date().toISOString() }); }
});

function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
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
    if (d.brokerPrice && live) d.priceGap = Math.abs(Number(d.brokerPrice) - Number(live));
  }
  return d;
}
const brokerPrices = new Map();
// ✅ INTEGRATED: YOUR ORIGINALS FIRST — NEVER REMOVED
// 3.5-lite / 3.6 / 3.8 tried first. 2.5 / 2.0 / 1.5 are ONLY fallback if all 3 originals are 503.
// BEFORE in this file: 2.5 was first, 3.8 was missing entirely.
const ASK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'gemini-1.5-flash-8b',
];
async function askGemini(systemPrompt, userPrompt, purpose = 'signals') {
  const key = keyFor(purpose);
  if (!key) throw new Error(`GEMINI key missing for ${purpose}`);
  const errors = [];
  for (const model of ASK_MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const supportsThinking = !String(model).toLowerCase().includes('3.8') && !String(model).toLowerCase().includes('1.5') && !String(model).toLowerCase().includes('2.0');
        const buildBody = (withThinking) => ({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: withThinking
            ? { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'MINIMAL' } }
            : { responseMimeType: 'application/json' },
        });
        let res = await fetch(`${url}?key=${key}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildBody(supportsThinking)),
        });
        if (!res.ok) {
          const errText = (await res.text()).slice(0, 300);
          const isThinkingErr = errText.toLowerCase().includes('thinking level') || errText.toLowerCase().includes('thinkingconfig');
          if (isThinkingErr && supportsThinking) {
            res = await fetch(`${url}?key=${key}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(buildBody(false)),
            });
            if (!res.ok) throw new Error(`Gemini ${res.status} [${model}]: ${(await res.text()).slice(0, 300)}`);
          } else {
            throw new Error(`Gemini ${res.status} [${model}]: ${errText}`);
          }
        }
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error(`No text [${model}]`);
        return { text, model };
      } catch (e) {
        errors.push(e.message);
        console.log(`Ask-Gemini [${purpose}] ${model} attempt ${attempt + 1} failed: ${e.message.slice(0, 150)}`);
        const isRetryable = e.message.includes('503') || e.message.includes('429') || e.message.includes('500');
        if (!isRetryable) break;
        if (attempt < 2) await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
      }
    }
  }
  throw new Error(`All Ask-Gemini models failed [${purpose}]: ${errors.join(' | ')}`);
}
const livePrices = new Map();
const livePriceSources = new Map();
const lastTickRun = new Map();
const TICK_THROTTLE = 120000;
let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_TTL = 300000;
const lastConfirmed = new Map();
const CONFIRMED_TTL_MS = 4 * 60 * 60 * 1000;
function isStillValidConfirmed(prev, currentPrice) {
  if (!prev || !currentPrice) return false;
  if (Date.now() - prev.at > CONFIRMED_TTL_MS) return false;
  const s = prev.signal;
  if (!s?.entry || !s?.sl || !s?.tp1) return false;
  const chk = stillValidCheck(s, currentPrice);
  if (!chk.valid) return false;
  const lo = Math.min(s.sl, s.tp1), hi = Math.max(s.sl, s.tp1);
  if (currentPrice < lo || currentPrice > hi) return false;
  if (s.invalidation && typeof s.invalidation === 'number') {
    const side = toSide(s.side || s.direction || '');
    if (side === 'SELL' && currentPrice > s.invalidation) return false;
    if (side === 'BUY' && currentPrice < s.invalidation) return false;
  }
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
    try { await saveConfirmed(symbol, decided); } catch {}
    return decided;
  }
  let prev = lastConfirmed.get(symbol);
  if (!prev) {
    try {
      const saved = await loadConfirmed(symbol);
      if (saved) { prev = saved; lastConfirmed.set(symbol, prev); console.log(`♻️ Restored CONFIRMED ${symbol} from Upstash`); }
    } catch {}
  }
  if (prev && isStillValidConfirmed(prev, decided?.currentPrice ?? decided?.price)) {
    const merged = { ...normalizeSide({ ...prev.signal }), currentPrice: decided.currentPrice ?? decided.price, price: decided.price ?? decided.currentPrice, timestamp: decided.timestamp || new Date().toISOString(), _staleConfirmed: true, _isReconfirm: true, _liveStatus: decided.validatedStatus || decided.status };
    if (brokerPrices.get(symbol)) merged.brokerPrice = brokerPrices.get(symbol);
    return normalizeSide(merged);
  }
  if (prev) {
    const chk = stillValidCheck(prev.signal, decided?.currentPrice ?? decided?.price);
    console.log(`⏰ CONFIRMED expired ${symbol}: ${chk.reason}`);
    lastConfirmed.delete(symbol); try { await clearConfirmed(symbol); } catch {}
  }
  return decided;
}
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
  const appPrice = livePrices.get(sym);
  const gap = appPrice ? Math.abs(price - appPrice) : null;
  res.json({ symbol: sym, brokerPrice: price, appPrice: appPrice ?? null, priceSource: livePriceSources.get(sym) || null, gap, gapPct: appPrice ? (gap / appPrice * 100) : null });
});
app.get('/api/broker-price/:symbol', (req, res) => {
  const sym = normalizeSymbol(req.params.symbol);
  const broker = brokerPrices.get(sym) ?? null;
  const appPrice = livePrices.get(sym) ?? null;
  res.json({ symbol: sym, brokerPrice: broker, appPrice, priceSource: livePriceSources.get(sym) || null, gap: broker && appPrice ? Math.abs(broker - appPrice) : null });
});
app.post('/api/ask-gemini', async (req, res) => {
  try {
    const { symbol = '', question = '', trade = {}, context = '' } = req.body || {};
    const sym = normalizeSymbol(symbol);
    const live = livePrices.get(sym) ?? trade.currentPrice ?? trade.price ?? null;
    const broker = brokerPrices.get(sym) ?? trade.brokerPrice ?? null;
    const systemPrompt = `You are a disciplined trade-management assistant. Answer ONLY from the trade data given. Never invent price, never invent a new entry/SL/TP unless asked. If the trade is invalid, say so. Keep it short, institutional, actionable.`;
    const userPrompt = `Symbol: ${sym}\nQuestion: ${question}\nTrade: ${JSON.stringify(trade)}\nLive price (App): ${live}\nBroker price (MT5): ${broker}\nGap: ${broker && live ? Math.abs(broker - live).toFixed(2) : 'unknown'}\nExtra context: ${context}\n\nReturn STRICT JSON ONLY: { "answer": "2-4 sentences", "action": "HOLD | MOVE_TO_BE | TAKE_PARTIAL | CLOSE | WAIT", "reason": "1 sentence", "newSL": number|null }`;
    const { text, model } = await askGemini(systemPrompt, userPrompt, 'signals');
    const clean = String(text).replace(/```json|```/g, '').trim();
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('Ask-Gemini returned no JSON');
    const parsed = JSON.parse(clean.slice(start, end + 1).replace(/,(\s*[}\]])/g, '$1'));
    res.json({ ...parsed, model, source: 'ask-gemini-multi' });
  } catch (e) { console.error('Ask-Gemini error:', e.message); res.status(500).json({ error: e.message }); }
});
app.get('/api/alerts/history', async (req, res) => {
  try {
    const alerts = await loadAlerts(50);
    res.json({ data: alerts.map(normalizeSide), count: alerts.length, source: 'upstash' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/scanner/last', async (req, res) => {
  try {
    const cached = await loadScanner();
    if (!cached) return res.json({ data: [], cached: false, empty: true });
    if (cached.data) cached.data = cached.data.map(normalizeSide);
    res.json({ ...cached, cached: true, source: 'upstash' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/signals', async (req, res) => {
  try {
    const rows = scannerCache?.data || [];
    const printed = rows.filter(r => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry).map(normalizeSide);
    for (const [sym, entry] of lastConfirmed.entries()) {
      const s = normalizeSymbol(sym);
      if (!printed.find(p => normalizeSymbol(p.symbol) === s) && entry?.signal?.entry && isStillValidConfirmed(entry, livePrices.get(s))) {
        printed.push(normalizeSide({ ...entry.signal, _fromPersisted: true }));
      }
    }
    res.json({ data: printed, count: printed.length, source: 'printed-signals', timestamp: Date.now() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/scanner', async (req, res) => {
  try {
    const force = req.query.force === 'true';
    if (!force && scannerCache && Date.now() - scannerCacheTime < SCANNER_TTL) return res.json({ ...scannerCache, cached: true });
    if (!force) {
      try {
        const persisted = await loadScanner();
        if (persisted) { persisted.data = (persisted.data || []).map(normalizeSide); scannerCache = persisted; scannerCacheTime = persisted.timestamp || Date.now(); return res.json({ ...persisted, cached: true, source: 'upstash' }); }
      } catch {}
    }
    const settings = await getSettings();
    const results = [];
    for (const rawSymbol of settings.symbols) {
      const symbol = normalizeSymbol(rawSymbol);
      try {
        const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null, livePrice: livePrices.get(symbol), brokerPrice: brokerPrices.get(symbol) || null });
        const decided = await applyConfirmedMemory(symbol, normalizeSide(decidedRaw));
        results.push(decided);
        try { await sendTradeAlert({ ...decided, livePrice: livePrices.get(symbol) ?? decided.currentPrice, currentPrice: livePrices.get(symbol) ?? decided.currentPrice, price: livePrices.get(symbol) ?? decided.price, brokerPrice: brokerPrices.get(symbol) || null }); } catch (e) { console.error('[Telegram] scanner trade alert failed:', e.message); }
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        const prev = lastConfirmed.get(symbol);
        if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
          results.push({ ...normalizeSide({ ...prev.signal }), currentPrice: livePrices.get(symbol), price: livePrices.get(symbol), _staleConfirmed: true, _isReconfirm: true });
        } else {
          results.push({ symbol, side: null, direction: null, bias: 'Neutral', status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, live: false, source: 'gemini-failed-hold', alertType: 'NO ALERT', probability: 35 });
        }
      }
      await new Promise(r => setTimeout(r, 500));
    }
    const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
    results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0) || (b.rr || 0) - (a.rr || 0));
    const payload = { data: results, source: 'gemini-decider', timestamp: Date.now(), cached: false };
    scannerCache = payload; scannerCacheTime = Date.now();
    try { await saveScanner(payload); } catch {}
    res.json(payload);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const sym = normalizeSymbol(req.params.symbol);
    const brokerPrice = req.query.brokerPrice ? Number(req.query.brokerPrice) : (brokerPrices.get(sym) || null);
    if (brokerPrice) brokerPrices.set(sym, brokerPrice);
    const signalRaw = await generateSignal(sym, '1H', { priorConfirmed: lastConfirmed.get(sym)?.signal || null, livePrice: livePrices.get(sym), brokerPrice });
    const signal = await applyConfirmedMemory(sym, normalizeSide({ ...signalRaw, brokerPrice: brokerPrice || signalRaw.brokerPrice || null }));
    try { await sendTradeAlert({ ...signal, livePrice: livePrices.get(sym) ?? signal.currentPrice, currentPrice: livePrices.get(sym) ?? signal.currentPrice, price: livePrices.get(sym) ?? signal.price, brokerPrice: brokerPrice || null }); } catch (e) { console.error('[Telegram] single-signal trade alert failed:', e.message); }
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
    const priceSource = livePriceSources.get(symbol) || 'OANDA';
    const entryLines = confirmed?.entry ? {
      entry: confirmed.entry,
      sl: confirmed.sl,
      tp1: confirmed.tp1,
      tp2: confirmed.tp2,
      side: confirmed.side || confirmed.direction,
      entryZone: confirmed.entryZone || confirmed.activeZone || null,
      priceSource,
    } : null;
    const img = renderChartImage({ candles, zones: engine.orderBlocks || [], srZones: engine.srZonesHTF || engine.srZones || [], symbol, tf, livePrice: live ?? engine.price ?? null, entryLines });
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'no-cache, no-store, must-revalidate'); res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// ✅ FIXED: Sample now SHOWS in Alert History + sends only ONE Telegram (not two)
// BEFORE: checkAndAlert() sent Telegram #1, then sendTradeAlert() sent Telegram #2 (duplicate),
// and sample had no aiExplanation / livePrice / currentPrice, so pickReason + saveAlert got a half-empty object.
app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleReason = 'Sample: Trend + BOS + OB + Displacement + Sweep Reversal. Price tested bullish demand zone and confirmed continuation with strong 30M close.';
    const sampleEngine = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      side: 'BUY', direction: 'BUY', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, livePrice: 97350, currentPrice: 97350,
      entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score20: 16, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A',
      // ✅ FIX: aiExplanation + reasoningFor set — telegram.js pickReason() now finds Gemini-style reason, not empty
      reason: sampleReason, aiExplanation: sampleReason, reasoningFor: sampleReason,
      alertReason: sampleReason,
      activeZone: { id: 'SAMPLE', name: 'Sample OB', low: 97200, high: 97500 },
      entryZone: { low: 97200, high: 97500, mid: 97350 },
      probability: 62, id: `SAMPLE-${Date.now()}`, isSample: true, confirmedAt: new Date().toISOString(),
    };
    // checkAndAlert(force=true) already sends Telegram AND saveAlert()s internally.
    // Do NOT call sendTradeAlert() after it — that was the duplicate Telegram.
    const alert = await checkAndAlert(sampleEngine, true);
    // ✅ FIX: Explicit save as backup — if persist.js dedupes / drops the internal save,
    // this guarantees the sample appears in /api/alerts/history.
    // isSample: true so frontend can show 🧪 SAMPLE tag and you never confuse it with live.
    try {
      await saveAlert({
        ...alert,
        ...sampleEngine,
        type: 'alert',
        alertType: 'BUY SIGNAL',
        validatedStatus: 'CONFIRMED',
        status: 'CONFIRMED',
        alertReason: sampleReason,
        aiExplanation: sampleReason,
        message: alert?.message || '',
        time: new Date().toISOString(),
        telegramOk: !!(alert?.telegramOk),
        telegramError: alert?.telegramError || null,
        isSample: true,
      });
    } catch (e) { console.error('Sample saveAlert backup failed:', e.message); }
    // ✅ FIX: Broadcast so Alert History UI updates without refresh
    try { if (alert) globalThis.__broadcastAlert?.(alert); } catch {}
    res.json({ ok: !!(alert?.telegramOk), message: (alert?.telegramOk) ? 'Sample sent to Telegram + saved to Alert History' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check logs - token/chatId missing or bot not started'), alert, tradeAlertSent: !!(alert?.telegramOk), isSample: true });
  } catch (e) { console.error('Test-setup error:', e.message); res.json({ ok: false, error: e.message }); }
});
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();
wss.on('connection', (ws) => {
  const client = { ws, symbols: new Set(['XAUUSD']), tf: '15m' };
  client.symbol = 'XAUUSD';
  clients.add(client);
  ws.on('message', (msg) => {
    try {
      const d = JSON.parse(msg.toString());
      if (d.type === 'subscribe') {
        const sym = normalizeSymbol(d.symbol);
        client.symbols.add(sym);
        client.symbol = sym;
        client.tf = d.tf || '15m';
        if (d.brokerPrice) brokerPrices.set(sym, Number(d.brokerPrice));
        const p = livePrices.get(sym);
        if (p != null) {
          try { ws.send(JSON.stringify({ type: 'price', symbol: sym, price: p, priceSource: livePriceSources.get(sym) || null, time: Date.now() })); } catch {}
        }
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
  try {
    symbol = normalizeSymbol(symbol);
    const live = livePrices.get(symbol);
    const brokerPrice = brokerPrices.get(symbol) || null;
    const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null, livePrice: live, brokerPrice });
    const decided = await applyConfirmedMemory(symbol, normalizeSide({ ...decidedRaw, brokerPrice: brokerPrice || decidedRaw.brokerPrice || null }));
    decided.currentPrice = live ?? decided.currentPrice ?? decided.price;
    decided.price = decided.currentPrice;
    const candles = await getCandles(symbol, tf, 100);
    if (decided.status === 'CONFIRMED' && decided.entry && !decided._staleConfirmed) {
      await addTrade({ ...decided, score20: decided.score20 ?? 0, score: { total: decided.score20 ?? 0, grade: decided.grade || 'C', label: decided.finalDecision || '' }, id: `${symbol}-${decided.entry}-${Date.now()}` });
    }
    const alert = await checkAndAlert({ ...decided, livePrice: live ?? decided.currentPrice, currentPrice: live ?? decided.currentPrice, price: live ?? decided.price, brokerPrice });
    if (alert) globalThis.__broadcastAlert(alert);
    try { await sendTradeAlert({ ...decided, livePrice: live ?? decided.currentPrice, currentPrice: live ?? decided.currentPrice, price: live ?? decided.price, brokerPrice }); } catch (e) { console.error('[Telegram] trade alert failed:', e.message); }
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, probability: decided.probability, entryZone: decided.entryZone, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null, priceSource: livePriceSources.get(symbol) || null });
    for (const c of clients) {
      if (c.ws.readyState === 1 && (!c.symbols || c.symbols.has(symbol))) c.ws.send(payload);
    }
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
  try {
    const settings = await getSettings();
    console.log('🔄 Background scan (Gemini-first):', settings.symbols.join(', '));
    for (const raw of settings.symbols) { await runEngineFor(normalizeSymbol(raw), '1H'); await new Promise(r => setTimeout(r, 2000)); }
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 900000);
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini split keys | Probability + EntryZone + Broker Gap | OANDA primary + Binance fallback (no Yahoo) + Entry on Chart`); startPriceWS(); });
(async () => {
  try {
    const settings = await getSettings();
    for (const raw of settings.symbols || []) {
      const sym = normalizeSymbol(raw);
      const saved = await loadConfirmed(sym);
      if (saved) { lastConfirmed.set(sym, normalizeSide(saved)); console.log(`♻️ Restored CONFIRMED ${sym} from Upstash @ ${saved.signal?.entry}`); }
    }
  } catch (e) { console.log('Upstash preload failed:', e.message); }
})();
