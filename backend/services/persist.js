import { createHash } from "node:crypto";
import { normalizeStructuralTimestamp } from '../engine/zoneIdentity.js';
// backend/services/persist.js
// Supabase persistence — CONFIRMED + alerts + scanner survive restart + refresh.
// Render env: SUPABASE_URL + SUPABASE_SECRET_KEY (preferred) or service-role key
// Table: smc_kv (key text pk, value jsonb, updated_at timestamptz)
// If missing, falls back to in-memory (works, won't survive restart).

const URL = process.env.SUPABASE_URL;
// Durable server-side publication claims require a service-role/secret key.
// An anon key is intentionally insufficient because the migration denies it table access.
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const ENABLED = !!(URL && KEY);
let databaseVerified = false;
export const isSupabaseConfigured = ENABLED;
let publicationSchemaVerified = false;
export function getPersistenceStatus() {
  const mode = !ENABLED ? 'PROCESS_MEMORY_ONLY' : !databaseVerified ? 'SUPABASE_CONFIGURED_UNVERIFIED' : !publicationSchemaVerified ? 'SUPABASE_CONNECTED_PUBLICATION_SCHEMA_MISSING' : 'PUBLICATION_PERSISTENCE_OPERATIONAL';
  return { mode, configured: ENABLED, connected: databaseVerified, publicationSchemaVerified, durable: ENABLED && databaseVerified && publicationSchemaVerified, restartSafe: ENABLED && databaseVerified && publicationSchemaVerified, crossInstanceSafe: ENABLED && databaseVerified && publicationSchemaVerified };
}
export async function verifyPersistenceConnection() {
  if (!ENABLED) return getPersistenceStatus();
  try {
    await supa('GET', 'smc_kv?select=key&limit=1');
    databaseVerified = true;
  } catch { databaseVerified = false; publicationSchemaVerified = false; return getPersistenceStatus(); }
  try {
    await supa('GET', 'smc_signal_publications?select=opportunity_id,publication_state,history_state,telegram_state,website_state,lease_token&limit=1');
    publicationSchemaVerified = true;
  } catch (error) {
    publicationSchemaVerified = false;
    console.error('[PERSISTENCE] Supabase is connected but publication schema is unavailable; apply V9 migration:', error.message);
  }
  return getPersistenceStatus();
}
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
    databaseVerified = true;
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


// Atomic cross-origin opportunity claims. Source identity is retained for audit,
// while opportunity_id is the unique key shared by ENGINE and GEMINI.
const localClaims = new Set();
const localPublicationStates = new Map();
export function stableOpportunityId(signal = {}) {
  const suppliedOpportunityId = signal.opportunityId == null ? null : String(signal.opportunityId).trim();
  if (suppliedOpportunityId && !/^OPP-[a-f0-9]{32}$/i.test(suppliedOpportunityId)) {
    throw new Error('Supplied opportunityId is not a canonical opportunity fingerprint');
  }

  const symbol = String(signal.symbol || '').trim().toUpperCase();
  const tf = String(signal.entryTf || signal.tf || '').trim().toUpperCase();
  const sideValue = String(signal.side || signal.direction || '').trim().toUpperCase();
  const side = ['BUY', 'BULLISH'].includes(sideValue) ? 'BUY' : ['SELL', 'BEARISH'].includes(sideValue) ? 'SELL' : null;
  const setup = String(signal.setupCategory || signal.entryModel || signal.signalType || 'UNSPECIFIED').trim().toUpperCase();
  const zone = signal.activeZone || signal.reactionZone || signal.zone || null;
  const trigger = signal.triggerEvidence || signal.reactionEvent || {};
  const zoneId = zone?.id || zone?.zoneId || null;

  const zoneOriginRaw = zone?.originTime ?? zone?.time ?? zone?.createdAt ?? zone?.timestamp ?? null;
  const zoneOriginPresent = zoneOriginRaw !== null && zoneOriginRaw !== undefined;
  const zoneOrigin = normalizeStructuralTimestamp(zoneOriginRaw);
  if (zoneOriginPresent && !zoneOrigin) {
    throw new Error('Invalid structural-origin timestamp; cannot derive stable opportunity identity');
  }

  const triggerTimeRaw = trigger?.candleTime ?? trigger?.timestamp ?? trigger?.time ?? null;
  const triggerTimePresent = triggerTimeRaw !== null && triggerTimeRaw !== undefined;
  const triggerTime = normalizeStructuralTimestamp(triggerTimeRaw);
  if (triggerTimePresent && !triggerTime) {
    throw new Error('Invalid trigger timestamp; cannot derive stable opportunity identity');
  }

  // opportunityEvent is a legacy opaque structural event key, not a timestamp.
  // Keep it distinct from timestamp parsing so labels such as "candle-123"
  // remain usable without accepting malformed timestamp fields.
  const opportunityEvent = signal.opportunityEvent == null ? '' : String(signal.opportunityEvent).trim();
  const triggerKind = String(trigger?.type || trigger?.event || trigger?.kind || '').trim().toUpperCase();
  const low = Number(zone?.low ?? zone?.bottom ?? zone?.priceLow);
  const high = Number(zone?.high ?? zone?.top ?? zone?.priceHigh);
  const zoneType = String(zone?.type || zone?.kind || zone?.category || setup).toUpperCase();
  const validZoneId = typeof zoneId === 'string' && zoneId.trim() ? zoneId.trim() : null;
  const hasBounds = Number.isFinite(low) && Number.isFinite(high) && low < high;
  const structuralZone = validZoneId ? `ID:${validZoneId}` :
    (hasBounds ? `BOUNDS:${low.toFixed(8)}:${high.toFixed(8)}:${zoneType}` : null);
  const hasTrigger = !!triggerTime || !!opportunityEvent;

  // An explicitly supplied fingerprint is trusted only in canonical format,
  // and any supplied timestamp fields above are still validated before use.
  if (suppliedOpportunityId) return `OPP-${suppliedOpportunityId.slice(4).toLowerCase()}`;

  if (!symbol || !tf || !side || (!structuralZone && !hasTrigger) ||
      (structuralZone && !zoneOrigin && !hasTrigger) ||
      (!structuralZone && !hasTrigger)) {
    throw new Error('Cannot derive stable opportunity identity without symbol, timeframe, direction and a structurally anchored zone or valid trigger event');
  }

  // Do not include live/current price, mutable entry, SL or scan timestamps.
  const canonical = [symbol, tf, side, setup, structuralZone || 'NO_ZONE',
    zoneOrigin || 'NO_ZONE_TIME', triggerTime || 'NO_TRIGGER_TIME',
    opportunityEvent ? `EVENT:${opportunityEvent}` : 'NO_EVENT', triggerKind].join('|');
  return `OPP-${createHash('sha256').update(canonical).digest('hex').slice(0, 32)}`;
}

export async function reserveTradeCapacity(opportunityId, snapshot, limits) {
  if (!ENABLED) throw new Error('Atomic trade-capacity reservation requires durable Supabase; fail closed');
  if (!opportunityId || !snapshot || !limits) throw new Error('Risk snapshot, limits and opportunity identity are required');
  const rows = await supa('POST','rpc/reserve_smc_trade_capacity',{
    p_opportunity_id:opportunityId, p_trades_today:Number(snapshot.tradesToday),
    p_open_positions:Number(snapshot.openPositions), p_realized_loss_r:Number(snapshot.realizedLossR),
    p_max_daily_trades:Number(limits.maxTradesPerDay), p_max_open_positions:Number(limits.maxOpenPositions),
    p_max_daily_loss_r:Number(limits.maxDailyLossR), p_lease_seconds:180,
  });
  const row=Array.isArray(rows)?rows[0]:rows;
  return row?.reservation_id ? { reservationId:row.reservation_id } : false;
}
export async function recoverTradeCapacity(opportunityId, snapshot, limits) {
  if (!ENABLED) throw new Error('Atomic recovery reservation requires durable Supabase; fail closed');
  const rows=await supa('POST','rpc/reserve_smc_trade_recovery_capacity',{
    p_opportunity_id:opportunityId,p_trades_today:Number(snapshot.tradesToday),p_open_positions:Number(snapshot.openPositions),
    p_realized_loss_r:Number(snapshot.realizedLossR),p_max_daily_trades:Number(limits.maxTradesPerDay),
    p_max_open_positions:Number(limits.maxOpenPositions),p_max_daily_loss_r:Number(limits.maxDailyLossR),p_lease_seconds:180,
  });
  const row=Array.isArray(rows)?rows[0]:rows;
  return row?.reservation_id?{reservationId:row.reservation_id}:false;
}
export async function releaseTradeCapacity(reservationId) {
  if (!ENABLED || !reservationId) return false;
  const rows=await supa('POST','rpc/release_smc_trade_capacity',{p_reservation_id:reservationId});
  return Array.isArray(rows)?rows[0]===true:rows===true;
}

export async function claimSignalPublication(origin, id, signal = {}, opportunityId = null) {
  const normalizedOrigin = String(origin || 'UNKNOWN').toUpperCase();
  const normalizedId = String(id || '').trim();
  if (!normalizedId) throw new Error('Signal publication id is required');
  const opportunity = opportunityId || stableOpportunityId(signal);
  if (!ENABLED) {
    console.error('[PUBLICATION] Durable Supabase publication storage is unavailable; confirmed alert suppressed (memory-only deduplication is not safe).');
    return false;
  }
  const owner = `${process.pid}-${createHash('sha256').update(`${opportunity}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 12)}`;
  const response = await fetch(`${URL}/rest/v1/smc_signal_publications?on_conflict=opportunity_id`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({
      signal_origin: normalizedOrigin, signal_id: normalizedId, opportunity_id: opportunity,
      symbol: signal.symbol ? String(signal.symbol).toUpperCase() : null,
      side: signal.side ? String(signal.side).toUpperCase() : null,
      timeframe: signal.entryTf || signal.tf || null, payload: signal,
      publication_state: 'CLAIMED', history_state: 'PENDING', telegram_state: 'PENDING', website_state: 'PENDING',
      lease_owner: owner, lease_token: 1, lease_until: new Date(Date.now() + 120000).toISOString(),
      claimed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) throw new Error(`Durable signal claim failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  databaseVerified = true; publicationSchemaVerified = true;
  const result = await response.json().catch(() => []);
  return Array.isArray(result) && result.length > 0 ? { lease_owner: result[0].lease_owner, lease_token: result[0].lease_token } : false;
}

export async function claimPublicationRecovery(opportunityId, leaseSeconds = 120) {
  if (!ENABLED) {
    const row = localPublicationStates.get(opportunityId);
    if (!row || row.leaseUntil > Date.now()) return null;
    row.lease_token = Number(row.lease_token || 0) + 1;
    row.lease_owner = `local-recovery-${process.pid}`;
    row.leaseUntil = Date.now() + leaseSeconds * 1000;
    return { ...row, lease_owner: row.lease_owner, lease_token: row.lease_token };
  }
  const rows = await supa('POST', 'rpc/claim_smc_publication_recovery', { p_opportunity_id: opportunityId, p_lease_seconds: leaseSeconds });
  const row = Array.isArray(rows) ? rows[0] : rows;
  return row || null;
}
export async function claimSignalDelivery(opportunityId, channel, staleAfterMs = 120000) {
  if (!opportunityId || !['telegram','website'].includes(channel)) throw new Error('Valid opportunity and delivery channel are required');
  const stateColumn = `${channel}_state`;
  if (!ENABLED) {
    const state = localPublicationStates.get(opportunityId);
    if (!state || !['PENDING','FAILED'].includes(state[stateColumn])) return false;
    state[stateColumn] = 'SENDING';
    state[`${channel}_lease_token`] = Number(state[`${channel}_lease_token`] || 0) + 1;
    state[`${channel}_lease_owner`] = `local-${process.pid}`;
    return { lease_owner: state[`${channel}_lease_owner`], lease_token: state[`${channel}_lease_token`] };
  }
  const rows = await supa('POST', 'rpc/claim_smc_delivery', { p_opportunity_id: opportunityId, p_channel: channel, p_stale_after_seconds: Math.max(1, Math.floor(staleAfterMs / 1000)) });
  const row = Array.isArray(rows) ? rows[0] : rows;
  return row || false;
}

export async function updateSignalPublication(opportunityId, patch = {}, lease = null, leaseKind = 'publication') {
  if (!opportunityId) throw new Error('Opportunity identity is required');
  const allowed = ['publication_state','history_state','telegram_state','website_state','last_error','updated_at','published_at','delivered_at'];
  const update = Object.fromEntries(Object.entries(patch).filter(([key]) => allowed.includes(key)));
  update.updated_at = new Date().toISOString();
  if (!ENABLED) {
    const state = localPublicationStates.get(opportunityId);
    if (!state) return false;
    if (lease && (state[leaseKind === 'publication' ? 'lease_token' : `${leaseKind}_lease_token`] !== lease.lease_token)) return false;
    Object.assign(state, update); return true;
  }
  if (lease?.lease_owner && Number.isFinite(Number(lease.lease_token))) {
    const rows = await supa('POST', 'rpc/update_smc_publication_fenced', {
      p_opportunity_id: opportunityId, p_lease_kind: leaseKind,
      p_lease_owner: lease.lease_owner, p_lease_token: lease.lease_token, p_patch: update,
    });
    return Array.isArray(rows) ? rows.length > 0 : !!rows;
  }
  const rows = await supa('PATCH', `smc_signal_publications?opportunity_id=eq.${encodeURIComponent(opportunityId)}`, update);
  return Array.isArray(rows) && rows.length > 0;
}

export async function loadRecoverablePublications(limit = 100) {
  if (!ENABLED) return [];
  return (await supa('GET', `smc_signal_publications?publication_state=in.(CLAIMED,HISTORY_FAILED,PUBLISHED,DELIVERY_PENDING)&select=*&order=claimed_at.asc&limit=${Math.max(1, Math.min(500, Number(limit) || 100))}`)) || [];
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
  const frames = { WEEKLY: snapshot.weekly || [], DAILY: snapshot.daily || [], '4H': snapshot.h4 || snapshot.H4 || [], '1H': snapshot.h1 || snapshot.H1 || [] };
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

export default { getPersistenceStatus, persistGet, persistSet, persistDel, saveConfirmed, loadConfirmed, clearConfirmed, saveAlert, loadAlerts, clearAlerts, saveScanner, loadScanner, saveStaticSR, loadStaticSR, saveZoneSnapshot, loadZoneSnapshot, saveZoneRegistry, loadZoneRegistry, saveSignalSnapshot, loadSignalSnapshot, saveServerAlertState, loadServerAlertState, claimSignalPublication, stableOpportunityId, updateSignalPublication, loadRecoverablePublications, claimSignalDelivery, claimPublicationRecovery, reserveTradeCapacity, recoverTradeCapacity, releaseTradeCapacity, verifyPersistenceConnection };
