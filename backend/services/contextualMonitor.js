// Captures the exact GEMINI chart levels returned by the existing analysis route.
// It deliberately does not calculate or alter any Entry/SL/TP values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './settings.js';
import { getHistory, addTrade, updateTradeResult, updateTradeMilestones } from './history.js';
import { sendTelegram, fmt } from './telegram.js';

const TIMEFRAMES = ['30m', '1H', '4H'];
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const STATE_FILE = path.join(DATA_DIR, 'contextual-alert-state.json');
const sent = new Set();
let timer = null;
let running = false;
const finite = v => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0;
const normTf = v => String(v || '').toUpperCase() === '30M' ? '30m' : String(v || '').toUpperCase();
function loadState() { try { const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); (j.sent || []).forEach(k => sent.add(k)); } catch {} }
function saveState() { try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify({ sent: [...sent].slice(-2500), savedAt: new Date().toISOString() })); } catch (e) { console.warn('[Contextual] state save failed:', e.message); } }
function stableKey(s) { return [s.symbol, s.tf, s.side, s.entry, s.sl, s.tp1, s.tp2 ?? ''].join('|'); }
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
  const setup = {
    symbol: String(symbol).toUpperCase(), tf, timeframe: tf, entryTf: tf, side, direction: side,
    entry, sl, initialSl: sl, tp1, tp2: finite(tp2) ? tp2 : null,
    rr: Number(gem.rr ?? data.rr) || Math.abs(tp1-entry)/Math.abs(entry-sl),
    score20: gem.score20 ?? gem.score?.total ?? data.score20 ?? null,
    probability: gem.probability ?? data.probability ?? null,
    status: 'CONTEXTUAL', validatedStatus: 'CONTEXTUAL', result: 'OPEN',
    signalOrigin: 'CONTEXTUAL', system: 'CONTEXTUAL', isContextual: true,
    source: 'existing-gemini-chart-idea-levels', detectedAt: new Date().toISOString(),
    livePrice: data.livePrice ?? data.price ?? null,
    reason: 'Captured directly from the existing GEMINI IDEA chart levels; not a confirmed main signal.',
  };
  const key = stableKey(setup);
  if (sent.has(key)) return;
  const id = `CONTEXTUAL-${Buffer.from(key).toString('hex').slice(0, 36)}`;
  const existing = (await getHistory()).find(t => String(t.id) === id);
  if (!existing) {
    await addTrade({ ...setup, id, createdAt: setup.detectedAt, timestamp: setup.detectedAt }, { force: true });
    try { globalThis.__broadcastAlert?.({ ...setup, id, type: 'alert', newStatus: 'CONTEXTUAL', alertType: 'CONTEXTUAL', time: setup.detectedAt, reason: setup.reason }); } catch {}
  }
  const ok = await sendTelegram(message(setup));
  if (ok) { sent.add(key); if (sent.size > 2500) sent.delete(sent.values().next().value); saveState(); }
}
async function evaluateOutcomes() {
  const { getCandles } = await import('./marketData.js');
  const rows = (await getHistory()).filter(t => t.isContextual && String(t.result || 'OPEN').toUpperCase() === 'OPEN');
  for (const trade of rows) {
    try {
      const tf = trade.tf || trade.timeframe || trade.entryTf;
      const candles = await getCandles(trade.symbol, tf, 240);
      const created = new Date(trade.createdAt || trade.detectedAt || 0).getTime();
      const later = candles.filter(c => { const n = Number(c.time ?? c.timestamp ?? c.openTime); const ts = n > 1e12 ? n : n > 1e9 ? n*1000 : new Date(c.time || c.timestamp || 0).getTime(); return Number.isFinite(ts) && ts >= created; });
      const buy = String(trade.side || trade.direction).toUpperCase() === 'BUY';
      const entry = Number(trade.entry), sl = Number(trade.sl), tp1 = Number(trade.tp1);
      if (![entry, sl, tp1].every(Number.isFinite)) continue;
      const tp2 = finite(trade.tp2) ? Number(trade.tp2) : null;
      let outcome = null;
      let activated = false;
      let tp1Recorded = !!trade.contextualMilestones?.tp1HitAt;
      for (const c of later) {
        const hi = Number(c.high), lo = Number(c.low);
        if (![hi,lo].every(Number.isFinite)) continue;
        if (!activated) activated = lo <= entry && hi >= entry;
        if (!activated) continue;
        const stop = buy ? lo <= sl : hi >= sl;
        const firstTarget = buy ? hi >= tp1 : lo <= tp1;
        const secondTarget = tp2 == null ? false : (buy ? hi >= tp2 : lo <= tp2);
        // Conservative OHLC handling: when stop and target are in the same candle, stop wins.
        if (stop) {
          outcome = { result: sl === entry ? 'BE' : 'LOSS', exit: sl, r: sl === entry ? 0 : (buy ? sl-entry : entry-sl)/Math.abs(entry-Number(trade.initialSl ?? sl)) };
          break;
        }
        if (secondTarget) {
          outcome = { result: 'WIN', exit: tp2, r: Math.abs(tp2-entry)/Math.abs(entry-Number(trade.initialSl ?? sl)) };
          break;
        }
        if (firstTarget && !tp1Recorded) {
          tp1Recorded = true;
          await updateTradeMilestones(trade.id, { tp1HitAt: new Date().toISOString(), tp1ExitPrice: tp1 });
          if (tp2 == null) {
            outcome = { result: 'WIN', exit: tp1, r: Math.abs(tp1-entry)/Math.abs(entry-Number(trade.initialSl ?? sl)) };
            break;
          }
        }
      }
      if (outcome) {
        await updateTradeResult(trade.id, outcome.result, outcome.exit, outcome.r);
        try { globalThis.__broadcastAlert?.({ ...trade, type:'alert', isContextual:true, signalOrigin:'CONTEXTUAL', alertType:'CONTEXTUAL_RESULT', status:outcome.result, validatedStatus:outcome.result, newStatus:outcome.result, reason:`Contextual setup automatically resolved: ${outcome.result}${tp1Recorded ? ' · TP1 was also reached' : ''}.`, time:new Date().toISOString() }); } catch {}
      }
    } catch (e) { console.warn('[Contextual] outcome tracking failed:', trade.id, e.message); }
  }
}
export async function runContextualMonitorOnce() {
  if (running) return;
  running = true;
  try {
    const settings = await getSettings();
    await evaluateOutcomes();
    if (settings.contextualAlertsEnabled === false || settings.alertsEnabled === false) return;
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
