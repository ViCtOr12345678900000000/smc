// INTEGRATED: Trim trailing slash, fix default TF, use shared helpers everywhere
export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
export const WS_URL = API_URL.replace('https://', 'wss://').replace('http://', 'ws://');
const BASE = `${API_URL}/api`;

// Frontend cache - Scanner was refetching on every render = 429
let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_CACHE_TTL = 300000; // 5 min, was 60000

// FIXED: Share one in-flight request
// App.jsx + Scanner.jsx both call fetchScanner() at the same time.
// Without this, 2 parallel /api/scanner = 2 x 54s = 108s > 90s timeout = abort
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

export async function fetchScanner(force = false) {
  if (!force && scannerCache && Date.now() - scannerCacheTime < SCANNER_CACHE_TTL) {
    return scannerCache;
  }
  // If a scan is already running, join it instead of starting a second one
  if (scannerInflight) return scannerInflight;

  scannerInflight = (async () => {
    try {
      // Cold scan = 6 symbols x 9s Twelve Data queue = ~60s
      // Was 15000 (default) -> aborted every time -> OFFLINE
      // Now 90000 -> waits for backend to finish
      const r = await fetchWithTimeout(`${BASE}/scanner`, {}, 90000);
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`);
      }
      const data = await r.json();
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
  // INTEGRATED FIX: was '15m' (invalid, backend only allows 30m/1H/4H) -> now '1H'
  const safeTf = ['30m','1H','4H'].includes(tf) ? tf : '1H';
  // Analysis can also hit the 9s queue + MTF (3 timeframes)
  const r = await fetchWithTimeout(`${BASE}/analysis/${symbol}?tf=${safeTf}`, {}, 90000);
  if (!r.ok) throw new Error(`Analysis ${r.status}`);
  return r.json();
}

export async function fetchHistory() {
  const r = await fetchWithTimeout(`${BASE}/history`, {}, 30000);
  if (!r.ok) throw new Error(`History ${r.status}`);
  return r.json();
}

// INTEGRATED: History actions — so HistoryPage doesn't do raw fetch
export async function closeHistoryTrade(id, body) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
  if (!r.ok) throw new Error(`Close ${r.status}`);
  return r.json().catch(()=>({}));
}
export async function beHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/be`, { method: 'POST' }, 30000);
  if (!r.ok) throw new Error(`BE ${r.status}`);
  return r.json().catch(()=>({}));
}
export async function cancelHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}/cancel`, { method: 'POST' }, 30000);
  if (!r.ok) throw new Error(`Cancel ${r.status}`);
  return r.json().catch(()=>({}));
}
export async function deleteHistoryTrade(id) {
  const r = await fetchWithTimeout(`${BASE}/history/${id}`, { method: 'DELETE' }, 30000);
  if (!r.ok) throw new Error(`Delete ${r.status}`);
  return r.json().catch(()=>({}));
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
  const r = await fetchWithTimeout(`${BASE}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(s),
  }, 30000);
  if (!r.ok) throw new Error(`Save settings ${r.status}`);
  return r.json();
}

export async function runBacktest(body) {
  // Backtest replays 500 candles, can take >30s on cold cache
  const r = await fetchWithTimeout(`${BASE}/backtest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, 90000);
  if (!r.ok) throw new Error(`Backtest ${r.status}`);
  return r.json();
}

export async function fetchTestSetup() {
  const r = await fetchWithTimeout(`${BASE}/test-setup`, {}, 15000);
  if (!r.ok) throw new Error(`Test-setup ${r.status}`);
  return r.json();
}