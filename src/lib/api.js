// V7 independent dual-system API: scanner and detail responses contain separate ENGINE and GEMINI results.
// Single source for all frontend <-> backend calls
// BACKGROUND ALERTS: site bell gets TESTING + CONFIRMED + INVALIDATED + EXPIRED + TP2_HIT.
// Telegram stays CONFIRMED-only in backend telegram.js — frontend does NOT filter TESTING here.
export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
export const WS_URL = API_URL.replace('https://', 'wss://').replace('http://', 'ws://');
const BASE = `${API_URL}/api`;

let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_CACHE_TTL = 60000;
let scannerInflight = null;

async function fetchWithTimeout(url, opts = {}, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctrl.signal }); return r; }
  finally { clearTimeout(t); }
}
export function clearScannerCache() { scannerCache = null; scannerCacheTime = 0; }

// Scanner — /api/scanner is mounted to the V7 independent dual-system analysis router.
export async function fetchScanner(force = false) {
  const now = Date.now();
  if (!force && scannerCache && now - scannerCacheTime < SCANNER_CACHE_TTL) {
    return { data: Array.isArray(scannerCache) ? scannerCache : scannerCache.data || [], stale: false, cached: true, generatedAt: scannerCacheTime };
  }
  // Never launch duplicate browser requests. A forced refresh joins the active request.
  if (scannerInflight) return scannerInflight;
  const previous = scannerCache;
  scannerInflight = (async () => {
    try {
      const r = await fetchWithTimeout(`${BASE}/scanner${force ? '?force=true' : ''}`, {}, 180000);
      if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`); }
      const payload = await r.json();
      const data = Array.isArray(payload) ? payload : (payload?.data || []);
      if (data.length) { scannerCache = data; scannerCacheTime = Date.now(); }
      return { data, stale: false, cached: !!payload?.cached, generatedAt: payload?.generatedAt || scannerCacheTime };
    } catch (error) {
      if (previous) return { data: Array.isArray(previous) ? previous : previous.data || [], stale: true, cached: true, generatedAt: scannerCacheTime, refreshError: error.message };
      throw error;
    } finally { scannerInflight = null; }
  })();
  return scannerInflight;
}

export async function fetchAnalysis(symbol, tf = '1H') {
  const safeTf = ['5m','15m','30m','1H','4H'].includes(tf) ? tf : '1H';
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
export async function createHistoryTrade(body) {
  const r = await fetchWithTimeout(`${BASE}/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error || `Save setup ${r.status}`);
  return data;
}
async function errorFrom(r, fallback) {
  const data = await r.json().catch(() => ({}));
  return new Error(data?.error || `${fallback} ${r.status}`);
}
export async function closeHistoryTrade(id, body) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.error) throw new Error(data?.error || `Close ${r.status}`);
  return data;
}
export async function beHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/be`, { method: 'POST' }, 30000);
  if (!r.ok) throw await errorFrom(r, 'BE');
  return r.json().catch(() => ({}));
}
export async function cancelHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/cancel`, { method: 'POST' }, 30000);
  if (!r.ok) throw await errorFrom(r, 'Cancel');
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
  const payload = { symbol: body.symbol || 'XAUUSD', tf: body.tf || '1H', limit: body.limit || 2000, minScore: body.minScore ?? 15, minRR: body.minRR ?? 2.5 };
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
export async function fetchTestSetup(token, chatId, channelId) {
  let local = {};
  try { local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}'); } catch { local = {}; }
  const r = await fetchWithTimeout(`${BASE}/settings/sample-setup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      telegramBotToken: token || local.telegramBotToken || '',
      telegramChatId: chatId || local.telegramChatId || '',
      telegramChannelId: channelId || local.telegramChannelId || '',
    }),
  }, 30000);
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || payload?.ok !== true) throw new Error(payload?.error || payload?.message || `Sample setup failed (${r.status})`);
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

export async function askTradeAdvisor(body) {
  const res = await fetch(`${BASE}/advisor/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data.answer;
}

export async function reviewOpenTradeNow(id) {
  const res = await fetch(`${BASE}/open-trades/${encodeURIComponent(id)}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchRecentTesting() {
  const res = await fetch(`${BASE}/analysis-testing/recent`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
export async function forgetRecentTesting(id) {
  const res = await fetch(`${BASE}/analysis-testing/recent/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function updateHistoryLevels(id, body) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/levels`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.error) throw new Error(data?.error || `Update ${r.status}`);
  return data;
}
