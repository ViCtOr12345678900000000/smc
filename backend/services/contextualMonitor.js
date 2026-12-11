// Captures the exact GEMINI chart levels returned by the existing analysis route.
// It deliberately does not calculate or alter any Entry/SL/TP values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './settings.js';
import { sendTelegram, fmt } from './telegram.js';

// Quality gate requested: contextual alerts are emitted only from 4H chart ideas.
const TIMEFRAMES = ['4H'];
const MIN_CONTEXTUAL_SCORE_4H = 14;
const MIN_CONTEXTUAL_PROBABILITY = 50;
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
async function getAnalysis(base, symbol, tf) {
  const url = `${base}/api/analysis/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(tf)}&contextualMonitor=1`;
  const response = await fetch(url, { headers: { 'x-contextual-monitor': '1' }, signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`analysis HTTP ${response.status}`);
  return response.json();
}
async function capture(base, symbol, tf) {
  const currentSettings = await getSettings();
  if (currentSettings.contextualAlertsEnabled !== true || currentSettings.alertsEnabled === false) return;
  const data = await getAnalysis(base, symbol, tf);
  const gem = data?.systems?.gemini || (data?.signalOrigin === 'GEMINI' ? data : null);
  if (!gem) return;
  // Match ChartPanel's exact source selection and value fallback for GEMINI IDEA overlays.
  const chartStatus = String(gem.validatedStatus || gem.status || data.validatedStatus || data.status || '').toUpperCase();
  if (chartStatus === 'CONFIRMED') return; // confirmed chart entries belong to the main signal flow, not contextual alerts.
  const entry = Number(gem.entry ?? data.entry);
  const sl = Number(gem.sl ?? data.sl ?? data.invalidation);
  const tp1 = Number(gem.tp1 ?? data.tp1);
  const tp2 = Number(gem.tp2 ?? data.tp2);
  if (![entry, sl, tp1].every(finite)) return;
  const sideRaw = String(gem.side || gem.direction || data.side || data.direction || '').toUpperCase();
  const side = sideRaw.includes('BUY') || sideRaw.includes('BULL') ? 'BUY' : sideRaw.includes('SELL') || sideRaw.includes('BEAR') ? 'SELL' : null;
  if (!side) return;
  if ((side === 'BUY' && !(sl < entry && tp1 > entry)) || (side === 'SELL' && !(sl > entry && tp1 < entry))) return;
  const score20 = metricNumber(gem.score20 ?? gem.score?.total ?? data.score20 ?? data.score?.total);
  const probability = metricNumber(gem.probability ?? data.probability);
  // Missing metrics are not treated as passing: only explicitly qualified 4H ideas alert.
  if (score20 === null || score20 < MIN_CONTEXTUAL_SCORE_4H) {
    console.info(`[Contextual] filtered ${symbol} ${tf}: score ${score20 ?? 'unavailable'}/${20}; minimum ${MIN_CONTEXTUAL_SCORE_4H}/20`);
    return;
  }
  if (probability === null || probability < MIN_CONTEXTUAL_PROBABILITY) {
    console.info(`[Contextual] filtered ${symbol} ${tf}: probability ${probability ?? 'unavailable'}%; minimum ${MIN_CONTEXTUAL_PROBABILITY}%`);
    return;
  }
  const setup = {
    symbol: String(symbol).toUpperCase(), tf, timeframe: tf, entryTf: tf, side, direction: side,
    entry, sl, initialSl: sl, tp1, tp2: finite(tp2) ? tp2 : null,
    rr: Number(gem.rr ?? data.rr) || Math.abs(tp1-entry)/Math.abs(entry-sl),
    score20,
    probability,
    status: 'CONTEXTUAL', validatedStatus: 'CONTEXTUAL', result: 'OPEN',
    signalOrigin: 'CONTEXTUAL', system: 'CONTEXTUAL', isContextual: true,
    source: 'existing-gemini-chart-idea-levels', detectedAt: new Date().toISOString(),
    livePrice: data.livePrice ?? data.price ?? null,
    reason: 'Captured directly from the existing GEMINI IDEA chart levels; not a confirmed main signal.',
  };
  const key = stableKey(setup);
  if (sent.has(key) || sentSetups.some(previous => similarSetup(previous, setup))) {
    console.info(`[Contextual] suppressed repeat/near-duplicate: ${symbol} ${tf} ${side}`);
    return;
  }
  const id = `CONTEXTUAL-${Buffer.from(key).toString('hex').slice(0, 36)}`;
  const latestSettings = await getSettings();
  if (latestSettings.contextualAlertsEnabled !== true || latestSettings.alertsEnabled === false) return;
  const ok = await sendTelegram(message(setup));
  if (!ok) return;
  // Persist the dedupe marker immediately after successful delivery, so a later
  // database hiccup cannot cause the same Telegram alert to be sent again.
  rememberSent(setup, key);
  try { globalThis.__broadcastAlert?.({ ...setup, id, type: 'alert', newStatus: 'CONTEXTUAL', alertType: 'CONTEXTUAL', time: setup.detectedAt, reason: setup.reason }); } catch {}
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
    for (const symbol of symbols) for (const tf of TIMEFRAMES) {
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
  console.info(`[Contextual] monitoring scanner instruments on ${TIMEFRAMES.join(', ')} every ${Math.round(ms/1000)}s`);
  setTimeout(() => runContextualMonitorOnce(), 15000).unref?.();
  timer = setInterval(runContextualMonitorOnce, ms);
  timer.unref?.();
}
