// Captures the exact GEMINI chart levels returned by the existing analysis route.
// It deliberately does not calculate or alter any Entry/SL/TP values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './settings.js';
import { sendTelegram, fmt } from './telegram.js';
import { hasDirectionalRejection, timeframeRow } from './zoneConfirmation.js';

// Quality gate requested: contextual alerts are emitted only from 4H chart ideas.
const ZONE_MAP_TF = '4H';
const ZONE_CONFIRM_TFS = ['30M', '1H', '2H'];
const APPROACH_PCT = Math.max(0.05, Number(process.env.GEMINI_ZONE_APPROACH_PCT || 0.35));
const CONFIRMATION_COOLDOWN_MS = Math.max(60000, Number(process.env.GEMINI_ZONE_CONFIRMATION_COOLDOWN_MS || 240000));
const confirmationLastRun = new Map();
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
  } catch {}
}
function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ sent: [...sent].slice(-MAX_SENT_SETUPS), sentSetups: sentSetups.slice(-MAX_SENT_SETUPS), savedAt: new Date().toISOString() }));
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
async function getAnalysis(base, symbol, tf, zoneConfirmationOnly = false, zoneConfirmationTf = '30M') {
  const mode = zoneConfirmationOnly ? `&zoneConfirmationOnly=1&zoneConfirmationTf=${encodeURIComponent(zoneConfirmationTf)}&refresh=1` : '';
  const url = `${base}/api/analysis/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(tf)}&contextualMonitor=1${mode}`;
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
  const last = confirmationLastRun.get(symbol) || 0;
  if (Date.now() - last < CONFIRMATION_COOLDOWN_MS) return;
  confirmationLastRun.set(symbol, Date.now());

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
  if (await sendTelegram(confirmationMessage(setup))) {
    confirmationSent.add(key);
    if (confirmationSent.size > 1000) confirmationSent.delete(confirmationSent.values().next().value);
    console.info(`[Contextual] zone confirmation delivered ${symbol} ${side} on ${selectedTf}`);
  }
}
async function capture(base, symbol, tf) {
  const currentSettings = await getSettings();
  if (currentSettings.contextualAlertsEnabled !== true || currentSettings.alertsEnabled === false) return;
  const data = await getAnalysis(base, symbol, tf);
  const pairState = data?.geminiZonePair;
  if (tf === ZONE_MAP_TF && pairState?.pair) {
    await confirmAtZone(base, symbol, pairState);
    return; // No generic pre-zone IDEA alert: wait for price to approach a locked 4H zone.
  }
  // A missing valid 4H pair means there is no authorised zone context yet.
  // Do not emit generic contextual ideas while the instrument is between zones.
  return;
}
export async function runContextualMonitorOnce() {
  if (running) return;
  running = true;
  try {
    const settings = await getSettings();
    // OFF is a hard stop: no analysis polling, Telegram alerts, broadcasts, history writes or outcome processing.
    if (settings.contextualAlertsEnabled !== true || settings.alertsEnabled === false) return;
    const symbols = [...new Set((settings.symbols || []).map(s => String(s).toUpperCase().trim()).filter(Boolean))];
    const port = process.env.PORT || 3001;
    const base = process.env.CONTEXTUAL_MONITOR_BASE_URL || `http://127.0.0.1:${port}`;
    for (const symbol of symbols) for (const tf of [ZONE_MAP_TF]) {
      try { await capture(base, symbol, tf); }
      catch (e) { console.warn(`[Contextual] ${symbol} ${tf}:`, e.message); }
    }
  } catch (e) { console.error('[Contextual] monitor cycle failed:', e.message); }
  finally { running = false; }
}
export function startContextualMonitor() {
  if (timer) return;
  loadState();
  const ms = Math.max(120000, Number(process.env.CONTEXTUAL_SCAN_INTERVAL_MS || 120000));
  console.info(`[Contextual] monitoring scanner instruments on ${ZONE_MAP_TF} every ${Math.round(ms/1000)}s`);
  setTimeout(() => runContextualMonitorOnce(), 15000).unref?.();
  timer = setInterval(runContextualMonitorOnce, ms);
  timer.unref?.();
}
