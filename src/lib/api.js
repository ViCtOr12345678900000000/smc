export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';
export const WS_URL = API_URL.replace('http://', 'ws://').replace('https://', 'wss://');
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

export async function fetchAnalysis(symbol, tf = '15m') {
  // Analysis can also hit the 9s queue + MTF (3 timeframes)
  const r = await fetchWithTimeout(`${BASE}/analysis/${symbol}?tf=${tf}`, {}, 90000);
  if (!r.ok) throw new Error(`Analysis ${r.status}`);
  return r.json();
}

export async function fetchHistory() {
  const r = await fetchWithTimeout(`${BASE}/history`);
  if (!r.ok) throw new Error(`History ${r.status}`);
  return r.json();
}

export async function fetchSettings() {
  const r = await fetchWithTimeout(`${BASE}/settings`);
  if (!r.ok) throw new Error(`Settings ${r.status}`);
  return r.json();
}

export async function saveSettings(s) {
  const r = await fetchWithTimeout(`${BASE}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(s),
  });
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