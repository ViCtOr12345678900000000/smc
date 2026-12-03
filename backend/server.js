// backend/server.js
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
import { checkAndAlert } from './services/alerts.js';
import { addTrade } from './services/history.js';
import { startPriceWS, onPriceTick } from './services/priceWS.js';
import { getSettings } from './services/settings.js';
import { generateSignal } from './services/signalEngine.js';
import { renderChartImage } from './services/chartImage.js';
import { saveConfirmed, loadConfirmed, clearConfirmed, loadAlerts, saveScanner, loadScanner } from './services/persist.js';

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
app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-3.5-flash-lite', time: new Date().toISOString() }));

// ===== SPLIT GEMINI KEYS =====
// scanner/chart = GEMINI_API_KEY_SCANNER, signals/decider = GEMINI_API_KEY_SIGNALS
// Falls back to old GEMINI_API_KEY so nothing breaks if only one is set.
function keyFor(purpose) {
  if (purpose === 'scanner') return process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (purpose === 'signals') return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  return process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}

// SINGLE RULE FOR DIRECTION — same rule as gemini.js / signalEngine.js / frontend
// side: BUY/SELL is the truth. direction is set to the same BUY/SELL so no file can flip it.
function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}
function normalizeSide(d) {
  if (!d || typeof d !== 'object') return d;
  const side = toSide(d.side || d.direction || d.finalDecision || d.bias || '');
  if (side) { d.side = side; d.direction = side; }
  return d;
}

const ASK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
async function askGemini(systemPrompt, userPrompt, purpose = 'signals') {
  const key = keyFor(purpose);
  if (!key) throw new Error(`GEMINI key missing for ${purpose}`);
  const errors = [];
  for (const model of ASK_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const supportsThinking = !String(model).toLowerCase().includes('3.8');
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
      console.log(`Ask-Gemini [${purpose}] ${model} failed: ${e.message.slice(0, 150)}`);
      continue;
    }
  }
  throw new Error(`All Ask-Gemini models failed [${purpose}]: ${errors.join(' | ')}`);
}

const livePrices = new Map();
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
  const lo = Math.min(s.sl, s.tp1), hi = Math.max(s.sl, s.tp1);
  if (currentPrice < lo || currentPrice > hi) return false;
  if (s.invalidation && typeof s.invalidation === 'number') {
    const side = toSide(s.side || s.direction || '');
    if (side === 'SELL' && currentPrice > s.invalidation) return false;
    if (side === 'BUY' && currentPrice < s.invalidation) return false;
  }
  return true;
}
// INVARIANT: only a PRINTED signal can become CONFIRMED. No other code path creates CONFIRMED.
async function applyConfirmedMemory(symbol, decided) {
  normalizeSide(decided);
  if (decided?.validatedStatus === 'CONFIRMED' && decided.entry) {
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
    return { ...normalizeSide({ ...prev.signal }), currentPrice: decided.currentPrice ?? decided.price, price: decided.price ?? decided.currentPrice, timestamp: decided.timestamp || new Date().toISOString(), _staleConfirmed: true, _liveStatus: decided.validatedStatus || decided.status };
  }
  if (prev) { lastConfirmed.delete(symbol); try { await clearConfirmed(symbol); } catch {} }
  return decided;
}

app.use('/api/optimization', optimizationRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backtest', backtestRouter);
app.use('/api/history', historyRouter);
app.use('/api/settings', settingsRouter);
app.use(tradeReviewRouter);

app.post('/api/ask-gemini', async (req, res) => {
  try {
    const { symbol = '', question = '', trade = {}, context = '' } = req.body || {};
    const live = livePrices.get(String(symbol).toUpperCase()) ?? trade.currentPrice ?? trade.price ?? null;
    const systemPrompt = `You are a disciplined trade-management assistant. Answer ONLY from the trade data given. Never invent price, never invent a new entry/SL/TP unless asked. If the trade is invalid, say so. Keep it short, institutional, actionable.`;
    const userPrompt = `Symbol: ${symbol}\nQuestion: ${question}\nTrade: ${JSON.stringify(trade)}\nLive price: ${live}\nExtra context: ${context}\n\nReturn STRICT JSON ONLY: { "answer": "2-4 sentences", "action": "HOLD | MOVE_TO_BE | TAKE_PARTIAL | CLOSE | WAIT", "reason": "1 sentence", "newSL": number|null }`;
    const { text, model } = await askGemini(systemPrompt, userPrompt, 'signals');
    const clean = String(text).replace(/```json|```/g, '').trim();
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('Ask-Gemini returned no JSON');
    const parsed = JSON.parse(clean.slice(start, end + 1).replace(/,(\s*[}\]])/g, '$1'));
    res.json({ ...parsed, model, source: 'ask-gemini-3x' });
  } catch (e) { console.error('Ask-Gemini error:', e.message); res.status(500).json({ error: e.message }); }
});

app.get('/api/alerts/history', async (req, res) => {
  try { const alerts = await loadAlerts(50); res.json({ data: alerts, count: alerts.length, source: 'upstash' }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/scanner/last', async (req, res) => {
  try {
    const cached = await loadScanner();
    if (!cached) return res.json({ data: [], cached: false, empty: true });
    if (cached.data) cached.data = cached.data.map(normalizeSide);
    res.json({ ...cached, cached: true, source: 'upstash' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== SINGLE SOURCE OF TRUTH FOR AI SIGNALS =====
// Frontend AI Signals panel reads ONLY this. Scanner + AI Signals can never diverge.
app.get('/api/signals', async (req, res) => {
  try {
    const rows = scannerCache?.data || [];
    const printed = rows.filter(r => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry).map(normalizeSide);
    for (const [sym, entry] of lastConfirmed.entries()) {
      if (!printed.find(p => p.symbol === sym) && entry?.signal?.entry && isStillValidConfirmed(entry, livePrices.get(sym))) {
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
    const settings = getSettings();
    const results = [];
    for (const symbol of settings.symbols) {
      try {
        const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null, livePrice: livePrices.get(symbol) });
        const decided = await applyConfirmedMemory(symbol, normalizeSide(decidedRaw));
        results.push(decided);
      } catch (e) {
        console.error(`Scanner ${symbol}:`, e.message);
        const prev = lastConfirmed.get(symbol);
        if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
          results.push({ ...normalizeSide({ ...prev.signal }), currentPrice: livePrices.get(symbol), price: livePrices.get(symbol), _staleConfirmed: true });
        } else {
          results.push({ symbol, side: null, direction: null, bias: 'Neutral', status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, score: { total: 0, label: 'Hold' }, grade: 'C', reason: e.message, live: false, source: 'gemini-failed-hold', alertType: 'NO ALERT' });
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
    const sym = req.params.symbol.toUpperCase();
    const signalRaw = await generateSignal(sym, '1H', { priorConfirmed: lastConfirmed.get(sym)?.signal || null, livePrice: livePrices.get(sym) });
    const signal = await applyConfirmedMemory(sym, normalizeSide(signalRaw));
    res.json(signal);
  } catch (e) { console.error('Signal error:', e.message); res.status(500).json({ error: e.message }); }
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
    const img = renderChartImage({ candles, zones: engine.orderBlocks || [], srZones: engine.srZonesHTF || engine.srZones || [], symbol, tf, livePrice: live ?? engine.price ?? null });
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'no-cache, no-store, must-revalidate'); res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleEngine = { symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED', side: 'BUY', direction: 'BUY', bias: 'Bullish', alertType: 'BUY SIGNAL', price: 97350, entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1, score20: 16, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A', reason: 'Sample: Trend + BOS + OB + Displacement + Sweep Reversal.', activeZone: { id: 'SAMPLE', name: 'Sample OB' }, id: `SAMPLE-${Date.now()}` };
    const alert = await checkAndAlert(sampleEngine, true);
    res.json({ ok: !!alert?.telegramOk, message: alert?.telegramOk ? 'Sample sent to Telegram' : 'Telegram NOT sent: ' + (alert?.telegramError || 'check logs - token/chatId missing or bot not started'), alert });
  } catch (e) { console.error('Test-setup error:', e.message); res.json({ ok: false, error: e.message }); }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();
wss.on('connection', (ws) => {
  const client = { ws, symbol: 'XAUUSD', tf: '15m' };
  clients.add(client);
  ws.on('message', (msg) => { try { const d = JSON.parse(msg.toString()); if (d.type === 'subscribe') { client.symbol = d.symbol; client.tf = d.tf || '15m'; } } catch {} });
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
    const live = livePrices.get(symbol);
    const decidedRaw = await generateSignal(symbol, '1H', { priorConfirmed: lastConfirmed.get(symbol)?.signal || null, livePrice: live });
    const decided = await applyConfirmedMemory(symbol, normalizeSide(decidedRaw));
    decided.currentPrice = live ?? decided.currentPrice ?? decided.price; decided.price = decided.currentPrice;
    const candles = await getCandles(symbol, tf, 100);
    if (decided.status === 'CONFIRMED' && decided.entry && !decided._staleConfirmed) {
      addTrade({ ...decided, score20: decided.score20 ?? 0, score: { total: decided.score20 ?? 0, grade: decided.grade || 'C', label: decided.finalDecision || '' }, id: `${symbol}-${decided.entry}-${Date.now()}` });
    }
    const alert = await checkAndAlert({ ...decided, livePrice: live ?? decided.currentPrice, currentPrice: live ?? decided.currentPrice, price: live ?? decided.price });
    if (alert) globalThis.__broadcastAlert(alert);
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null });
    for (const c of clients) if (c.ws.readyState === 1 && c.symbol === symbol) c.ws.send(payload);
  } catch (e) { console.error('Tick engine:', e.message); }
}
onPriceTick(async ({ symbol, price }) => {
  livePrices.set(symbol, price);
  const settings = getSettings();
  if (!settings.symbols.includes(symbol)) return;
  const now = Date.now(); const last = lastTickRun.get(symbol) || 0;
  if (now - last < TICK_THROTTLE) return;
  lastTickRun.set(symbol, now);
  await runEngineFor(symbol, '1H');
});
setInterval(async () => {
  try {
    const settings = getSettings();
    console.log('🔄 Background scan (Gemini-first):', settings.symbols.join(', '));
    for (const symbol of settings.symbols) { await runEngineFor(symbol, '1H'); await new Promise(r => setTimeout(r, 2000)); }
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 900000);
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Gemini split keys`); startPriceWS(); });
(async () => {
  try {
    const settings = getSettings();
    for (const sym of settings.symbols || []) {
      const saved = await loadConfirmed(sym);
      if (saved) { lastConfirmed.set(sym, normalizeSide(saved)); console.log(`♻️ Restored CONFIRMED ${sym} from Upstash @ ${saved.signal?.entry}`); }
    }
  } catch (e) { console.log('Upstash preload failed:', e.message); }
})();
