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

export async function saveAlert(alert) {
  let list = (await persistGet('smc:alerts')) || [];
  if (!Array.isArray(list)) list = [];
  list.unshift({ ...alert, savedAt: Date.now() });
  await persistSet('smc:alerts', list.slice(0, 100));
}
export async function loadAlerts(limit = 50) {
  const list = (await persistGet('smc:alerts')) || [];
  return Array.isArray(list) ? list.slice(0, limit) : [];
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