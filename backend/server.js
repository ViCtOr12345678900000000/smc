import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import http from 'http';
import fs from 'fs';
import path from 'path';
import analysisRouter from './routes/analysis.js';
import backtestRouter from './routes/backtest.js';
import historyRouter from './routes/history.js';
import settingsRouter from './routes/settings.js';
import optimizationRouter from './routes/optimization.js';
import tradeReviewRouter from './routes/tradeReview.js';
import { getCandles } from './services/marketData.js';
import * as EngineModule from './engine/index.js';
const runSMCEngine = EngineModule.runSMCEngine || EngineModule.default || EngineModule.runEngine || EngineModule.runSMC || null;
import { checkAndAlert, calcProbability, buildEntryZone, stillValidCheck, normalizeSymbol } from './services/alerts.js';
import { sendTradeAlert } from './services/telegram.js';
import { addTrade } from './services/history.js';
import { startPriceWS, onPriceTick, getPriceFeedHealth } from './services/priceWS.js';
import { getSettings } from './services/settings.js';
import { renderChartImage } from './services/chartImage.js';
import { generateSignal } from './services/signalEngine.js';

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
  _persistTimer = setTimeout(() => {
    _persistTimer = null;
    try {
      fs.writeFileSync(ALERT_FILE, JSON.stringify({ history: alertHistory.slice(0, 100), lastStatus: Object.fromEntries(lastStatus), savedAt: new Date().toISOString() }));
    } catch (e) { console.log('Persist alerts failed:', e.message); }
  }, 1000);
}

const _persisted = loadPersistedAlerts();
let alertHistory = _persisted.history || [];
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

let _settingsCache = null;
let _settingsCacheAt = 0;
const SETTINGS_CACHE_TTL = 30000;
async function getSettingsCached() {
  if (_settingsCache && Date.now() - _settingsCacheAt < SETTINGS_CACHE_TTL) return _settingsCache;
  const s = await getSettings();
  _settingsCache = s; _settingsCacheAt = Date.now();
  return s;
}

const lastStatus = new Map(Object.entries(_persisted.lastStatus || {}).map(([k, v]) => [k, typeof v === 'string' ? { status: v, entry: null, sl: null, at: 0 } : v]));
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const lastAlertAt = new Map();
const lastTelegramAt = new Map();

// INTEGRATE ONLY — display-only split scores for new Scanner.jsx. Never used for score20 / grade / filter / alerts.
// New Scanner reads: geminiDisplay = d.geminiScore20 ?? (pending ? null : score20), engineDisplay = d.engineScore20 ?? ...
// Old score20 logic below is UNTOUCHED.
function tagSplitScores(d, engineProposal) {
  if (!d || typeof d !== 'object') return d;
  const engScore = engineProposal?.score20 ?? engineProposal?.score?.total ?? d.engineProposal?.score20 ?? d.engineProposal?.score?.total ?? null;
  if (d.isGeminiPending || d.geminiError) {
    // Gemini has NOT decided — Gemini display must be null (Scanner shows —), Engine display = engine proposal.
    // score20 itself is NOT touched here — caller keeps old logic: score20 = eng.score20 when pending.
    if (d.geminiScore20 == null) d.geminiScore20 = null;
    if (engScore != null) d.engineScore20 = engScore;
  } else {
    // Gemini answered — its score is the current score20 BEFORE any engine overwrite in caller.
    // Only tag if not already tagged, never overwrite score20.
    if (d.geminiScore20 == null && d.score20 != null) d.geminiScore20 = d.score20;
    if (engScore != null && d.engineScore20 == null) d.engineScore20 = engScore;
  }
  if (d.engineProposal && engScore != null && d.engineProposal.engineScore20 == null) d.engineProposal.engineScore20 = engScore;
  return d;
}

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
  const st = String(decided?.validatedStatus || decided?.status || '').toUpperCase();
  if (st !== 'CONFIRMED') return null;
  if (isHalfSignal(decided)) {
    console.log(`[Telegram] BLOCKED half-signal ${decided.symbol} CONFIRMED but entry/sl/tp1 missing — not sending`);
    return null;
  }
  try {
    const settings = await getSettings();
    if (!settings.alertsEnabled) { console.log(`[Telegram] BLOCKED ${decided.symbol} — alertsEnabled OFF`); return null; }
    if (settings.alertOnConfirmed === false) { console.log(`[Telegram] BLOCKED ${decided.symbol} — alertOnConfirmed OFF`); return null; }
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
    try { await addTrade({ ...decided, score20: decided.score20 ?? 0, score: { total: decided.score20 ?? 0, grade: decided.grade || 'C', label: '' }, id: `${sym}-${decided.entry}-${Date.now()}` }); } catch {}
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
  const keepEng = d.engineProposal;
  const keepErr = d.geminiError;
  const keepPending = d.isGeminiPending;
  const keepSource = d.source;
  // INTEGRATE ONLY — preserve split-score display fields through normalizeSide so /api/alerts/history keeps them.
  // Never touches score20.
  const keepGeminiScore = d.geminiScore20;
  const keepEngineScore = d.engineScore20;
  const side = toSide(d.side || d.direction || d.finalDecision || d.bias || '');
  if (side) {
    d.side = side;
    d.direction = directionFromSide(side);
    if (!d.bias) d.bias = d.direction;
  } else if (d.direction) {
    const s2 = toSide(d.direction);
    if (s2) d.side = s2;
  }
  const live = d.livePrice ?? d.currentPrice ?? d.price;
  if (d.entry != null) {
    d.entryZone = buildEntryZone(d);
    d.probability = d.probability ?? calcProbability({ ...d, livePrice: live });
    d.distanceFromEntryPct = live ? (Math.abs(Number(live) - Number(d.entry)) / Number(live) * 100) : null;
  }
  if (keepEng) d.engineProposal = keepEng;
  if (keepErr) d.geminiError = keepErr;
  if (keepPending != null) d.isGeminiPending = keepPending;
  if (keepSource) d.source = keepSource;
  if (keepGeminiScore != null) d.geminiScore20 = keepGeminiScore;
  if (keepEngineScore != null) d.engineScore20 = keepEngineScore;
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
    const merged = { ...normalizeSide({ ...prev.signal }), currentPrice: decided.currentPrice ?? decided.price, price: decided.price ?? decided.currentPrice, timestamp: decided.timestamp || new Date().toISOString(), _isReconfirm: true, _liveStatus: decided.validatedStatus || decided.status };
    return normalizeSide(merged);
  }
  if (prev) lastConfirmed.delete(symbol);
  return decided;
}
async function buildEngineProposal(symbol) {
  try {
    if (typeof runSMCEngine !== 'function') return null;
    const c = await getCandles(symbol, '1H', 500);
    if (!c?.length) return null;
    const eng = runSMCEngine(c, symbol, 'Neutral', '1H');
    if (!eng) return null;
    const score20 = eng?.score?.total ?? eng?.score20 ?? 0;
    return { score20, engineScore20: score20, direction: eng?.direction || null, orderBlocks: eng?.orderBlocks || [], entry: eng?.entry ?? null, sl: eng?.sl ?? null, tp1: eng?.tp1 ?? null, tp2: eng?.tp2 ?? null, rr: eng?.rr ?? null, entryModel: eng?.entryModel || null, structure: eng?.structure || null, liquidity: eng?.liquidity || null };
  } catch (e) { console.log('Engine proposal fallback:', e.message); return null; }
}
function engineFallbackRow(symbol, errMsg) {
  // INTEGRATE ONLY — display fields added, score20 stays 0 exactly as old. Scanner shows Gemini — / Engine — or Engine score via fallback below.
  return { symbol, side: null, direction: null, bias: 'Neutral', status: 'TESTING', validatedStatus: 'TESTING', price: livePrices.get(symbol) || 0, score20: 0, geminiScore20: null, engineScore20: null, score: { total: 0, label: 'Waiting Gemini' }, grade: 'C', reason: `Gemini down: ${errMsg}. Waiting.`, source: 'engine-hybrid + gemini-pending', geminiError: errMsg, isGeminiPending: true, alertType: 'NO ALERT', probability: null, reactionZones: [], activeZone: null, zoneSource: 'ENGINE-PROPOSAL', engineProposal: null };
}
async function geminiSignal(symbol, tf = '1H', purpose = 'scanner') {
  const live = livePrices.get(symbol);
  const priorConfirmed = lastConfirmed.get(normalizeSymbol(symbol))?.signal || null;
  const sig = await generateSignal(symbol, tf, { geminiPurpose: purpose, livePrice: live ?? undefined, priorConfirmed });
  const price = live ?? sig.price ?? sig.currentPrice;
  if (price) { sig.price = price; sig.currentPrice = price; sig.livePrice = price; }
  if (sig.source === 'engine-hybrid + gemini-pending' || sig.geminiError) sig.isGeminiPending = true;
  // INTEGRATE ONLY — tag display scores BEFORE normalizeSide. score20 is Gemini's here, so tag it. Never overwrites score20.
  if (!sig.isGeminiPending && sig.score20 != null) sig.geminiScore20 = sig.score20;
  if (sig.engineProposal?.score20 != null) sig.engineScore20 = sig.engineProposal.score20;
  return normalizeSide(sig);
}

app.get('/', (req, res) => res.json({ status: 'ok', service: 'smc-backend', time: new Date().toISOString() }));
app.get('/health', (req, res) => res.json({ status: 'ok', model: 'gemini-trader-hybrid', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', model: 'gemini-trader-hybrid', time: new Date().toISOString(), priceFeed: getPriceFeedHealth() }));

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
app.get('/api/alerts/history', (req, res) => {
  const filter = req.query.symbol ? normalizeSymbol(req.query.symbol) : null;
  const list = filter ? alertHistory.filter(a => normalizeSymbol(a.symbol) === filter) : alertHistory;
  res.json({ data: list.map(normalizeSide), count: list.length, source: 'memory+localStorage' });
});
app.get('/api/scanner/last', (req, res) => {
  if (!scannerCache) return res.json({ data: [], cached: false, empty: true });
  res.json({ ...scannerCache, cached: true, source: 'memory' });
});
app.get('/api/signals', (req, res) => {
  const rows = scannerCache?.data || [];
  const printed = rows.filter(r => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry && !r?.isGeminiPending).map(normalizeSide);
  res.json({ data: printed, count: printed.length, source: 'printed-signals', timestamp: Date.now() });
});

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
          if (decided.isGeminiPending || decided.geminiError || decided.source === 'engine-hybrid + gemini-pending') {
            const eng = await buildEngineProposal(symbol);
            if (eng) {
              decided.engineProposal = eng;
              // OLD LOGIC UNTOUCHED: score20 = Engine when pending — Scanner depends on this to keep row.
              decided.score20 = eng.score20;
              // INTEGRATE ONLY — display-only tags. geminiScore20 = null (pending), engineScore20 = eng.
              decided.geminiScore20 = null;
              decided.engineScore20 = eng.score20;
              decided.score = { total: eng.score20, label: 'Engine proposal — awaiting Gemini' };
              decided.reactionZones = eng.orderBlocks;
              decided.activeZone = eng.orderBlocks?.[0] || null;
              decided.status = 'TESTING'; decided.validatedStatus = 'TESTING';
            }
          } else {
            // INTEGRATE ONLY — Gemini answered, tag display scores. score20 already = Gemini, do not change it.
            tagSplitScores(decided, decided.engineProposal);
          }
          results.push(decided);
          if (!decided.isGeminiPending && !decided.geminiError) {
            await handleStatusChange(decided, livePrices.get(symbol) ?? decided.currentPrice, brokerPrices.get(symbol) || null);
          }
        } catch (e) {
          console.error(`Scanner ${symbol}:`, e.message);
          const prev = lastConfirmed.get(symbol);
          if (prev && isStillValidConfirmed(prev, livePrices.get(symbol))) {
            results.push({ ...normalizeSide({ ...prev.signal }), currentPrice: livePrices.get(symbol), validatedStatus: prev.signal.validatedStatus || prev.signal.status || 'CONFIRMED', status: prev.signal.status || 'CONFIRMED', lifecycle: 'LIVE' });
          } else {
            const eng = await buildEngineProposal(symbol);
            const base = engineFallbackRow(symbol, e.message);
            if (eng) {
              base.engineProposal = eng;
              // OLD LOGIC UNTOUCHED: score20 = eng.score20
              base.score20 = eng.score20;
              // INTEGRATE ONLY — display-only.
              base.geminiScore20 = null;
              base.engineScore20 = eng.score20;
              base.score = { total: eng.score20, label: 'Engine proposal — awaiting Gemini' };
              base.reactionZones = eng.orderBlocks;
              base.activeZone = eng.orderBlocks?.[0] || null;
              base.bias = eng.direction || 'Neutral';
              base.side = eng.direction || null; base.direction = eng.direction || null;
            }
            results.push(base);
          }
        }
        await new Promise(r => setTimeout(r, 8000));
      }
      const rank = { CONFIRMED: 0, TESTING: 1, WAITING: 2, INVALIDATED: 3, NO_TRADE: 4 };
      results.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5) || (b.score20 ?? 0) - (a.score20 ?? 0));
      const payload = { data: results, source: 'gemini-trader-hybrid', timestamp: Date.now(), cached: false };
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
    const tf = req.query.tf || '1H';
    const signalRaw = await geminiSignal(sym, tf, 'signals');
    const signal = await applyConfirmedMemory(sym, normalizeSide({ ...signalRaw, brokerPrice: brokerPrice || signalRaw.brokerPrice || null }));
    if (signal.isGeminiPending || signal.geminiError) {
      const eng = await buildEngineProposal(sym);
      if (eng && !signal.engineProposal) {
        signal.engineProposal = eng;
        // OLD LOGIC UNTOUCHED: score20 = score20 ?? eng.score20
        signal.score20 = signal.score20 ?? eng.score20;
        // INTEGRATE ONLY — display-only.
        signal.geminiScore20 = null;
        signal.engineScore20 = eng.score20;
        signal.reactionZones = signal.reactionZones?.length ? signal.reactionZones : eng.orderBlocks;
        signal.activeZone = signal.activeZone || eng.orderBlocks?.[0] || null;
      }
    } else {
      tagSplitScores(signal, signal.engineProposal);
    }
    if (!signal.isGeminiPending && !signal.geminiError) {
      await handleStatusChange(signal, livePrices.get(sym) ?? signal.currentPrice, brokerPrice || null);
    }
    res.json(signal);
  } catch (e) { console.error('Signal error:', e.message); res.status(500).json({ error: e.message }); }
});

app.get('/api/candles/:symbol', async (req, res) => {
  try {
    const { tf = '15m' } = req.query;
    const limit = Math.max(1, Math.min(Number(req.query.limit || req.query.count || 1000) || 1000, 5000));
    const candles = await getCandles(normalizeSymbol(req.params.symbol), tf, limit);
    res.json(candles);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/chart/:symbol', async (req, res) => {
  try {
    const symbol = normalizeSymbol(req.params.symbol);
    const tf = req.query.tf || '1H';
    const candles = await getCandles(symbol, tf, 500);
    if (!candles.length) return res.status(404).send('No candles');
    const live = livePrices.get(symbol);
    if (live && candles.length) candles[candles.length - 1] = { ...candles[candles.length - 1], close: live };
    let engine = { orderBlocks: [], srZonesHTF: [], srZones: [], price: live };
    try {
      if (typeof runSMCEngine === 'function') engine = runSMCEngine(candles, symbol, 'Neutral', tf) || engine;
    } catch (e) { console.log('Chart engine fallback:', e.message); }
    const confirmed = lastConfirmed.get(symbol)?.signal;
    const entryLines = confirmed?.entry ? { entry: confirmed.entry, sl: confirmed.sl, tp1: confirmed.tp1, tp2: confirmed.tp2, side: confirmed.side || confirmed.direction, entryZone: confirmed.entryZone || confirmed.activeZone || null, priceSource: livePriceSources.get(symbol) || 'OANDA' } : null;
    const img = renderChartImage({ candles, zones: engine.orderBlocks || [], srZones: engine.srZonesHTF || engine.srZones || [], symbol, tf, livePrice: live ?? engine.price ?? null, entryLines });
    res.set('Content-Type', 'image/jpeg'); res.set('Cache-Control', 'no-cache'); res.send(img);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/test-setup', async (req, res) => {
  try {
    const sampleReason = 'Sample: Gemini analyzed trend + BOS + OB + Displacement + Sweep Reversal. Price tested Gemini supply zone and confirmed continuation.';
    const sample = {
      symbol: 'BTCUSD', timeframe: 'H1', status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      side: 'BUY', direction: 'Bullish', bias: 'Bullish', alertType: 'BUY SIGNAL',
      price: 97350, livePrice: 97350, currentPrice: 97350,
      entry: 97350, sl: 96800, tp1: 98500, tp2: 99200, rr: 2.1,
      score20: 16, geminiScore20: 16, engineScore20: 0, score: { total: 16, label: 'High-quality setup', grade: 'A' }, grade: 'A',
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
  } else if (!['TESTING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(st)) return;
  const out = { ...msg, type: 'alert', validatedStatus: st, status: st, alertType: msg.alertType || st, isGlobal: true, time: msg.time || new Date().toISOString() };
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    try { c.ws.send(JSON.stringify(out)); } catch {}
  }
};

async function runGeminiFor(symbol, tf = '1H') {
  if (scanning) return;
  try {
    symbol = normalizeSymbol(symbol);
    const live = livePrices.get(symbol);
    const brokerPrice = brokerPrices.get(symbol) || null;
    const decidedRaw = await geminiSignal(symbol, tf, 'scanner');
    const decided = await applyConfirmedMemory(symbol, normalizeSide({ ...decidedRaw, brokerPrice: brokerPrice || decidedRaw.brokerPrice || null }));
    decided.currentPrice = live ?? decided.currentPrice ?? decided.price;
    decided.price = decided.currentPrice;
    const candles = await getCandles(symbol, tf, 500);
    if (!decided.isGeminiPending && !decided.geminiError) {
      await handleStatusChange(decided, live ?? decided.currentPrice, brokerPrice);
    }
    let alert = null;
    try {
      alert = { validatedStatus: decided.validatedStatus, status: decided.status };
    } catch {}
    // INTEGRATE ONLY — display-only scores in WS payload for new Scanner. score20 untouched.
    const payload = JSON.stringify({ type: 'update', symbol, tf, price: decided.price, status: decided.status, validatedStatus: decided.validatedStatus, score: decided.score, score20: decided.score20, geminiScore20: decided.geminiScore20 ?? null, engineScore20: decided.engineScore20 ?? decided.engineProposal?.score20 ?? null, probability: decided.probability, entryZone: decided.entryZone, candle: candles[candles.length - 1], candles, engine: decided, alert: alert || null, priceSource: livePriceSources.get(symbol) || null });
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
    const settings = await getSettingsCached();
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
    console.log('🔄 Background scan (Hybrid: Engine proposes, Gemini decides):', settings.symbols.join(', '));
    for (const raw of settings.symbols) { await runGeminiFor(normalizeSymbol(raw), '1H'); await new Promise(r => setTimeout(r, 8000)); }
    scannerCache = null;
    scannerCacheTime = 0;
  } catch (e) { console.error('Background scan error:', e.message); }
}, 1800000);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`✅ SMC Backend on http://localhost:${PORT} | Hybrid: Engine proposes, Gemini decides | Durable local trade history + manual Exness outcome tracking`); startPriceWS(); });
