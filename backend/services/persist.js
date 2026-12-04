// backend/services/persist.js
// Upstash persistence — CONFIRMED + alerts + scanner survive restart + refresh.
// Render env: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
// If missing, falls back to in-memory (works, won't survive restart).

const URL = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const ENABLED = !!(URL && TOKEN);
if (!ENABLED) console.log('⚠️ Upstash not configured — in-memory only');

const mem = new Map();

async function upstash(cmd, ...args) {
  if (!ENABLED) return null;
  try {
    const res = await fetch(`${URL}/${cmd}/${args.map(a => encodeURIComponent(a)).join('/')}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const data = await res.json();
    return data?.result ?? null;
  } catch (e) { console.log(`Upstash ${cmd} failed:`, e.message); return null; }
}

export async function persistGet(key) {
  if (ENABLED) {
    const raw = await upstash('get', key);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return raw; }
  }
  return mem.has(key) ? mem.get(key) : null;
}

export async function persistSet(key, value, ttlSeconds = 0) {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (ENABLED) {
    if (ttlSeconds > 0) await upstash('setex', key, ttlSeconds, str);
    else await upstash('set', key, str);
  }
  mem.set(key, value);
  return true;
}

export async function persistDel(key) {
  if (ENABLED) await upstash('del', key);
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
  // ✅ FIX: Upstash can return a string if corrupted — reset instead of crashing .unshift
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

export async function saveScanner(payload) {
  await persistSet('smc:scanner', payload, 300);
}
export async function loadScanner() {
  const data = await persistGet('smc:scanner');
  if (!data) return null;
  if (Date.now() - (data.timestamp || 0) > 300000) return null;
  return data;
}

export default { persistGet, persistSet, persistDel, saveConfirmed, loadConfirmed, clearConfirmed, saveAlert, loadAlerts, clearAlerts, saveScanner, loadScanner };
