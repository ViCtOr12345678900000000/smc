import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import http from 'http';
import fs from 'fs';
import path from 'path';
import analysisRouter, { runBackgroundScannerTick } from './routes/analysis.js';
import backtestRouter from './routes/backtest.js';
import historyRouter from './routes/history.js';
import settingsRouter from './routes/settings.js';
import optimizationRouter from './routes/optimization.js';
import tradeReviewRouter from './routes/tradeReview.js';
import chatRouter from './routes/chat.js';
import { getCandles } from './services/marketData.js';
import { loadStoredCandles, saveStoredCandles } from './services/candlePersistence.js';
import * as EngineModule from './engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;
import { calcProbability, buildEntryZone, normalizeSymbol } from './services/alerts.js';
import { sendTradeAlert, sendTelegram } from './services/telegram.js';
import { createZoneTouchMonitor } from './services/zoneTouchAlerts.js';
import { createHybridLifecycleMonitor } from './services/hybridLifecycleMonitor.js';
import { addTrade } from './services/history.js';
import { startPriceWS, onPriceTick, getPriceFeedHealth } from './services/priceWS.js';
import { getSettings } from './services/settings.js';
import { renderChartImage } from './services/chartImage.js';
import { getSystemEvaluations } from './services/evaluations.js';
import { getDailyNews, getNewsSnapshot } from './services/news.js';
import { getLockdownState, isWeekendCryptoException, requireUnlocked } from './services/lockdown.js';
import { persistSet, loadServerAlertState, saveServerAlertState, loadScanner, isSupabaseConfigured } from './services/persist.js';
import { registerAnalyticsRuntimeReset } from './services/analyticsReset.js';
import { coalesceAnalysisRequest } from './services/analysisCoordinator.js';
import { getGeminiRuntimeStatus } from './services/geminiRuntimeStatus.js';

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
app.use(express.json({ limit: '20mb' }));

const DATA_DIR = process.env.DATA_DIR || process.cwd();
const ALERT_FILE = path.join(DATA_DIR, 'alertHistory.json');
function loadPersistedAlerts() {
  try {
    if (!fs.existsSync(ALERT_FILE)) return { history: [], lastStatus: {} };
    const j = JSON.parse(fs.readFileSync(ALERT_FILE, 'utf8'));
    return { history: Array.isArray(j.history) ? j.history : (Array.isArray(j) ? j : []), lastStatus: j.lastStatus || {} };
  } catch { return { history: [], lastStatus: {} }; }
}
let _persistTimer = null;
function persistAlerts() {
  if (_persistTimer) return;
  _persistTimer = setTimeout(async () => {
    _persistTimer = null;
    const state = { history: alertHistory.slice(0, 100), lastStatus: Object.fromEntries(lastStatus) };
    try {
      if (isSupabaseConfigured) await saveServerAlertState(state);
      else fs.writeFileSync(ALERT_FILE, JSON.stringify({ ...state, savedAt: new Date().toISOString() }));
    } catch (e) { console.error('[Alerts] Supabase persistence failed:', e.message); }
  }, 1000);
}


const _persisted = loadPersistedAlerts();
let alertHistory = _persisted.history || [];
const brokerPrices = new Map();
const livePrices = new Map();
const livePriceSources = new Map();


const lastStatus = new Map(Object.entries(_persisted.lastStatus || {}).map(([k, v]) => [k, typeof v === 'string' ? { status: v, entry: null, sl: null, at: 0 } : v]));
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const lastAlertAt = new Map();
const lastTelegramAt = new Map();

registerAnalyticsRuntimeReset(async () => {
  if (_persistTimer) { clearTimeout(_persistTimer); _persistTimer = null; }
  alertHistory = [];
  lastStatus.clear();
  lastAlertAt.clear();
  lastTelegramAt.clear();
  try { if (fs.existsSync(ALERT_FILE)) fs.unlinkSync(ALERT_FILE); } catch (error) { console.warn('[Analytics reset] Could not remove local alert file:', error.message); }
  if (isSupabaseConfigured) await saveServerAlertState({ history: [], lastStatus: {} });
});

function alertKeyFor(sym, status, entry, sl) {
  return `${sym}-${String(status || '').toUpperCase()}-${entry ?? ''}-${sl ?? ''}`;
}
function isHalfSignal(d) {
  if (!d) return true;
  if (d.isGeminiPending || d.geminiError) return true;
  const st = String(d.validatedStatus || d.status || '').toUpperCase();
  if (st !== 'CONFIRMED') return false;
  return d.entry == null || d.sl == null || d.tp1 == null || !Number.isFinite(Number(d.entry)) || !Number.isFinite(Number(d.sl)) || !Number.isFinite(Number(d.tp1));
}

function pushAlert(alert) {
  if (!alert) return;
  alert.time = alert.time || new Date().toISOString();
  alert.id = alert.id || `${alert.symbol}-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
  const top = alertHistory[0];
  if (top && top.symbol === alert.symbol && String(top.newStatus || top.validatedStatus || top.status) === String(alert.newStatus || alert.validatedStatus || alert.status) && Number(top.entry ?? -1) === Number(alert.entry ?? -1) && Number(top.sl ?? -1) === Number(alert.sl ?? -1) && Date.now() - new Date(top.time).getTime() < 60000) return;
  alertHistory.unshift(alert);
  if (alertHistory.length > 100) alertHistory = alertHistory.slice(0, 100);
  persistAlerts();
}

async function sendTelegramGuarded(decided, livePrice, brokerPrice) {
  const lock = await getLockdownState().catch(() => ({ locked: true, reasons: ['LOCKDOWN_CHECK_FAILED'] }));
  if (lock.locked && !isWeekendCryptoException(lock, decided?.symbol)) { console.log(`[Telegram] BLOCKED by lockdown: ${(lock.reasons || []).join(', ')}`); return null; }
  const st = String(decided?.validatedStatus || decided?.status || '').toUpperCase();
  if (!['CONFIRMED', 'TESTING', 'INVALIDATED'].includes(st)) return null;
  if (st === 'CONFIRMED' && isHalfSignal(decided)) {
    console.log(`[Telegram] BLOCKED half-signal ${decided.symbol} CONFIRMED but entry/sl/tp1 missing — not sending`);
    return null;
  }
  try {
    const settings = await getSettings();
    if (!settings.alertsEnabled) { console.log(`[Telegram] BLOCKED ${decided.symbol} — alertsEnabled OFF`); return null; }
    const toggle = st === 'CONFIRMED' ? 'alertOnConfirmed' : st === 'TESTING' ? 'alertOnTesting' : 'alertOnInvalidated';
    if (settings[toggle] === false) { console.log(`[Telegram] BLOCKED ${decided.symbol} ${st} — ${toggle} OFF`); return null; }
  } catch {}
  const key = alertKeyFor(normalizeSymbol(decided.symbol), st, decided.entry, decided.sl);
  const last = lastTelegramAt.get(key) || 0;
  if (Date.now() - last < ALERT_COOLDOWN_MS) {
    console.log(`[Telegram] COOLDOWN ${decided.symbol} ${st} @ ${decided.entry} — last sent ${Math.round((Date.now() - last) / 1000)}s ago`);
    return null;
  }
  const ok = await sendTradeAlert({ ...decided, livePrice: livePrice ?? decided.currentPrice, brokerPrice: brokerPrice ?? null });
  if (ok) lastTelegramAt.set(key, Date.now());
  else console.log(`[Telegram] Not sent ${decided.symbol} — sendTradeAlert returned false (blocked or failed), cooldown NOT burned`);
  return ok;
}

async function handleStatusChange(decided, livePrice, brokerPrice) {
  if (!decided?.symbol) return null;
  const sym = normalizeSymbol(decided.symbol);
  const newStatus = decided.validatedStatus || decided.status;
  const prev = lastStatus.get(sym);
  const oldStatus = prev?.status;

  if (isHalfSignal(decided)) {
    console.log(`[Alert] Half-signal downgraded ${sym} CONFIRMED -> TESTING (entry/sl/tp1 missing)`);
    decided = { ...decided, validatedStatus: 'TESTING', status: 'TESTING', alertType: 'NO ALERT' };
  }
  const finalStatus = decided.validatedStatus || decided.status;

  let settings = null;
  try { settings = await getSettings(); } catch {}
  const alertsEnabled = settings ? settings.alertsEnabled !== false : true;
  const allowedForStatus = (st) => {
    if (!alertsEnabled) return false;
    if (!settings) return true;
    if (st === 'CONFIRMED') return settings.alertOnConfirmed !== false;
    if (st === 'INVALIDATED') return settings.alertOnInvalidated !== false;
    if (st === 'TESTING') return settings.alertOnTesting === true;
    if (String(st).startsWith('PENDING_')) return settings.alertOnPending !== false;
    return true;
  };

  const isPending = String(finalStatus || '').toUpperCase().startsWith('PENDING_');
  if (isPending) {
    if (!allowedForStatus(finalStatus)) {
      console.log(`[Alert] PENDING ${sym} ${finalStatus} dropped — alertOnPending OFF / alerts OFF`);
      return null;
    }
    const pKey = `PENDING-${sym}-${finalStatus}`;
    if (Date.now() - (lastAlertAt.get(pKey) || 0) < ALERT_COOLDOWN_MS) return null;
    lastAlertAt.set(pKey, Date.now());
    // INTEGRATE ONLY — full text for Scanner + AlertBell. Same value, copied to all 4 fields they read. No truncation, no other change.
    const _fullReason = decided.reason || decided.alertReason || decided.aiExplanation || decided.reasoningFor || 'Wick touched level — waiting for 1H candle close to confirm';
    const pendingAlert = {
      ...decided,
      type: 'alert',
      prevStatus: oldStatus || 'FIRST_SEEN',
      newStatus: finalStatus,
      validatedStatus: finalStatus,
      status: finalStatus,
      alertType: decided.alertType || finalStatus,
      alertReason: _fullReason,
      reason: _fullReason,
      aiExplanation: _fullReason,
      reasoningFor: _fullReason,
      isPending: true,
      time: new Date().toISOString(),
      livePrice: livePrice ?? decided.currentPrice,
      brokerPrice: brokerPrice ?? null,
    };
    pushAlert(pendingAlert);
    try { globalThis.__broadcastAlert?.(pendingAlert); } catch {}
    return pendingAlert;
  }

  if (oldStatus) {
    const sameStatus = oldStatus === finalStatus;
    const sameEntry = Number(prev?.entry ?? -1) === Number(decided.entry ?? -1);
    const sameSL = Number(prev?.sl ?? -1) === Number(decided.sl ?? -1);
    if (sameStatus && sameEntry && sameSL) return null;
    if (sameStatus && (!sameEntry || !sameSL)) {
      const key = alertKeyFor(sym, finalStatus, decided.entry, decided.sl);
      const last = lastAlertAt.get(key) || 0;
      if (Date.now() - last < ALERT_COOLDOWN_MS) return null;
    }
  } else {
    if (finalStatus === 'WAITING' || finalStatus === 'NO_TRADE') {
      lastStatus.set(sym, { status: finalStatus, entry: decided.entry ?? null, sl: decided.sl ?? null, at: Date.now() });
      persistAlerts();
      return null;
    }
  }

  const key = alertKeyFor(sym, finalStatus, decided.entry, decided.sl);
  const last = lastAlertAt.get(key) || 0;
  if (Date.now() - last < ALERT_COOLDOWN_MS && oldStatus) return null;
  lastAlertAt.set(key, Date.now());

  if (!allowedForStatus(finalStatus)) {
    console.log(`[Alert] ${sym} ${finalStatus} dropped — toggle OFF / alerts OFF, lastStatus updated only`);
    lastStatus.set(sym, { status: finalStatus, entry: decided.entry ?? null, sl: decided.sl ?? null, at: Date.now() });
    persistAlerts();
    return null;
  }

  // INTEGRATE ONLY — full text for Scanner + AlertBell. Same value, copied to all 4 fields. No truncation, no other change.
  const _fullReason2 = decided.aiExplanation || decided.reasoningFor || decided.reason || decided.alertReason || decided.explanation || '';
  const alert = {
    ...decided,
    type: 'alert',
    prevStatus: oldStatus || 'FIRST_SEEN',
    newStatus: finalStatus,
    validatedStatus: finalStatus,
    status: finalStatus,
    alertType: decided.alertType || finalStatus,
    alertReason: _fullReason2 || decided.alertReason,
    reason: _fullReason2 || decided.reason,
    aiExplanation: _fullReason2 || decided.aiExplanation,
    reasoningFor: _fullReason2 || decided.reasoningFor,
    time: new Date().toISOString(),
    livePrice: livePrice ?? decided.currentPrice,
    brokerPrice: brokerPrice ?? null,
  };

  lastStatus.set(sym, { status: finalStatus, entry: decided.entry ?? null, sl: decided.sl ?? null, at: Date.now() });
  persistAlerts();
  pushAlert(alert);

  try { globalThis.__broadcastAlert?.(alert); } catch {}
  try { await sendTelegramGuarded(decided, livePrice ?? decided.currentPrice, brokerPrice ?? null); } catch (e) { console.log('Telegram send failed:', e.message); }

  if (finalStatus === 'CONFIRMED' && decided.entry && !decided._staleConfirmed && !decided.isGeminiPending && !decided.geminiError) {
    try { const scoreCandidates = [decided.score100, decided.score?.total, decided.scoreTotal, decided.validatedScore].map(Number).filter(Number.isFinite); const rawScore = scoreCandidates.find(v => v > 0) ?? scoreCandidates[0]; const score100 = rawScore != null ? Math.max(0, Math.min(100, Math.round(rawScore))) : null; await addTrade({ ...decided, ...(score100 == null ? {} : { score100, score: { ...(typeof decided.score === 'object' ? decided.score : {}), total: score100, max: 100, grade: decided.grade || decided.score?.grade || 'C' } }), id: `${sym}-${decided.entry}-${Date.now()}` }); } catch (e) { console.warn('[HISTORY] confirmed signal persistence failed:', e.message); }
  }
  return alert;
}

function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}
function directionFromSide(side) {
  if (side === 'BUY') return 'Bullish';
  if (side === 'SELL') return 'Bearish';
  return 'Neutral';
}
function normalizeSide(d) {
  if (!d || typeof d !== 'object') return d;
  if (d.symbol) d.symbol = normalizeSymbol(d.symbol);
  const side = toSide(d.side || d.direction || d.finalDecision || d.bias || '');
  if (side) { d.side = side; d.direction = directionFromSide(side); if (!d.bias) d.bias = d.direction; }
  const live = d.livePrice ?? d.currentPrice ?? d.price;
  if (d.entry != null) { d.entryZone = buildEntryZone(d); d.probability = d.probability ?? calcProbability({ ...d, livePrice: live }); d.distanceFromEntryPct = live ? (Math.abs(Number(live)-Number(d.entry))/Number(live)*100) : null; }
  return d;
}
app.get('/', (req, res) => res.json({ status: 'ok', service: 'smc-backend', time: new Date().toISOString() }));
app.get('/health', (req, res) => res.json({ status: 'ok', model: 'v7-independent-dual-system', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'v7-independent-dual-system', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));
app.get('/api/gemini/status', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(getGeminiRuntimeStatus()); });
app.get('/api/lockdown', async (req, res) => { try { res.set('Cache-Control', 'no-store'); res.json(await getLockdownState()); } catch (e) { res.status(503).json({ locked: true, canAnalyze: false, reasons: ['LOCKDOWN_CHECK_FAILED'], error: e.message }); } });

const KEEP_CANDLE_LIMIT = (limit) => Math.min(1000, Math.max(1, Number(limit) || 1000));

// Chart candle endpoint: serve the exact requested chart timeframe (15m / 30m / 1H / 2H / 4H).
// The previous frontend called this path, but no route was registered, so ChartPanel
// silently fell back to analysis.candles (normally 30m) for every selection.
app.get('/api/candles/:symbol', async (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol);
  const requestedTf = String(req.query.tf || '4h').trim().toLowerCase();
  const tfMap = { '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h' };
  const tf = tfMap[requestedTf];
  if (!symbol || !tf) return res.status(400).json({ error: 'Unsupported symbol or timeframe', allowedTimeframes: ['15m', '30m', '1H', '2H', '4H'] });
  const rawLimit = Number(req.query.limit ?? req.query.count ?? 1000);
  const limit = Number.isFinite(rawLimit) ? Math.max(50, Math.min(Math.floor(rawLimit), 1000)) : 1000;
  try {
    const sinceRaw = req.query.since;
    const isIncremental = sinceRaw != null && sinceRaw !== '';
    if (!isIncremental) {
      // Restore durable candles immediately on instrument/timeframe switches.
      const stored = await loadStoredCandles(symbol, tf, limit);
      if (stored?.length >= limit) {
        res.set('Cache-Control', 'no-store');
        res.json(stored);
        // Refresh from the market-data provider without delaying chart paint.
        void getCandles(symbol, tf, Math.max(limit, 1000)).then(async rows => {
          const saved = await saveStoredCandles(symbol, tf, rows);
          if (!saved) console.warn(`[CandleStore] Background refresh did not persist ${symbol} ${tf}`);
        }).catch(error => console.error(`[CandleStore] Background refresh failed for ${symbol} ${tf}:`, error.message));
        return;
      }
    }
    const candles = await getCandles(symbol, tf, limit);
    const providerCandles = Array.isArray(candles) ? candles : [];
    const storedForMerge = !isIncremental ? (await loadStoredCandles(symbol, tf, KEEP_CANDLE_LIMIT(limit))) || [] : [];
    const allCandles = [...new Map([...storedForMerge, ...providerCandles].map(c => [Number(c.time ?? c.timestamp ?? c.openTime), c])).values()]
      .sort((a, b) => Number(a.time ?? a.timestamp ?? a.openTime) - Number(b.time ?? b.timestamp ?? b.openTime)).slice(-1000);
    let responseCandles = allCandles;
    if (isIncremental) {
      const since = Number(sinceRaw);
      if (!Number.isFinite(since) || since <= 0) return res.status(400).json({ error: 'Invalid since timestamp' });
      const intervalMs = ({ '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 }[tf]) * 60 * 1000;
      // Include the latest candle at/before the cursor so a still-forming bar
      // can be updated, plus every newer bar in case the client missed a poll.
      const overlapFrom = since - intervalMs;
      responseCandles = allCandles.filter(c => Number(c.time ?? c.timestamp ?? c.openTime) >= overlapFrom);
    }
    // Persist provider/cache results before responding so Render logs confirm the write attempt.
    // A Supabase outage must not block chart delivery; saveStoredCandles handles failures and returns false.
    const saved = await saveStoredCandles(symbol, tf, allCandles);
    if (!saved) console.warn(`[CandleStore] Chart response served without durable save: ${symbol} ${tf} (${allCandles.length} candles)`);
    res.set('Cache-Control', 'no-store');
    res.json(responseCandles);
  } catch (error) {
    console.error(`[Candles] ${symbol} ${tf}:`, error.message);
    res.status(502).json({ error: 'Unable to load candles for requested timeframe', symbol, timeframe: tf });
  }
});

app.use('/api/chat', requireUnlocked, chatRouter);
app.use('/api/optimization', requireUnlocked, optimizationRouter);
app.use('/api/analysis', requireUnlocked, coalesceAnalysisRequest, analysisRouter);
// V7 scanner uses the same independent dual-system pipeline as single-symbol analysis.
app.use('/api/scanner', requireUnlocked, analysisRouter);
app.use('/api/backtest', requireUnlocked, backtestRouter);
app.use('/api/history', historyRouter);

app.get('/api/news/today', async (req, res) => {
  try {
    const data = await getDailyNews({ force: String(req.query.refresh || '') === 'true' });
    res.set('Cache-Control', 'no-store');
    res.json(data);
  } catch (error) {
    console.error('[News] Daily briefing failed:', error.message);
    const saved = await getNewsSnapshot().catch(() => null);
    if (saved) return res.status(200).json({ ...saved, stale: true, refreshError: error.message });
    res.status(502).json({ error: error.message || 'Daily news briefing unavailable' });
  }
});

app.get('/api/dual-system/evaluations', async (req, res) => {
  try { const evaluations = await getSystemEvaluations({ limit: req.query.limit || 500, system: req.query.system || 'ALL', symbol: req.query.symbol || 'ALL' }); res.json({ evaluations }); }
  catch (error) { res.status(500).json({ error: error.message }); }
});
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
app.get('/api/alerts/zone-touches', (req, res) => {
  const filter = req.query.symbol ? normalizeSymbol(req.query.symbol) : null;
  const list = filter ? zoneTouchHistory.filter(a => normalizeSymbol(a.symbol) === filter) : zoneTouchHistory;
  res.json({ data: list.slice(0, 100), count: list.length });
});
app.get('/api/alerts/history', (req, res) => {
  const filter = req.query.symbol ? normalizeSymbol(req.query.symbol) : null;
  const list = filter ? alertHistory.filter(a => normalizeSymbol(a.symbol) === filter) : alertHistory;
  res.json({ data: list.map(normalizeSide), count: list.length, source: isSupabaseConfigured ? 'supabase' : 'local-json' });
});
app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleReason = 'Sample hybrid setup: the Engine mapped a supply/demand location and Gemini confirmed completed-candle price action there. No broker order was placed.';
    const sample = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      side: 'BUY', direction: 'Bullish', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, livePrice: 97350, currentPrice: 97350,
      entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score100: 80, geminiScore100: 80, engineScore100: 0, score: { total: 80, max: 100, label: 'High-quality setup', grade: 'A' }, grade: 'A',
      reason: sampleReason, aiExplanation: sampleReason, alertReason: sampleReason, reasoningFor: sampleReason,
      activeZone: { id: 'SAMPLE', name: 'Sample OB (Gemini)', low: 97200, high: 97500 },
      entryZone: { low: 97200, high: 97500, mid: 97350 },
      probability: 62, id: `SAMPLE-${Date.now()}`, isSample: true, confirmedAt: new Date().toISOString(), type: 'alert', zoneSource: 'GEMINI', source: 'gemini-sample',
      prevStatus: 'TESTING', newStatus: 'CONFIRMED',
    };
    const alert = await handleStatusChange({ ...sample, prevStatus: undefined }, sample.livePrice, null);
    res.json({ ok: true, message: 'Sample sent via guarded path (Telegram only if CONFIRMED + full levels + not in cooldown)', alert, isSample: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Set();
const zoneTouchHistory = [];
const hybridLifecycleMonitor = createHybridLifecycleMonitor({
  send: async message => zoneTouchSettingsEnabled ? sendTelegram(message) : false,
  broadcast: event => {
    for (const client of clients) {
      if (client.ws.readyState !== 1) continue;
      try { client.ws.send(JSON.stringify(event)); } catch {}
    }
  },
});
const broadcastZoneTouch = (event) => {
  zoneTouchHistory.unshift(event);
  if (zoneTouchHistory.length > 100) zoneTouchHistory.length = 100;
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    try { c.ws.send(JSON.stringify({ ...event, type: 'zone-touch' })); } catch {}
  }
};
const zoneTouchMonitor = createZoneTouchMonitor({
  send: async (message, zone) => {
    const event = { id: `ZONE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, type: 'zone-touch', symbol: zone.symbol, system: zone.system, category: zone.category, zoneType: zone.type, low: zone.low, high: zone.high, timeframe: zone.tf, name: zone.name, livePrice: zone.currentPrice ?? null, time: new Date().toISOString(), telegramDelivery: 'PENDING', reason: message };
    const telegramEnabled = zoneTouchSettingsEnabled;
    if (!telegramEnabled) event.telegramDelivery = 'DISABLED';
    broadcastZoneTouch(event);
    if (!zoneTouchSettingsEnabled) {
      console.warn(`[Zone touch Telegram] Blocked by settings: ${zone?.symbol || '—'} ${zone?.system || '—'}`);
      return true; // The site alert was published; don't emit it again on every price tick.
    }
    const delivered = await sendTelegram(message);
    event.telegramDelivery = delivered ? 'SENT' : 'FAILED';
    // Refresh the in-memory copy so the site can show the actual Telegram outcome.
    const saved = zoneTouchHistory.find(item => item.id === event.id);
    if (saved) saved.telegramDelivery = event.telegramDelivery;
    for (const c of clients) {
      if (c.ws.readyState !== 1) continue;
      try { c.ws.send(JSON.stringify({ ...event, type: 'zone-touch-update' })); } catch {}
    }
    console.info(`[Zone touch] Site alert published; Telegram=${event.telegramDelivery} for ${zone.symbol} ${zone.system}`);
    return true;
  },
});
let zoneTouchSettingsEnabled = true;
async function refreshZoneTouchSettings() {
  try {
    const settings = await getSettings();
    zoneTouchSettingsEnabled = settings.alertsEnabled !== false && settings.alertTelegram !== false && settings.zoneTouchAlertsEnabled !== false;
    console.info(`[Zone touch monitor] Telegram touch alerts ${zoneTouchSettingsEnabled ? 'ENABLED' : 'DISABLED'} (alerts=${settings.alertsEnabled !== false}, telegram=${settings.alertTelegram !== false}, zoneTouch=${settings.zoneTouchAlertsEnabled !== false})`);
  } catch { zoneTouchSettingsEnabled = true; }
}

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
  if (msg?.isGeminiPending || msg?.geminiError) return;
  const st = String(msg?.validatedStatus || msg?.newStatus || msg?.status || '').toUpperCase();
  if (st.startsWith('PENDING_')) {
  } else if (!['TESTING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(st) && !(msg?.isContextual && ['CONTEXTUAL','WIN','LOSS','BE'].includes(st))) return;
  const out = { ...msg, type: 'alert', validatedStatus: st, status: st, alertType: msg.alertType || st, isGlobal: true, time: msg.time || new Date().toISOString() };
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    try { c.ws.send(JSON.stringify(out)); } catch {}
  }
};

onPriceTick(({ symbol, price, source }) => {
  zoneTouchMonitor.onPriceTick({ symbol, price, source }).catch(error => console.error('[Zone touch monitor] Price-tick handler failed:', error?.stack || error?.message || error));
  hybridLifecycleMonitor.onPriceTick({ symbol, price }).catch(error => console.error('[Hybrid lifecycle] Price-tick handler failed:', error?.stack || error?.message || error));
  symbol = normalizeSymbol(symbol);
  livePrices.set(symbol, price);
  if (source) livePriceSources.set(symbol, source);
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    if (c.symbols && !c.symbols.has(symbol)) continue;
    try { c.ws.send(JSON.stringify({ type: 'price', symbol, price, priceSource: source || null, time: Date.now() })); } catch {}
  }
});


const PORT = process.env.PORT || 3001;
const BACKGROUND_SCANNER_INTERVAL_MS = 10 * 60 * 1000; // fixed 10-minute SMC Engine cadence
let backgroundScannerTimer = null;
let backgroundScannerTickRunning = false;
function startBackgroundScanner() {
  if (String(process.env.BACKGROUND_SCANNER_ENABLED || 'true').toLowerCase() === 'false') {
    console.log('[Background scanner] Disabled by BACKGROUND_SCANNER_ENABLED=false');
    return;
  }
  if (backgroundScannerTimer) return;
  const tick = async () => {
    if (backgroundScannerTickRunning) return;
    backgroundScannerTickRunning = true;
    try {
      const rows = await runBackgroundScannerTick({ getLockdownState });
      if (Array.isArray(rows)) {
        zoneTouchMonitor.setSnapshot(rows);
        hybridLifecycleMonitor.setSnapshot(rows);
        const d = zoneTouchMonitor.getDiagnostics();
        console.info(`[Zone touch monitor] Snapshot refreshed: ${d.rows} rows, ${d.hybridZones} Engine-authoritative locations across ${d.symbols.length} symbols [${d.symbols.join(', ')}]`);
      }
      await refreshZoneTouchSettings();
    } catch (error) { console.error('[Background scanner] Tick failed:', error.message); }
    finally { backgroundScannerTickRunning = false; }
  };
  // Delay the first scan briefly so market-data/WebSocket services can initialise.
  const startupTimer = setTimeout(tick, 15000);
  startupTimer.unref?.();
  backgroundScannerTimer = setInterval(tick, BACKGROUND_SCANNER_INTERVAL_MS);
  backgroundScannerTimer.unref?.();
  console.log(`[Background scanner] Started; interval=${BACKGROUND_SCANNER_INTERVAL_MS}ms; independent of browser sessions`);
}
async function bootstrapZoneTouchSnapshot() {
  try {
    const saved = await loadScanner();
    if (saved?.data?.length) {
      zoneTouchMonitor.setSnapshot(saved.data);
      hybridLifecycleMonitor.setSnapshot(saved.data);
      const d = zoneTouchMonitor.getDiagnostics();
      console.info(`[Zone touch monitor] Restored snapshot: ${d.rows} rows, ${d.hybridZones} Engine-authoritative locations across ${d.symbols.length} symbols [${d.symbols.join(', ')}]`);
    } else console.warn('[Zone touch monitor] No saved scanner snapshot found; touch alerts will wait for the first background scan.');
  } catch (error) { console.warn('[Zone touch monitor] Snapshot restore failed:', error.message); }
  await refreshZoneTouchSettings();
}

async function bootstrapPersistentState() {
  if (!isSupabaseConfigured) return;
  try {
    const cloud = await loadServerAlertState();
    if (cloud && typeof cloud === 'object') {
      alertHistory = Array.isArray(cloud.history) ? cloud.history : alertHistory;
      lastStatus.clear();
      for (const [key, value] of Object.entries(cloud.lastStatus || {})) lastStatus.set(key, value);
      console.log(`[Persistence] Restored ${alertHistory.length} alerts and ${lastStatus.size} alert states from Supabase.`);
      return;
    }
    // One-time migration of an existing local alert file, without deleting it.
    if (_persisted.history?.length || Object.keys(_persisted.lastStatus || {}).length) {
      await saveServerAlertState({ history: _persisted.history || [], lastStatus: _persisted.lastStatus || {} });
      console.log('[Persistence] Migrated legacy alertHistory.json into Supabase.');
    }
  } catch (error) {
    console.error('[Persistence] Could not restore alert state from Supabase:', error.message);
  }
}
bootstrapPersistentState().finally(async () => {
  await bootstrapZoneTouchSnapshot();
  server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Unified Engine-owned zones + Gemini price-action confirmation | Manual Exness outcome tracking`); startPriceWS(); startBackgroundScanner(); });
});
