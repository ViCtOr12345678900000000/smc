// INTEGRATED api.js — single source for all frontend <-> backend calls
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

export async function fetchScanner(force = false) {
  if (force) {
    scannerCache = null; scannerCacheTime = 0;
    if (scannerInflight) return scannerInflight;
  }
  if (scannerCache && Date.now() - scannerCacheTime < SCANNER_CACHE_TTL) return scannerCache;
  if (scannerInflight) return scannerInflight;
  scannerInflight = (async () => {
    try {
      const r = await fetchWithTimeout(`${BASE}/scanner`, {}, 90000);
      if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`); }
      const data = await r.json();
      scannerCache = data; scannerCacheTime = Date.now();
      return data;
    } finally { scannerInflight = null; }
  })();
  return scannerInflight;
}

// ===== NEW: SINGLE SOURCE OF TRUTH FOR AI SIGNALS =====
// Backend /api/signals returns ONLY printed CONFIRMED signals.
// App.jsx must use this, not a raw fetch with a different base URL.
export async function fetchSignals() {
  const r = await fetchWithTimeout(`${BASE}/signals`, {}, 30000);
  if (!r.ok) throw new Error(`Signals ${r.status}`);
  const j = await r.json();
  return Array.isArray(j) ? j : (j?.data || []);
}

export async function fetchScannerLast() {
  const r = await fetchWithTimeout(`${BASE}/scanner/last`, {}, 30000);
  if (!r.ok) throw new Error(`ScannerLast ${r.status}`);
  return r.json();
}

export async function fetchAnalysis(symbol, tf = '1H') {
  const safeTf = ['5m','15m','30m','1H','4H'].includes(tf) ? tf : '1H';
  const r = await fetchWithTimeout(`${BASE}/analysis/${symbol}?tf=${safeTf}`, {}, 90000);
  if (!r.ok) throw new Error(`Analysis ${r.status}`);
  return r.json();
}

export async function fetchSignal(symbol) {
  const r = await fetchWithTimeout(`${BASE}/signal/${symbol}`, {}, 90000);
  if (!r.ok) throw new Error(`Signal ${r.status}`);
  return r.json();
}

export async function fetchCandles(symbol, tf = '1H') {
  const r = await fetchWithTimeout(`${BASE}/candles/${symbol}?tf=${tf}`, {}, 30000);
  if (!r.ok) throw new Error(`Candles ${r.status}`);
  return r.json();
}

export async function fetchHistory() {
  const r = await fetchWithTimeout(`${BASE}/history`, {}, 30000);
  if (!r.ok) throw new Error(`History ${r.status}`);
  return r.json();
}
export async function closeHistoryTrade(id, body) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  if (!r.ok) throw new Error(`Close ${r.status}`);
  return r.json().catch(() => ({}));
}
export async function beHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/be`, { method: 'POST' }, 30000);
  if (!r.ok) throw new Error(`BE ${r.status}`);
  return r.json().catch(() => ({}));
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
export async function fetchTestSetup() {
  const r = await fetchWithTimeout(`${BASE}/test-setup`, {}, 15000);
  if (!r.ok) throw new Error(`Test-setup ${r.status}`);
  return r.json();
}

// ===== INTEGRATED: LIVE PRICES — WebSocket, NO Gemini, NO fetch =====
// Usage: const stop = connectLivePrices((tick) => setPrice(tick.price))
// tick = { type:'price', symbol:'XAUUSD', price:3708.12, priceSource:'OANDA', time:123 }
let liveWs = null;
let liveListeners = new Set();
let liveReconnectTimer = null;
let liveWanted = false;

function ensureLiveWS() {
  if (liveWs && (liveWs.readyState === WebSocket.OPEN || liveWs.readyState === WebSocket.CONNECTING)) return;
  try {
    liveWs = new WebSocket(`${WS_URL}/ws`);
  } catch { scheduleLiveReconnect(); return; }
  liveWs.onopen = () => {
    // Subscribe to all 6 — backend broadcasts price for subscribed symbols
    for (const s of ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY']) {
      try { liveWs.send(JSON.stringify({ type: 'subscribe', symbol: s, tf: '1H' })); } catch {}
    }
  };
  liveWs.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'price' || msg.type === 'tick' || msg.type === 'update') {
        const symbol = msg.symbol;
        const price = Number(msg.price ?? msg.currentPrice ?? msg.livePrice);
        if (symbol && Number.isFinite(price)) {
          const tick = { type: 'price', symbol, price, priceSource: msg.priceSource || msg.source || null, time: msg.time || Date.now() };
          liveListeners.forEach(fn => { try { fn(tick); } catch {} });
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