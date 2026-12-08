// backend/services/persist.js
// Supabase persistence — CONFIRMED + alerts + scanner survive restart + refresh.
// Render env: SUPABASE_URL + SUPABASE_SECRET_KEY (preferred) or service-role key
// Table: smc_kv (key text pk, value jsonb, updated_at timestamptz)
// Missing Supabase configuration falls back to in-memory only; callers can inspect isSupabaseConfigured.

const URL = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const ENABLED = !!(URL && KEY);
export const isSupabaseConfigured = ENABLED;
if (!ENABLED) console.error('⚠️ Supabase not configured — persistence is memory-only; data will NOT survive restart.');

const mem = new Map();

async function supa(method, path, body) {
  if (!ENABLED) return null;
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
    });
    if (!res.ok) { const detail=(await res.text()).slice(0,500); throw new Error(`Supabase ${method} ${path} failed (${res.status}): ${detail}`); }
    const txt = await res.text();
    if (!txt) return null;
    return JSON.parse(txt);
  } catch (e) { console.error(`Supabase ${method} ${path} failed:`, e.message); throw e; }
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
  // TTL handled by callers checking timestamps (same as before) — Supabase stores value as-is
  if (ENABLED) {
    const rows = await supa('POST', 'smc_kv?on_conflict=key', { key, value, updated_at: new Date().toISOString() });
    if (!rows) throw new Error('Supabase did not confirm persistence for ' + key);
  } else { mem.set(key, value); }
  return true;
}

export async function persistDel(key) {
  if (ENABLED) await supa('DELETE', `smc_kv?key=eq.${encodeURIComponent(key)}`);
  else mem.delete(key);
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
  if (!symbol || !snapshot || typeof snapshot !== 'object') return false;
  const sym = String(symbol).toUpperCase();
  const savedAt = new Date().toISOString();
  // Each timeframe is an independent durable record. Persist empty arrays too:
  // an empty calculation is still a valid snapshot, not a missing save operation.
  const frames = { WEEKLY: snapshot.weekly ?? [], DAILY: snapshot.daily ?? [], '1H': snapshot.h1 ?? snapshot.H1 ?? [] };
  for (const [timeframe, levels] of Object.entries(frames)) {
    if (!Array.isArray(levels)) throw new TypeError(`Static S/R ${timeframe} levels must be an array`);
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

export default { persistGet, persistSet, persistDel, saveConfirmed, loadConfirmed, clearConfirmed, saveAlert, loadAlerts, clearAlerts, saveScanner, loadScanner, saveStaticSR, loadStaticSR, saveZoneSnapshot, loadZoneSnapshot, saveSignalSnapshot, loadSignalSnapshot, saveServerAlertState, loadServerAlertState };
