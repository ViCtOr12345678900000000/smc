export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';
export const WS_URL = API_URL.replace('http://', 'ws://').replace('https://', 'wss://');
const BASE = `${API_URL}/api`;

// Frontend cache - Scanner was refetching on every render = 429
let scannerCache = null;
let scannerCacheTime = 0;
const SCANNER_CACHE_TTL = 60000; // 60s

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
  const r = await fetchWithTimeout(`${BASE}/scanner`);
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    throw new Error(`Scanner ${r.status}: ${txt.slice(0, 120)}`);
  }
  const data = await r.json();
  scannerCache = data;
  scannerCacheTime = Date.now();
  return data;
}

export async function fetchAnalysis(symbol, tf = '15m') {
  const r = await fetchWithTimeout(`${BASE}/analysis/${symbol}?tf=${tf}`);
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
  const r = await fetchWithTimeout(`${BASE}/backtest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, 30000);
  if (!r.ok) throw new Error(`Backtest ${r.status}`);
  return r.json();
}

export async function fetchTestSetup() {
  const r = await fetchWithTimeout(`${BASE}/test-setup`, {}, 15000);
  if (!r.ok) throw new Error(`Test-setup ${r.status}`);
  return r.json();
}