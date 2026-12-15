// backend/services/persist.js
// Supabase persistence — CONFIRMED + alerts + scanner survive restart + refresh.
// Render env: SUPABASE_URL + SUPABASE_SECRET_KEY (preferred) or service-role key
// Table: smc_kv (key text pk, value jsonb, updated_at timestamptz)
// If missing, falls back to in-memory (works, won't survive restart).

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const ENABLED = !!(URL && KEY);
export const isSupabaseConfigured = ENABLED;
if (!ENABLED) console.error('⚠️ Supabase not configured — persistence is memory-only; data will NOT survive restart.');

const mem = new Map();

// Keep Supabase writes bounded and ordered per key. This prevents overlapping
// scanner/analysis writes from stampeding the same smc_kv row.
const WRITE_CONCURRENCY = Math.max(1, Number(process.env.SMC_PERSIST_WRITE_CONCURRENCY || 3));
const WRITE_RETRIES = Math.max(0, Math.min(3, Number(process.env.SMC_PERSIST_WRITE_RETRIES ?? 2)));
const writeTails = new Map();
let activeWrites = 0;
const writeWaiters = [];

function keyFromRequest(path, body) {
  if (body?.key) return String(body.key);
  const match = String(path || '').match(/[?&]key=eq\.([^&]+)/);
  if (!match) return 'unknown';
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

async function acquireWriteSlot() {
  if (activeWrites < WRITE_CONCURRENCY) { activeWrites += 1; return; }
  await new Promise(resolve => writeWaiters.push(resolve));
  activeWrites += 1;
}
function releaseWriteSlot() {
  activeWrites = Math.max(0, activeWrites - 1);
  const next = writeWaiters.shift();
  if (next) next();
}
function queueKeyWrite(key, operation) {
  const previous = writeTails.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    await acquireWriteSlot();
    try { return await operation(); }
    finally { releaseWriteSlot(); }
  });
  writeTails.set(key, current);
  current.finally(() => { if (writeTails.get(key) === current) writeTails.delete(key); }).catch(() => {});
  return current;
}

function isRetryable(error) {
  const message = String(error?.message || error);
  return /\b(57014|502|503|504|429)\b|timed? ?out|timeout|fetch failed|ECONNRESET|EAI_AGAIN/i.test(message);
}

async function supa(method, path, body) {
  if (!ENABLED) return null;
  const keyLabel = keyFromRequest(path, body);
  const payloadBytes = body ? Buffer.byteLength(JSON.stringify(body)) : 0;
  const startedAt = Date.now();
  const maxAttempts = ['POST', 'PATCH', 'DELETE'].includes(method.toUpperCase()) ? WRITE_RETRIES + 1 : 1;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(`${URL}/rest/v1/${path}`, {
        method,
        headers: {
          'apikey': KEY,
          'Authorization': `Bearer ${KEY}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation,resolution=merge-duplicates',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        throw new Error(`Supabase ${method} smc_kv key=${keyLabel} failed (${res.status}): ${detail}`);
      }
      const txt = await res.text();
      const result = txt ? JSON.parse(txt) : null;
      if (method !== 'GET') {
        console.log(`[S/R persistence] Supabase ${method} key=${keyLabel} succeeded in ${Date.now() - startedAt}ms${payloadBytes ? `; payload=${payloadBytes} bytes` : ''}${attempt > 1 ? `; attempt=${attempt}` : ''}`);
      }
      return result;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryable(error)) break;
      const delayMs = 300 * (2 ** (attempt - 1));
      console.warn(`[S/R persistence] Supabase write retry key=${keyLabel}; attempt=${attempt}/${maxAttempts}; elapsed=${Date.now() - startedAt}ms; reason=${error.message}; retrying in ${delayMs}ms`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  console.error(`[S/R persistence] Supabase ${method} FAILED key=${keyLabel}; attempts=${maxAttempts}; duration=${Date.now() - startedAt}ms${payloadBytes ? `; payload=${payloadBytes} bytes` : ''}; error=${lastError?.message || lastError}`);
  throw lastError;
}

export async function persistGet(key) {
  if (ENABLED) {
    const rows = await supa('GET', `smc_kv?key=eq.${encodeURIComponent(key)}&select=value`);
    if (rows?.length) return rows[0].value ?? null;
    return null;
  }
  return mem.has(key) ? mem.get(key) : null;
}

export async function persistSet(key, value, ttlSeconds = 0) {
  // TTL handled by callers checking timestamps (same as before) — Supabase stores value as-is.
  if (ENABLED) {
    return queueKeyWrite(String(key), async () => {
      const rows = await supa('POST', 'smc_kv?on_conflict=key', { key, value, updated_at: new Date().toISOString() });
      if (!rows) throw new Error('Supabase did not confirm persistence for ' + key);
      return true;
    });
  }
  mem.set(key, value);
  return true;
}

export async function persistDel(key) {
  if (ENABLED) {
    return queueKeyWrite(String(key), () => supa('DELETE', `smc_kv?key=eq.${encodeURIComponent(key)}`));
  }
  mem.delete(key);
}

export async function saveConfirmed(symbol, signal) {
  await persistSet(`smc:confirmed:${symbol.toUpperCase()}`, { signal, at: Date.now() }, 4 * 60 * 60);
}
export async function loadConfirmed(symbol) {
  const data = await persistGet(`smc:confirmed:${symbol.toUpperCase()}`);
  if (!data) return null;
  if (Date.now() - (data.at || 0) > 4 * 60 * 60 * 1000) {
    await persistDel(`smc:confirmed:${symbol.toUpperCase()}`);
    return null;
  }
  return data;
}
export async function clearConfirmed(symbol) {
  await persistDel(`smc:confirmed:${symbol.toUpperCase()}`);
}

// ✅ FIX: Dedupe — same symbol + status + entry + alertType within 60s = same alert.
// This is what stops the Sample double-save (checkAndAlert + explicit saveAlert in server.js)
// from creating 2 identical rows in Alert History.
function isDuplicateAlert(list, alert) {
  if (!list?.length || !alert) return false;
  const top = list[0];
  if (!top) return false;
  const sameSymbol = String(top.symbol || '').toUpperCase() === String(alert.symbol || '').toUpperCase();
  const sameStatus = String(top.validatedStatus || top.status || '') === String(alert.validatedStatus || alert.status || '');
  const sameType = String(top.alertType || '') === String(alert.alertType || '');
  const sameEntry = Number(top.entry ?? -1) === Number(alert.entry ?? -1);
  const sameSample = Boolean(top.isSample) === Boolean(alert.isSample);
  const recent = Date.now() - Number(top.savedAt || top.time || 0) < 60000;
  // time can be ISO string — handle both
  const topTime = typeof top.time === 'string' ? new Date(top.time).getTime() : Number(top.time || 0);
  const recentISO = topTime && (Date.now() - topTime < 60000);
  return sameSymbol && sameStatus && sameType && sameEntry && sameSample && (recent || recentISO);
}

export async function saveAlert(alert) {
  if (!alert || !alert.symbol) return false;
  let list = (await persistGet('smc:alerts')) || [];
  // ✅ FIX: Supabase can return a string if corrupted — reset instead of crashing .unshift
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) list = [];
  // ✅ FIX: Don't save the same alert twice within 60s
  if (isDuplicateAlert(list, alert)) {
    console.log(`⏭️ saveAlert skipped duplicate ${alert.symbol} ${alert.validatedStatus || alert.status} @ ${alert.entry}`);
    return false;
  }
  // ✅ FIX: Normalise time + keep isSample tag so frontend can show 🧪 SAMPLE
  const clean = {
    ...alert,
    symbol: String(alert.symbol || '').toUpperCase(),
    // Gemini reason wins — keep alertReason + aiExplanation both so telegram.js pickReason() works
    alertReason: alert.alertReason || alert.aiExplanation || alert.reasoningFor || alert.reason || '',
    aiExplanation: alert.aiExplanation || alert.alertReason || alert.reasoningFor || alert.reason || null,
    isSample: Boolean(alert.isSample || false),
    time: alert.time || new Date().toISOString(),
    savedAt: Date.now(),
  };
  list.unshift(clean);
  await persistSet('smc:alerts', list.slice(0, 100));
  return true;
}

export async function loadAlerts(limit = 50) {
  const list = (await persistGet('smc:alerts')) || [];
  if (typeof list === 'string') {
    try { const parsed = JSON.parse(list); return Array.isArray(parsed) ? parsed.slice(0, limit) : []; } catch { return []; }
  }
  return Array.isArray(list) ? list.slice(0, limit) : [];
}

// ✅ NEW: Clear history — useful when testing Sample over and over
export async function clearAlerts() {
  await persistDel('smc:alerts');
  mem.delete('smc:alerts');
  return true;
}

export async function saveStaticSR(symbol, snapshot) {
  if (!symbol || !snapshot) return false;
  const sym = String(symbol).toUpperCase();
  const savedAt = new Date().toISOString();
  // Persist each timeframe independently so weekly/daily/1H levels can be queried
  // and retained even when another timeframe is refreshed.
  const frames = { WEEKLY: snapshot.weekly || [], DAILY: snapshot.daily || [], '1H': snapshot.h1 || snapshot.H1 || [] };
  for (const [timeframe, levels] of Object.entries(frames)) {
    await persistSet(`smc:static-sr:${sym}:${timeframe}`, { symbol: sym, timeframe, levels, snapshotAt: savedAt });
  }
  await persistSet(`smc:static-sr:${sym}:LATEST`, { symbol: sym, snapshot, savedAt });
  return true;
}
export async function loadStaticSR(symbol, timeframe = 'LATEST') {
  const tf = String(timeframe || 'LATEST').toUpperCase();
  return persistGet(`smc:static-sr:${String(symbol).toUpperCase()}:${tf}`);
}
export async function saveZoneSnapshot(symbol, snapshot) {
  if (!symbol || !snapshot) return false;
  const sym = String(symbol).toUpperCase();
  const record = { symbol: sym, snapshot, savedAt: new Date().toISOString() };
  await persistSet(`smc:zones:${sym}:LATEST`, record);
  return true;
}
export async function loadZoneSnapshot(symbol) { return persistGet(`smc:zones:${String(symbol).toUpperCase()}:LATEST`); }


// Durable, category-separated zone lifecycle registry. Existing identities are retained
// across candle-window refreshes; a zone flips only after two closed-candle closes
// beyond its far boundary plus an ATR buffer.
const ZONE_CATEGORIES = ['SUPPORT_RESISTANCE','REACTION','ORDER_BLOCK','FVG'];
const zoneKey = (symbol, category) => `smc:zone-registry:${String(symbol).toUpperCase()}:${category}`;
function zoneIdentity(z, category, tf) {
  const origin = z.originTime ?? z.time ?? z.createdAt ?? z.timestamp ?? z.idx ?? z.index ?? 'na';
  const lo = Number(z.low ?? z.price), hi = Number(z.high ?? z.price);
  const px = Number.isFinite(lo) && Number.isFinite(hi) ? `${lo.toFixed(8)}:${hi.toFixed(8)}` : String(z.price ?? 'na');
  return String(z.id || `${category}:${tf}:${origin}:${px}`).replace(/[^a-zA-Z0-9:_-]/g, '_');
}
function normalizedZone(z, category, tf, now) {
  const type = String(z.currentType || z.type || z.kind || category).toUpperCase();
  const low = Number(z.low ?? z.price), high = Number(z.high ?? z.price);
  return { ...z, id: zoneIdentity(z, category, tf), category, tf: z.tf || tf,
    low: Number.isFinite(low) ? Math.min(low, high) : low,
    high: Number.isFinite(high) ? Math.max(low, high) : high,
    originalType: z.originalType || type, currentType: type,
    lifecycle: z.lifecycle || z.status || 'ACTIVE', firstSeenAt: z.firstSeenAt || now,
    lastSeenAt: now, history: Array.isArray(z.history) ? z.history : [] };
}
function applyZoneBreak(zone, candles, atr, now) {
  if (!['SUPPORT_RESISTANCE','REACTION'].includes(zone.category) || !candles?.length) return zone;
  const recent = candles.slice(-2);
  if (recent.length < 2) return zone;
  const buffer = Math.max(Number(atr || 0) * 0.15, Math.abs(Number(zone.low || zone.price || 1)) * 0.00005);
  const support = ['SUPPORT','BULLISH_REACTION','DEMAND'].includes(zone.currentType);
  const broken = support ? recent.every(c => Number(c.close) < Number(zone.low) - buffer)
    : recent.every(c => Number(c.close) > Number(zone.high) + buffer);
  if (!broken) return zone;
  const nextType = support
    ? (zone.category === 'REACTION' ? 'BEARISH_REACTION' : 'RESISTANCE')
    : (zone.category === 'REACTION' ? 'BULLISH_REACTION' : 'SUPPORT');
  if (zone.currentType === nextType && zone.lifecycle === 'FLIPPED') return zone;
  return { ...zone, currentType: nextType, type: nextType, lifecycle: 'FLIPPED', status: 'FLIPPED',
    brokenAt: zone.brokenAt || now, flippedAt: now, breakCount: Number(zone.breakCount || 0) + 1,
    history: [...zone.history, { event: 'CONFIRMED_BREAK_AND_FLIP', from: zone.currentType, to: nextType, at: now }].slice(-20) };
}
export async function saveZoneRegistry(symbol, { timeframe = '1H', candles = [], atr = 0, categories = {} } = {}) {
  if (!symbol) return {};
  const now = new Date().toISOString(), output = {};
  for (const category of ZONE_CATEGORIES) {
    const incoming = (categories[category] || []).filter(Boolean).map(z => normalizedZone(z, category, timeframe, now));
    const prior = await persistGet(zoneKey(symbol, category));
    const map = new Map((Array.isArray(prior) ? prior : []).map(z => [z.id, z]));
    for (const fresh of incoming) {
      const old = map.get(fresh.id);
      let merged = old ? { ...old, ...fresh, originalType: old.originalType || fresh.originalType,
        firstSeenAt: old.firstSeenAt || fresh.firstSeenAt,
        history: old.history || fresh.history,
        touchedAt: fresh.touched ? now : (old.touchedAt || null),
        touchCount: Math.max(Number(old.touchCount || 0), Number(fresh.touches || fresh.touchCount || 0)) } : fresh;
      merged = applyZoneBreak(merged, candles, atr, now);
      map.set(merged.id, merged);
    }
    // Keep absent zones: they may be historical, broken, or outside the current candle window.
    const list = [...map.values()].sort((a,b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt))).slice(0, 160);
    await persistSet(zoneKey(symbol, category), list);
    output[category] = list;
  }
  return output;
}
export async function loadZoneRegistry(symbol) {
  const entries = await Promise.all(ZONE_CATEGORIES.map(async category => [category, (await persistGet(zoneKey(symbol, category))) || []]));
  return Object.fromEntries(entries);
}

export async function saveSignalSnapshot(signal) {
  if (!signal?.symbol) return false;
  const origin = String(signal.signalOrigin || signal.system || 'UNKNOWN').toUpperCase();
  const id = String(signal.id || `${origin}-${signal.symbol}-${signal.confirmedAt || Date.now()}`);
  await persistSet(`smc:signal:${origin}:${id}`, { ...signal, id, signalOrigin: origin, persistedAt: new Date().toISOString() });
  return true;
}
export async function loadSignalSnapshot(id, origin = 'GEMINI') {
  return persistGet(`smc:signal:${String(origin).toUpperCase()}:${String(id)}`);
}
export async function saveServerAlertState(state) {
  await persistSet('smc:server-alert-state:v1', { ...state, savedAt: new Date().toISOString() });
  return true;
}
export async function loadServerAlertState() { return persistGet('smc:server-alert-state:v1'); }


export async function saveScanner(payload) {
  await persistSet('smc:scanner', payload, 300);
}
export async function loadScanner() {
  const data = await persistGet('smc:scanner');
  if (!data) return null;
  if (Date.now() - (data.timestamp || 0) > 300000) return null;
  return data;
}


// Clear only analytics/testing collections. Preserve trade journal, settings,
// scanner configuration, market data, S/R and zone registries.
export async function clearAnalyticsData() {
  const [alerts, evaluations, alertState, scanner] = await Promise.all([
    persistGet('smc:alerts'),
    persistGet('smc:dual-system:evaluations:v1'),
    persistGet('smc:server-alert-state:v1'),
    persistGet('smc:scanner'),
  ]);
  await Promise.all([
    persistDel('smc:alerts'),
    persistDel('smc:dual-system:evaluations:v1'),
    persistDel('smc:server-alert-state:v1'),
    persistDel('smc:scanner'),
  ]);
  return {
    alerts: Array.isArray(alerts) ? alerts.length : 0,
    evaluations: Array.isArray(evaluations) ? evaluations.length : 0,
    alertState: alertState ? 1 : 0,
    scannerCache: scanner ? 1 : 0,
  };
}

export default { persistGet, persistSet, persistDel, saveConfirmed, loadConfirmed, clearConfirmed, saveAlert, loadAlerts, clearAlerts, saveScanner, loadScanner, saveStaticSR, loadStaticSR, saveZoneSnapshot, loadZoneSnapshot, saveZoneRegistry, loadZoneRegistry, saveSignalSnapshot, loadSignalSnapshot, saveServerAlertState, loadServerAlertState };
