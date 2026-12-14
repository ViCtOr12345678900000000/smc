// Captures the exact GEMINI chart levels returned by the existing analysis route.
// It deliberately does not calculate or alter any Entry/SL/TP values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './settings.js';
import { sendTelegram, fmt } from './telegram.js';
import { hasDirectionalRejection, timeframeRow } from './zoneConfirmation.js';
import { onPriceTick, getLatestPrice } from './priceWS.js';
import { getCandles } from './marketData.js';
import { analyzePriceAction } from '../engine/priceAction.js';
import { calcATR } from '../engine/zones.js';
import { getGeminiZonePair } from './geminiZonePair.js';
import { loadDailyGeminiMarketMap, detectDailyMapBreak, getUtcMarketDay } from './dailyGeminiMarketMap.js';
import { zoneIdentity, insideZone, classifyZoneTransition } from './zoneTransition.js';
import { reserveGeminiPublication, releaseGeminiPublication } from './geminiPublicationGuard.js';
import { executeGeminiEvent as dispatchGeminiEvent } from './geminiEventDispatcher.js';
import { isSetupInvalidationReviewEvent } from './setupInvalidationMonitor.js';

// Quality gate requested: contextual alerts are emitted only from 4H chart ideas.
const ZONE_MAP_TF = '4H';
const ZONE_CONFIRM_TFS = ['30M', '1H', '2H'];
const APPROACH_PCT = Math.max(0.05, Number(process.env.GEMINI_ZONE_APPROACH_PCT || 0.35));
const geminiZoneSnapshots = new Map();
const activeGeminiSetups = new Map();
const lastPrices = new Map();
const lastZoneStates = new Map();
const lastCandleEvents = new Map();
const lastCandlePollAt = new Map();
const lastFallbackCheckAt = new Map();
const lastGeminiRequestAt = new Map();
const CANDLE_EVENT_POLL_MS = Math.max(10000, Number(process.env.GEMINI_CANDLE_EVENT_POLL_MS || 30000));
const eventInFlight = new Map();
const lastEventByKey = new Map();
const EVENT_DEDUPE_MS = Math.max(30000, Number(process.env.GEMINI_EVENT_DEDUPE_MS || 90000));
const INSTRUMENT_COOLDOWN_MS = Math.max(60000, Number(process.env.GEMINI_INSTRUMENT_COOLDOWN_MS || 600000));
const FALLBACK_RECHECK_MS = Math.max(60000, Number(process.env.GEMINI_FALLBACK_RECHECK_MS || 600000));
const EVENT_PRIORITY = { ZONE_APPROACH: 1, PERIODIC_RECHECK: 2, ZONE_ENTRY: 3, LIQUIDITY_SWEEP: 4, REJECTION: 4, DISPLACEMENT: 5, STRUCTURE: 5, ZONE_INVALIDATION: 6, SETUP_INVALIDATION_REVIEW: 7 };
const pendingEvents = [];
let drainingEvents = false;
let unsubscribePriceTicks = null;
const confirmationSent = new Set();
const MIN_CONTEXTUAL_SCORE_4H = 14;
const MIN_CONTEXTUAL_PROBABILITY = 54;
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const STATE_FILE = path.join(DATA_DIR, 'contextual-alert-state.json');
const sent = new Set();
// Keep a durable catalogue of previously delivered setups so small price/level
// changes do not create repeated alerts for effectively the same idea.
const sentSetups = [];
const MAX_SENT_SETUPS = 2500;
const ENTRY_NEAR_PCT = Number(process.env.CONTEXTUAL_DEDUPE_ENTRY_PCT || 0.15);
const LEVEL_NEAR_PCT = Number(process.env.CONTEXTUAL_DEDUPE_LEVEL_PCT || 0.25);
let timer = null;
let running = false;
const finite = v => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0;
function metricNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value).replace('%', '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}
function loadState() {
  try {
    const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    (j.sent || []).forEach(k => sent.add(k));
    (j.sentSetups || []).filter(x => x && x.symbol && x.tf && x.side).forEach(x => sentSetups.push(x));
    (j.confirmationSent || []).forEach(k => confirmationSent.add(k));
  } catch {}
}
function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ sent: [...sent].slice(-MAX_SENT_SETUPS), sentSetups: sentSetups.slice(-MAX_SENT_SETUPS), confirmationSent: [...confirmationSent].slice(-1000), savedAt: new Date().toISOString() }));
  } catch (e) { console.warn('[Contextual] state save failed:', e.message); }
}
function stableKey(s) { return [s.symbol, s.tf, s.side, s.entry, s.sl, s.tp1, s.tp2 ?? ''].join('|'); }
function withinPct(a, b, pct) {
  const x = Number(a), y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return a == null && b == null;
  const scale = Math.max(Math.abs(x), Math.abs(y), 1e-9);
  return Math.abs(x - y) / scale * 100 <= pct;
}
function similarSetup(a, b) {
  if (String(a.symbol).toUpperCase() !== String(b.symbol).toUpperCase() || String(a.tf).toUpperCase() !== String(b.tf).toUpperCase() || String(a.side).toUpperCase() !== String(b.side).toUpperCase()) return false;
  return withinPct(a.entry, b.entry, ENTRY_NEAR_PCT)
    && withinPct(a.sl, b.sl, LEVEL_NEAR_PCT)
    && withinPct(a.tp1, b.tp1, LEVEL_NEAR_PCT)
    && withinPct(a.tp2, b.tp2, LEVEL_NEAR_PCT);
}
function rememberSent(setup, key) {
  sent.add(key);
  sentSetups.push({ symbol: setup.symbol, tf: setup.tf, side: setup.side, entry: setup.entry, sl: setup.sl, tp1: setup.tp1, tp2: setup.tp2 ?? null, sentAt: new Date().toISOString() });
  if (sent.size > MAX_SENT_SETUPS) sent.delete(sent.values().next().value);
  if (sentSetups.length > MAX_SENT_SETUPS) sentSetups.splice(0, sentSetups.length - MAX_SENT_SETUPS);
  saveState();
}
function message(s) {
  return `◇ <b>CONTEXTUAL SETUP — NOT A CONFIRMED TRADE</b>\n\n<b>Instrument:</b> ${s.symbol}\n<b>Timeframe:</b> ${s.tf}\n<b>Direction:</b> ${s.side}\n<b>Entry:</b> ${fmt(s.symbol, s.entry)}\n<b>Stop Loss:</b> ${fmt(s.symbol, s.sl)}\n<b>TP1:</b> ${fmt(s.symbol, s.tp1)}\n<b>TP2:</b> ${finite(s.tp2) ? fmt(s.symbol, s.tp2) : '—'}\n<b>R:R:</b> ${Number(s.rr || 0).toFixed(2)}R\n<b>Score:</b> ${s.score20 ?? '—'}/20\n<b>Model estimate:</b> ${s.probability ?? '—'}% (not a backtested win rate)\n\n<i>These are the existing GEMINI IDEA levels from the website analysis response. No levels or strategy rules were recalculated.</i>`;
}
async function getAnalysis(base, symbol, tf, zoneConfirmationOnly = false, zoneConfirmationTf = '30M', forceRefresh = false, zoneEvent = '') {
  const mode = zoneConfirmationOnly ? `&zoneConfirmationOnly=1&zoneConfirmationTf=${encodeURIComponent(zoneConfirmationTf)}&refresh=1` : (forceRefresh ? '&refresh=1' : '');
  const eventMode = zoneEvent ? `&zoneEvent=${encodeURIComponent(zoneEvent)}` : '';
  const url = `${base}/api/analysis/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(tf)}&contextualMonitor=1${mode}${eventMode}`;
  const response = await fetch(url, { headers: { 'x-contextual-monitor': '1' }, signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`analysis HTTP ${response.status}`);
  return response.json();
}
function zoneDistancePct(price, zone) {
  const p = Number(price), low = Number(zone?.low), high = Number(zone?.high);
  if (![p, low, high].every(Number.isFinite) || p <= 0) return Infinity;
  if (p >= low && p <= high) return 0;
  return (p < low ? low - p : p - high) / p * 100;
}
function nearestZone(pair, price) {
  if (!pair?.pair || !finite(price)) return null;
  return [pair.pair.bullish, pair.pair.bearish]
    .filter(Boolean)
    .map(zone => ({ zone, distancePct: zoneDistancePct(price, zone) }))
    .sort((a, b) => a.distancePct - b.distancePct)[0] || null;
}
function confirmationMessage(s) {
  return `◇ <b>4H REACTION ZONE — SETUP CONFIRMED</b>\n\n<b>Instrument:</b> ${s.symbol}\n<b>Primary zone:</b> ${s.zoneSide} ${fmt(s.symbol, s.zone.low)} – ${fmt(s.symbol, s.zone.high)} (4H)\n<b>Confirmation timeframe:</b> ${s.confirmationTf}\n<b>Direction:</b> ${s.side}\n<b>Entry:</b> ${fmt(s.symbol, s.entry)}\n<b>Stop Loss:</b> ${fmt(s.symbol, s.sl)}\n<b>TP1:</b> ${fmt(s.symbol, s.tp1)}\n<b>TP2:</b> ${finite(s.tp2) ? fmt(s.symbol, s.tp2) : '—'}\n<b>R:R:</b> ${Number(s.rr || 0).toFixed(2)}R\n<b>Score:</b> ${s.score20 ?? '—'}/20\n\n<i>Zone-triggered Gemini confirmation only. No order was placed and this was not added to the Trade Journal.</i>`;
}

async function confirmAtZone(base, symbol, pairState) {
  const price = pairState?.currentPrice;
  const nearest = nearestZone(pairState, price);
  if (!nearest || nearest.distancePct > APPROACH_PCT) return;

  // Sequential escalation: 30M is the baseline. Only escalate when that TF has
  // no completed, directional rejection; then try 1H, and finally 2H.
  let data = null;
  let selectedTf = null;
  for (const tf of ZONE_CONFIRM_TFS) {
    const candidate = await getAnalysis(base, symbol, '1H', true, tf);
    if (hasDirectionalRejection(candidate, tf, nearest.zone.side)) {
      data = candidate;
      selectedTf = tf;
      break;
    }
    // A completed rejection candle is not the same as a fully confirmed trade.
    // If the TF has a valid rejection but other trade gates remain TESTING, stop
    // escalation and wait for the missing setup conditions on this timeframe.
    const row = timeframeRow(candidate, tf);
    if (row?.candleClosed === true && row?.candleTime && String(row.direction || '').toUpperCase() === (String(nearest.zone.side).toUpperCase().includes('BULL') ? 'BULLISH' : 'BEARISH') && String(row.state || '').toUpperCase() === 'CONFIRMED' && (row.patterns || []).length) {
      data = candidate;
      selectedTf = tf;
      break;
    }
  }
  if (!data || !selectedTf) return;
  const gem = data?.systems?.gemini || (data?.signalOrigin === 'GEMINI' ? data : null);
  if (!gem) return;
  const status = String(gem.validatedStatus || gem.status || data.validatedStatus || data.status || '').toUpperCase();
  if (status !== 'CONFIRMED' || gem.triggerConfirmed === false || data.triggerConfirmed === false) return;
  const entry = Number(gem.entry ?? data.entry), sl = Number(gem.sl ?? data.sl ?? data.invalidation);
  const tp1 = Number(gem.tp1 ?? data.tp1), tp2 = Number(gem.tp2 ?? data.tp2);
  if (![entry, sl, tp1].every(finite)) return;
  const raw = String(gem.side || gem.direction || data.side || data.direction || '').toUpperCase();
  const side = raw.includes('BUY') || raw.includes('BULL') ? 'BUY' : raw.includes('SELL') || raw.includes('BEAR') ? 'SELL' : null;
  if (!side || (side === 'BUY' && !(sl < entry && tp1 > entry)) || (side === 'SELL' && !(sl > entry && tp1 < entry))) return;
  const candle = (gem.multiTimeframePriceAction?.timeframes?.find(x => String(x.timeframe).toUpperCase() === selectedTf.toUpperCase())?.candleTime || data.multiTimeframePriceAction?.timeframes?.find(x => String(x.timeframe).toUpperCase() === selectedTf.toUpperCase())?.candleTime || gem.confirmation?.candleTime || data.candles?.at?.(-1)?.time || data.candles?.at?.(-1)?.timestamp || 'latest');
  const key = `${symbol}|${nearest.zone.side}|${side}|${selectedTf}|${candle}|${entry}|${sl}|${tp1}`;
  if (confirmationSent.has(key)) return;
  const score20 = metricNumber(gem.score20 ?? gem.score?.total ?? data.score20 ?? data.score?.total);
  const setup = { symbol, zoneSide: nearest.zone.side, zone: nearest.zone, side, entry, sl, tp1, tp2: finite(tp2) ? tp2 : null, rr: Number(gem.rr ?? data.rr) || Math.abs(tp1-entry)/Math.abs(entry-sl), score20, confirmationTf: selectedTf };
  const settings = await getSettings();
  if (settings.contextualAlertsEnabled !== true || settings.alertsEnabled === false) return;
  const publication = { status: 'CONFIRMED', side, entry, sl, tp1, tp2, multiTimeframePriceAction: gem.multiTimeframePriceAction || data.multiTimeframePriceAction };
  if (!reserveGeminiPublication(symbol, selectedTf, publication, 'zone-confirmation-telegram')) return;
  if (await sendTelegram(confirmationMessage(setup))) {
    confirmationSent.add(key);
    if (confirmationSent.size > 1000) confirmationSent.delete(confirmationSent.values().next().value);
    saveState();
    console.info(`[Contextual] zone confirmation delivered ${symbol} ${side} on ${selectedTf}`);
  } else releaseGeminiPublication(symbol, selectedTf, publication, 'zone-confirmation-telegram');
}
function eventBaseUrl() {
  const port = process.env.PORT || 3001;
  return process.env.CONTEXTUAL_MONITOR_BASE_URL || `http://127.0.0.1:${port}`;
}

export function registerGeminiZoneSnapshot(symbol, pairState, analysisSnapshot = null) {
  const key = String(symbol || '').toUpperCase();
  if (!key || !pairState?.pair) return false;
  const prior = geminiZoneSnapshots.get(key);
  geminiZoneSnapshots.set(key, { ...pairState, capturedAt: Date.now(), currentPrice: Number(pairState.currentPrice ?? prior?.currentPrice) || null });
  if (analysisSnapshot) {
    const gem = analysisSnapshot?.systems?.gemini || analysisSnapshot;
    const status = String(gem?.validatedStatus || gem?.status || analysisSnapshot?.status || '').toUpperCase();
    if (['CONFIRMED', 'TESTING', 'ACTIVE'].includes(status)) activeGeminiSetups.set(key, { ...gem, status, validatedStatus: status, side: gem.side || gem.direction || analysisSnapshot.side || analysisSnapshot.direction, sl: gem.sl ?? gem.invalidation ?? analysisSnapshot.sl ?? analysisSnapshot.invalidation, entry: gem.entry ?? analysisSnapshot.entry, tp1: gem.tp1 ?? analysisSnapshot.tp1, tf: analysisSnapshot.tf || '4H' });
    else if (['INVALIDATED', 'EXPIRED', 'CANCELLED'].includes(status)) activeGeminiSetups.delete(key);
  }
  return true;
}

// The persistent daily market map is the authoritative source for monitoring.
// Legacy zone-pair storage is only a fallback for symbols without today's map.
export async function restoreDailyGeminiZoneSnapshot(symbol) {
  const key = String(symbol || '').toUpperCase();
  if (!key) return null;
  const daily = await loadDailyGeminiMarketMap(key).catch(error => {
    console.warn(`[Contextual] daily map restore ${key}:`, error.message);
    return null;
  });
  if (daily?.scanStatus === 'COMPLETE' && daily.pair) {
    const restored = { ...daily, pair: daily.pair, lockedForDay: true, restoredFromDailyMap: true };
    registerGeminiZoneSnapshot(key, restored);
    return restored;
  }
  const legacy = await getGeminiZonePair(key).catch(() => null);
  if (legacy?.pair) { registerGeminiZoneSnapshot(key, legacy); return legacy; }
  return null;
}

async function enqueueGeminiEvent(event) {
  const now = Date.now();
  if (now - (lastEventByKey.get(event.key) || 0) < EVENT_DEDUPE_MS) return false;
  lastEventByKey.set(event.key, now);
  if (lastEventByKey.size > 5000) for (const [key, at] of lastEventByKey) if (now - at > EVENT_DEDUPE_MS * 4) lastEventByKey.delete(key);
  // The cooldown controls repeats, never a genuinely new confirmation event.
  // The per-instrument cooldown applies only to the low-priority fallback.
  // A new zone-entry or candle-confirmation event always bypasses it.
  if (event.type === 'PERIODIC_RECHECK' && now - (lastGeminiRequestAt.get(event.symbol) || 0) < INSTRUMENT_COOLDOWN_MS) return false;
  const existing = pendingEvents.find(item => item.symbol === event.symbol
    && zoneIdentity(item.zone) === zoneIdentity(event.zone)
    && String(item.candleTime || 'entry') === String(event.candleTime || 'entry'));
  if (existing) {
    existing.types = [...new Set([...(existing.types || [existing.type]), event.type])];
    if ((EVENT_PRIORITY[event.type] || 0) > (EVENT_PRIORITY[existing.type] || 0)) existing.type = event.type;
    existing.key = `${existing.key}|${event.key}`;
  } else pendingEvents.push({ ...event, types: [event.type] });
  pendingEvents.sort((a, b) => (EVENT_PRIORITY[b.type] || 0) - (EVENT_PRIORITY[a.type] || 0) || a.createdAt - b.createdAt);
  drainGeminiEvents().catch(error => console.warn('[Contextual] event queue failed:', error.message));
  return true;
}

export async function executeGeminiEvent(event, snapshot) {
  return dispatchGeminiEvent(event, snapshot, { baseUrl: eventBaseUrl(), getAnalysis, confirmAtZone });
}

async function drainGeminiEvents() {
  if (drainingEvents) return;
  drainingEvents = true;
  try {
    // Brief debounce batches simultaneous sweep/displacement/structure flags so
    // one completed candle produces one prioritized Gemini request.
    await new Promise(resolve => setTimeout(resolve, 180));
    while (pendingEvents.length) {
      pendingEvents.sort((a, b) => (EVENT_PRIORITY[b.type] || 0) - (EVENT_PRIORITY[a.type] || 0) || a.createdAt - b.createdAt);
      const batch = pendingEvents.splice(0);
      const scheduledSymbols = new Set();
      const jobs = [];
      for (const event of batch) {
        if (eventInFlight.has(event.symbol) || scheduledSymbols.has(event.symbol)) {
          pendingEvents.push(event);
          continue;
        }
        scheduledSymbols.add(event.symbol);
        const job = (async () => {
          const settings = await getSettings();
          if (settings.contextualAlertsEnabled !== true || settings.alertsEnabled === false || settings.geminiEnabled === false) return;
          const snapshot = geminiZoneSnapshots.get(event.symbol);
          if (!snapshot?.pair) return;
          // Event monitor only schedules requests; Gemini's route owns all decisions.
          await executeGeminiEvent(event, snapshot);
        })();
        lastGeminiRequestAt.set(event.symbol, Date.now());
        eventInFlight.set(event.symbol, job);
        jobs.push(job.catch(error => console.warn(`[Contextual] ${event.symbol} ${event.type}:`, error.message))
          .finally(() => { if (eventInFlight.get(event.symbol) === job) eventInFlight.delete(event.symbol); }));
      }
      if (jobs.length) await Promise.all(jobs);
      else if (pendingEvents.length) await new Promise(resolve => setTimeout(resolve, 50));
    }
  } finally { drainingEvents = false; }
}

async function inspectExistingCandleEvents(symbol, price, nearest) {
  const now = Date.now();
  if (now - (lastCandlePollAt.get(symbol) || 0) < CANDLE_EVENT_POLL_MS) return;
  lastCandlePollAt.set(symbol, now);
  const candles = await getCandles(symbol, '30m').catch(() => []);
  if (!Array.isArray(candles) || candles.length < 3) return;
  const last = candles[candles.length - 1];
  const candleTime = last?.time ?? last?.timestamp ?? last?.t ?? 'latest';
  const candleKey = `${symbol}:${zoneIdentity(nearest.zone)}:${candleTime}`;
  if (lastCandleEvents.get(symbol) === candleKey) return;
  lastCandleEvents.set(symbol, candleKey);
  let pa;
  try { pa = analyzePriceAction(candles, { isForex: !['BTCUSD', 'ETHUSD'].includes(symbol), timeframe: '30m' }); }
  catch { return; }
  // Existing SMC engine flags request Gemini review only; they do not validate trades.
  const candidates = [
    ['LIQUIDITY_SWEEP', pa?.liquidity?.isSweep || pa?.sweepReversal?.isReversal],
    ['DISPLACEMENT', pa?.displacement?.isDisplacement],
    ['STRUCTURE', !!(pa?.structure?.breakOfStructure || pa?.structure?.changeOfCharacter || pa?.structure?.bos || pa?.structure?.choch)],
    ['REJECTION', !!(pa?.rejection?.type || pa?.rejection?.confirmed || pa?.rejection?.isRejection || pa?.candlePatterns?.patterns?.some(x => /rejection/i.test(String(x))))],
  ];
  for (const [type, detected] of candidates) if (detected) await enqueueGeminiEvent({ symbol, price, type, zone: nearest.zone, candleTime, key: `${symbol}:${zoneIdentity(nearest.zone)}:${type}:${candleTime}`, createdAt: Date.now() });
}

async function inspectDailyZoneInvalidation(symbol) {
  const key = String(symbol || '').toUpperCase();
  const now = Date.now();
  const last = lastCandlePollAt.get(`${key}:4H`) || 0;
  if (now - last < Math.max(CANDLE_EVENT_POLL_MS, 60000)) return;
  lastCandlePollAt.set(`${key}:4H`, now);
  const candles = await getCandles(key, '4h').catch(() => []);
  if (!Array.isArray(candles) || candles.length < 2) return;
  const completed = candles.filter(c => c && c.complete !== false && c.isComplete !== false);
  if (completed.length < 2) return;
  const result = await detectDailyMapBreak(key, completed, calcATR(completed, 14)).catch(() => null);
  if (!result?.invalidatedSides?.length) return;
  const map = result.map;
  registerGeminiZoneSnapshot(key, { ...map, pair: map.pair, lockedForDay: true, restoredFromDailyMap: true });
  for (const side of result.invalidatedSides) {
    const brokenZone = map.pair?.[side];
    await enqueueGeminiEvent({
      symbol: key, price: Number(completed.at(-1)?.close), type: 'ZONE_INVALIDATION',
      zone: brokenZone || { id: `${key}:${side}:broken` }, side,
      key: `${key}:${side}:ZONE_INVALIDATION:${map.day}:${brokenZone?.brokenAt || ''}`, createdAt: now,
    });
  }
}

export async function processGeminiPriceUpdate(symbol, price) {
  const key = String(symbol || '').toUpperCase(), value = Number(price);
  if (!key || !Number.isFinite(value) || value <= 0) return;
  const snapshot = geminiZoneSnapshots.get(key);
  const activeSetup = activeGeminiSetups.get(key);
  if (activeSetup && isSetupInvalidationReviewEvent(activeSetup, value)) {
    const setupKey = `${key}:${activeSetup.tf}:${activeSetup.side}:${activeSetup.entry}:${activeSetup.sl}:SETUP_INVALIDATION_REVIEW`;
    await enqueueGeminiEvent({ symbol: key, price: value, type: 'SETUP_INVALIDATION_REVIEW', zone: snapshot?.pair?.bullish || snapshot?.pair?.bearish || { id: setupKey }, key: setupKey, createdAt: Date.now() });
  }
  if (!snapshot?.pair) {
    const restored = await restoreDailyGeminiZoneSnapshot(key);
    if (!restored?.pair) { lastPrices.set(key, value); return; }
  }
  await inspectDailyZoneInvalidation(key).catch(error => console.warn(`[Contextual] ${key} zone invalidation:`, error.message));
  const activeSnapshot = geminiZoneSnapshots.get(key) || snapshot;
  const nearest = nearestZone(activeSnapshot, value), previous = lastPrices.get(key);
  lastPrices.set(key, value);
  if (!nearest || nearest.distancePct > APPROACH_PCT) {
    lastZoneStates.set(key, { zone: null, inside: false, approaching: false });
    return;
  }
  const transition = classifyZoneTransition(value, nearest.zone, lastZoneStates.get(key), APPROACH_PCT);
  const { zone: id, inside, approaching, entered } = transition;
  const priorTransition = lastZoneStates.get(key);
  lastZoneStates.set(`${key}:prior`, priorTransition || null);
  lastZoneStates.set(key, { zone: id, inside, approaching, price: value, at: Date.now() });
  // A transition into the approach band sends one preparation request for this
  // instrument/zone. Repeated ticks inside the band are deduplicated.
  if (approaching && !inside && previous !== value && !lastEventByKey.has(`${key}:${id}:ZONE_APPROACH:${getUtcMarketDay()}`)) {
    await enqueueGeminiEvent({ symbol: key, price: value, type: 'ZONE_APPROACH', zone: nearest.zone, key: `${key}:${id}:ZONE_APPROACH:${getUtcMarketDay()}`, createdAt: Date.now() });
  }
  if (entered) await enqueueGeminiEvent({ symbol: key, price: value, type: 'ZONE_ENTRY', zone: nearest.zone, key: `${key}:${id}:ZONE_ENTRY:${Date.now()}`, createdAt: Date.now() });
  else if (inside && Date.now() - (lastFallbackCheckAt.get(key) || 0) >= FALLBACK_RECHECK_MS) {
    lastFallbackCheckAt.set(key, Date.now());
    await enqueueGeminiEvent({ symbol: key, price: value, type: 'PERIODIC_RECHECK', zone: nearest.zone, key: `${key}:${id}:PERIODIC_RECHECK:${Math.floor(Date.now() / FALLBACK_RECHECK_MS)}`, createdAt: Date.now() });
  }
  if ((inside || approaching) && previous !== value) await inspectExistingCandleEvents(key, value, nearest);
}

export async function runContextualMonitorOnce() {
  if (running) return;
  running = true;
  try {
    const settings = await getSettings();
    if (settings.contextualAlertsEnabled !== true || settings.alertsEnabled === false || settings.geminiEnabled === false) return;
    const symbols = [...new Set((settings.symbols || []).map(s => String(s).toUpperCase().trim()).filter(Boolean))];
    for (const symbol of symbols) {
      let snapshot = geminiZoneSnapshots.get(symbol);
      if (!snapshot?.pair) {
        await restoreDailyGeminiZoneSnapshot(symbol);
        snapshot = geminiZoneSnapshots.get(symbol);
      }
      const live = getLatestPrice(symbol);
      const price = live?.price ?? snapshot?.currentPrice;
      if (Number.isFinite(Number(price))) await processGeminiPriceUpdate(symbol, Number(price));
    }
  } catch (error) { console.error('[Contextual] lightweight fallback failed:', error.message); }
  finally { running = false; }
}

export function startContextualMonitor() {
  if (timer) return;
  loadState();
  if (!unsubscribePriceTicks) unsubscribePriceTicks = onPriceTick(({ symbol, price }) => {
    processGeminiPriceUpdate(symbol, price).catch(error => console.warn(`[Contextual] tick ${symbol}:`, error.message));
  });
  const ms = Math.max(15000, Number(process.env.CONTEXTUAL_SCAN_INTERVAL_MS || 30000));
  console.info(`[Contextual] independent price-event monitor active; fallback=${Math.round(ms / 1000)}s; zones=${geminiZoneSnapshots.size}`);
  const startupTimer = setTimeout(() => runContextualMonitorOnce(), 5000);
  startupTimer.unref?.();
  timer = setInterval(runContextualMonitorOnce, ms);
  timer.unref?.();
}
