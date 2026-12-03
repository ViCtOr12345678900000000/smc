// INTEGRATED api.js — single source for all frontend <-> backend calls
// - Scanner: cached + deduped, never 2 parallel scans. Refresh = fetchScanner(true) bypasses cache.
// - Backtest: matches services/backtest.js { symbol, tf, limit, minScore, minRR }, 120s timeout for 2000 bars
// - All calls: shared timeout helper, no raw fetch in pages

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
export const WS_URL = API_URL.replace('https://', 'wss://').replace('http://', 'ws://');
const BASE = `${API_URL}/api`;

// --- Scanner cache + in-flight dedup ---
let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_CACHE_TTL = 300000; // 5 min — matches backend scannerCache
let scannerInflight = null;

async function fetchWithTimeout(url, opts = {}, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    return r;
  } finally { clearTimeout(t); }
}

export function clearScannerCache() { scannerCache = null; scannerCacheTime = 0; }

// INTEGRATED: fetchScanner(force = false)
// - force=false (mount + 60s poll): return 5-min cache instantly, join in-flight if scanning.
//   Old bug: App.jsx + Scanner.jsx both called fetchScanner(true) at same time = 2x 60s scans = abort.
// - force=true (Refresh button in Scanner.jsx): clear cache, start/join a fresh scan.
//   Old bug: fetchScanner() took NO arg, so Refresh returned cached data and looked broken.
export async function fetchScanner(force = false) {
  if (force) {
    scannerCache = null;
    scannerCacheTime = 0;
    if (scannerInflight) return scannerInflight;
  }
  if (scannerCache && Date.now() - scannerCacheTime < SCANNER_CACHE_TTL) {
    return scannerCache;
  }
  if (scannerInflight) return scannerInflight;

  scannerInflight = (async () => {
    try {
      const r = await fetchWithTimeout(`${BASE}/scanner`, {}, 90000);
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`);
      }
      const data = await r.json();
      // Backend returns { data, cached, timestamp } — cache the whole payload, Scanner.jsx reads .data
      scannerCache = data;
      scannerCacheTime = Date.now();
      return data;
    } finally {
      scannerInflight = null;
    }
  })();
  return scannerInflight;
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
  // INTEGRATED: Telegram ALWAYS ON — force here too, so no caller can save false
  const payload = { ...s, alertTelegram: true };
  const r = await fetchWithTimeout(`${BASE}/settings`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, 30000);
  if (!r.ok) throw new Error(`Save settings ${r.status}`);
  return r.json();
}

// INTEGRATED: Backtest — matches backend/routes/backtest.js + services/backtest.js
// Payload: { symbol, tf, limit, minScore, minRR } — defaults here = frozen live rules
// Timeout 120s: 2000 bars replay can take >90s on cold Twelve Data cache
export async function runBacktest(body = {}) {
  const payload = {
    symbol: body.symbol || 'XAUUSD',
    tf: body.tf || '1H',
    limit: body.limit || 2000,
    minScore: body.minScore ?? 15,
    minRR: body.minRR ?? 2.5,
  };
  const r = await fetchWithTimeout(`${BASE}/backtest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, 120000);
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    throw new Error(`Backtest ${r.status}: ${txt.slice(0, 120)}`);
  }
  return r.json();
}

export async function fetchOptimization(body) {
  const r = await fetchWithTimeout(`${BASE}/optimization`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  }, 120000);
  if (!r.ok) throw new Error(`Optimization ${r.status}`);
  return r.json();
}

export async function fetchTestSetup() {
  const r = await fetchWithTimeout(`${BASE}/test-setup`, {}, 15000);
  if (!r.ok) throw new Error(`Test-setup ${r.status}`);
  return r.json();
}