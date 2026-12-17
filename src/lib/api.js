// V9.2 trader API: Engine supplies structural intelligence; Gemini owns 4H reaction zones, price-action analysis and final trade decisions.
// Single source for all frontend <-> backend calls
// BACKGROUND ALERTS: site bell gets TESTING + CONFIRMED + INVALIDATED + EXPIRED + TP2_HIT.
// Telegram stays CONFIRMED-only in backend telegram.js — frontend does NOT filter TESTING here.
export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
export const WS_URL = API_URL.replace('https://', 'wss://').replace('http://', 'ws://');
const BASE = `${API_URL}/api`;

let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_CACHE_TTL = 300000;
let scannerInflight = null;

async function fetchWithTimeout(url, opts = {}, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctrl.signal }); return r; }
  finally { clearTimeout(t); }
}
export function clearScannerCache() { scannerCache = null; scannerCacheTime = 0; }

// Scanner — /api/scanner returns Gemini trader decisions with Engine structural intelligence and explicit Engine fallback status.
export async function fetchScanner(force = false) {
  if (force) {
    // A manual refresh requested during an automatic scan is queued behind it.
    // This avoids duplicate Gemini calls while ensuring the click starts a fresh scan.
    if (scannerInflight) {
      try { await scannerInflight; } catch { /* allow the forced retry below */ }
    }
    scannerCache = null;
    scannerCacheTime = 0;
  }
  if (scannerCache && Date.now() - scannerCacheTime < SCANNER_CACHE_TTL) return scannerCache;
  if (scannerInflight) return scannerInflight;
  scannerInflight = (async () => {
    try {
      const r = await fetchWithTimeout(`${BASE}/scanner${force ? '?force=true' : ''}`, {}, 90000);
      if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`); }
      const data = await r.json();
      scannerCache = data; scannerCacheTime = Date.now();
      return data;
    } finally { scannerInflight = null; }
  })();
  return scannerInflight;
}

export async function fetchAnalysis(symbol, tf = '1H') {
  const safeTf = ['15m','30m','1H','2H','4H'].includes(tf) ? tf : '4H';
  const r = await fetchWithTimeout(`${BASE}/analysis/${symbol}?tf=${safeTf}`, {}, 90000);
  if (!r.ok) throw new Error(`Analysis ${r.status}`);
  return r.json();
}
export async function fetchCandles(symbol, tf = '1H') {
  const r = await fetchWithTimeout(`${BASE}/candles/${symbol}?tf=${tf}`, {}, 30000);
  if (!r.ok) throw new Error(`Candles ${r.status}`);
  return r.json();
}
export async function fetchSystemEvaluations(limit = 500) {
  const r = await fetchWithTimeout(`${BASE}/dual-system/evaluations?limit=${limit}`, {}, 30000);
  if (!r.ok) throw new Error(`Evaluations ${r.status}`);
  return r.json();
}
export async function fetchHistory() {
  const r = await fetchWithTimeout(`${BASE}/history`, {}, 30000);
  if (!r.ok) throw new Error(`History ${r.status}`);
  return r.json();
}
export async function addManualHistoryTrade(trade) {
  const r = await fetchWithTimeout(`${BASE}/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...trade, signalOrigin: 'MANUAL', isManual: true }) }, 30000);
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || payload?.error) throw new Error(payload.error || `Add trade ${r.status}`);
  return payload;
}
export async function setHistoryTradeOutcome(id, result, pnlR) {
  const r = await fetchWithTimeout(`${BASE}/history/${encodeURIComponent(id)}/outcome`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ result, pnlR }) }, 30000);
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || payload?.error) throw new Error(payload.error || `Outcome update ${r.status}`);
  return payload;
}
export async function closeHistoryTrade(id, body) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  if (!r.ok) throw new Error(`Close ${r.status}`);
  return r.json().catch(() => ({}));
}
export async function beHistoryTrade(id, trade) {
  const r = await fetchWithTimeout(`${BASE}/history/${encodeURIComponent(id)}/be`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trade }),
  }, 30000);
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || payload?.error) throw new Error(payload.error || `BE update failed (${r.status})`);
  return payload;
}
export async function cancelHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/cancel`, { method: 'POST' }, 30000);
  if (!r.ok) throw new Error(`Cancel ${r.status}`);
  return r.json().catch(() => ({}));
}
export async function deleteHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}`, { method: 'DELETE' }, 30000);
  if (!r.ok) throw new Error(`Delete ${r.status}`);
  return r.json().catch(() => ({}));
}
export async function cleanHistoryDuplicates() {
  const r = await fetchWithTimeout(`${BASE}/history/duplicates`, { method: 'DELETE' }, 30000);
  if (!r.ok) throw new Error(`Duplicates ${r.status}`);
  return r.json();
}
export async function fetchSettings() {
  const r = await fetchWithTimeout(`${BASE}/settings`, {}, 30000);
  if (!r.ok) throw new Error(`Settings ${r.status}`);
  return r.json();
}
export async function saveSettings(s) {
  const payload = { ...s, alertTelegram: true };
  const r = await fetchWithTimeout(`${BASE}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 30000);
  if (!r.ok) throw new Error(`Save settings ${r.status}`);
  return r.json();
}
export async function runBacktest(body = {}) {
  const payload = { symbol: body.symbol || 'XAUUSD', tf: body.tf || '1H', limit: body.limit || 2000, minScore: body.minScore ?? 75, minRR: body.minRR ?? 1 };
  const r = await fetchWithTimeout(`${BASE}/backtest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 120000);
  if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Backtest ${r.status}: ${txt.slice(0, 120)}`); }
  return r.json();
}
export async function fetchOptimization(body) {
  const r = await fetchWithTimeout(`${BASE}/optimization`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }, 120000);
  if (!r.ok) throw new Error(`Optimization ${r.status}`);
  return r.json();
}

// FIX: Bell was calling GET /api/test-setup with no token -> backend returned false.
// Settings page calls POST /api/settings/sample-setup WITH token -> works.
// Make Bell use the SAME endpoint + SAME payload as Settings.
export async function fetchTestSetup(token, chatId) {
  let local = {};
  try { local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}'); } catch { local = {}; }
  const r = await fetchWithTimeout(`${BASE}/settings/sample-setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      telegramBotToken: token || local.telegramBotToken || '',
      telegramChatId: chatId || local.telegramChatId || '',
    }),
  }, 30000);
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || payload?.ok !== true) throw new Error(payload?.error || payload?.message || `Test-setup failed (${r.status})`);
  return payload;
}

export async function fetchTestTelegram(token, chatId) {
  const local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}');
  const r = await fetchWithTimeout(`${BASE}/settings/test-telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      telegramBotToken: token || local.telegramBotToken || '',
      telegramChatId: chatId || local.telegramChatId || '',
    }),
  }, 30000);
  if (!r.ok) throw new Error(`Test-telegram ${r.status}`);
  return r.json();
}

// ===== LIVE PRICES + BACKGROUND ALERTS — WebSocket =====
// Price: price only, never overwrite status/score/zone.
// Alert: TESTING + CONFIRMED + INVALIDATED + EXPIRED + TP2_HIT all forward to bell + App scannerRows.
// Telegram gating stays in backend — frontend does NOT block TESTING.
let liveWs = null;
let liveListeners = new Set();
let liveReconnectTimer = null;
let liveWanted = false;
function ensureLiveWS() {
  if (liveWs && (liveWs.readyState === WebSocket.OPEN || liveWs.readyState === WebSocket.CONNECTING)) return;
  try { liveWs = new WebSocket(`${WS_URL}/ws`); } catch { scheduleLiveReconnect(); return; }
  liveWs.onopen = () => {
    for (const s of ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY']) {
      try { liveWs.send(JSON.stringify({ type: 'subscribe', symbol: s, tf: '1H' })); } catch {}
    }
  };
  liveWs.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      // SITE BELL: all background status changes pass through
      if (msg.type === 'alert' || msg.alertType) {
        const st = String(msg.validatedStatus || msg.newStatus || msg.status || '').toUpperCase();
        if (['TESTING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(st)) {
          if (!msg.isGeminiPending && !msg.geminiError) {
            liveListeners.forEach(fn => { try { fn({ ...msg, type: 'alert', validatedStatus: st, status: st }); } catch {} });
          }
        }
        return;
      }
      if (msg.type === 'price' || msg.type === 'tick') {
        const symbol = msg.symbol;
        const price = Number(msg.price ?? msg.currentPrice ?? msg.livePrice);
        if (symbol && Number.isFinite(price)) {
          liveListeners.forEach(fn => { try { fn({ type: 'price', symbol, price, priceSource: msg.priceSource || msg.source || null, time: msg.time || Date.now() }); } catch {} });
        }
        return;
      }
      // 'update' carries full decided object — Scanner must NOT take status/score/zone from it.
      // Only extract price from update events; independent system records are updated through their own signal events.
      if (msg.type === 'update') {
        const symbol = msg.symbol;
        const price = Number(msg.price ?? msg.currentPrice);
        if (symbol && Number.isFinite(price)) {
          liveListeners.forEach(fn => { try { fn({ type: 'price', symbol, price, priceSource: msg.priceSource || null, time: Date.now() }); } catch {} });
        }
        // If update is a real Gemini TESTING/CONFIRMED/INVALIDATED, also forward as alert for bell + Previously Confirmed
        const ust = String(msg.validatedStatus || msg.status || msg.engine?.validatedStatus || msg.engine?.status || '').toUpperCase();
        const eng = msg.engine || msg;
        if (['TESTING', 'CONFIRMED', 'INVALIDATED'].includes(ust) && eng?.entry && !eng?.isGeminiPending && !eng?.geminiError) {
          liveListeners.forEach(fn => { try { fn({ ...eng, type: 'alert', validatedStatus: ust, status: ust }); } catch {} });
        }
      }
    } catch {}
  };
  liveWs.onclose = () => { liveWs = null; if (liveWanted) scheduleLiveReconnect(); };
  liveWs.onerror = () => { try { liveWs.close(); } catch {} };
}
function scheduleLiveReconnect() {
  if (liveReconnectTimer) return;
  liveReconnectTimer = setTimeout(() => { liveReconnectTimer = null; if (liveWanted) ensureLiveWS(); }, 3000);
}
export function connectLivePrices(fn) {
  liveListeners.add(fn);
  liveWanted = true;
  ensureLiveWS();
  return () => {
    liveListeners.delete(fn);
    if (!liveListeners.size) {
      liveWanted = false;
      if (liveReconnectTimer) { clearTimeout(liveReconnectTimer); liveReconnectTimer = null; }
      try { liveWs?.close(); } catch {}
      liveWs = null;
    }
  };
}
export async function fetchDailyNews(force = false) {
  const r = await fetchWithTimeout(`${BASE}/news/today${force ? '?refresh=true' : ''}`, {}, 60000);
  if (!r.ok) { const body = await r.json().catch(() => ({})); throw new Error(body.error || `News ${r.status}`); }
  return r.json();
}


// Dedicated conversational assistant endpoint. This is separate from the trading-analysis Gemini pipeline.
export async function sendAssistantMessage(payload) {
  const r = await fetchWithTimeout(`${BASE}/chat/message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  }, 90000);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `AI chat ${r.status}`);
  return data;
}
