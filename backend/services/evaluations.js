import { persistGet, persistSet, saveSignalSnapshot } from './persist.js';

// V1 is retained as a read-only compatibility source. New evaluations are stored
// in smaller per-system/per-symbol documents so one multi-megabyte JSON write
// cannot hold up unrelated scanner and analysis persistence.
const LEGACY_KEY = 'smc:dual-system:evaluations:v1';
const INDEX_KEY = 'smc:dual-system:evaluations:v2:index';
const PARTITION_PREFIX = 'smc:dual-system:evaluations:v2';
const MAX_ROWS_PER_PARTITION = 5000;
const BUCKET_MS = 5 * 60 * 1000;

const partitionKey = (system, symbol) => `${PARTITION_PREFIX}:${system}:${encodeURIComponent(symbol)}`;
const partitionId = (system, symbol) => `${system}:${symbol}`;
const partitionTails = new Map();
let indexTail = Promise.resolve();

function serialisePartition(id, operation) {
  const previous = partitionTails.get(id) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  partitionTails.set(id, current);
  current.finally(() => { if (partitionTails.get(id) === current) partitionTails.delete(id); }).catch(() => {});
  return current;
}

async function addPartitionToIndex(id) {
  const next = indexTail.catch(() => {}).then(async () => {
    const current = await persistGet(INDEX_KEY);
    const ids = Array.isArray(current) ? current : [];
    if (!ids.includes(id)) await persistSet(INDEX_KEY, [...ids, id]);
  });
  indexTail = next;
  return next;
}

function rowSort(a, b) {
  return new Date(b.updatedAt || b.evaluatedAt || 0).getTime() - new Date(a.updatedAt || a.evaluatedAt || 0).getTime();
}

export async function recordSystemEvaluation(system, payload = {}) {
  const origin = String(system || payload.signalOrigin || '').toUpperCase();
  if (!['ENGINE', 'GEMINI'].includes(origin) || !payload.symbol) return null;
  const symbol = String(payload.symbol).toUpperCase();
  const tf = payload.tf || payload.entryTf || '1H';
  const bucket = Math.floor(Date.now() / BUCKET_MS);
  const opportunityId = payload.opportunityId ? String(payload.opportunityId) : null;
  const rowKey = `${origin}:${symbol}:${tf}:${opportunityId || 'AGGREGATE'}:${bucket}`;
  const id = partitionId(origin, symbol);

  const row = await serialisePartition(id, async () => {
    const storageKey = partitionKey(origin, symbol);
    let rows = await persistGet(storageKey);
    if (!Array.isArray(rows)) {
      // One-time, non-destructive migration of this partition from the old blob.
      const legacy = await persistGet(LEGACY_KEY);
      rows = Array.isArray(legacy) ? legacy.filter(x => x.system === origin && String(x.symbol || '').toUpperCase() === symbol) : [];
    }

    const existing = rows.find(x => x.key === rowKey);
    const rawScore = payload.score100 ?? payload.score?.total ?? (payload.score20 != null ? Number(payload.score20) * 5 : null);
    const score = rawScore == null || rawScore === '' ? NaN : Number(rawScore);
    const nextRow = {
      id: rowKey, key: rowKey, system: origin, symbol,
      tf, opportunityId, opportunityFamily: payload.opportunityFamily || null,
      triggerConfirmed: payload.triggerConfirmed === true, activeZone: payload.activeZone || null,
      status: String(payload.validatedStatus || payload.status || 'WAITING').toUpperCase(),
      score100: Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null,
      direction: payload.direction || payload.side || 'Neutral',
      price: Number.isFinite(Number(payload.livePrice ?? payload.price)) ? Number(payload.livePrice ?? payload.price) : null,
      entry: payload.entry ?? null, sl: payload.sl ?? null, tp1: payload.tp1 ?? null,
      reason: String(payload.reason || payload.aiExplanation || '').slice(0, 500),
      evaluatedAt: existing?.evaluatedAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    rows = existing ? rows.map(x => x.key === rowKey ? nextRow : x) : [nextRow, ...rows];
    rows = rows.slice(0, MAX_ROWS_PER_PARTITION);

    // Make the index discoverable before writing the partition. If the partition
    // write fails, the index entry is harmless and a later write can recover it.
    await addPartitionToIndex(id);
    await persistSet(storageKey, rows);
    return nextRow;
  });

  await saveSignalSnapshot({ ...payload, ...row, signalOrigin: origin, id: payload.id || row.id });
  return row;
}

export async function getSystemEvaluations({ limit = 500, system = 'ALL', symbol = 'ALL' } = {}) {
  const s = String(system).toUpperCase(), m = String(symbol).toUpperCase();
  const [legacyValue, indexValue] = await Promise.all([persistGet(LEGACY_KEY), persistGet(INDEX_KEY)]);
  const legacy = Array.isArray(legacyValue) ? legacyValue : [];
  const ids = Array.isArray(indexValue) ? indexValue : [];
  const selected = ids.filter(id => {
    const [partitionSystem, ...symbolParts] = String(id).split(':');
    const partitionSymbol = symbolParts.join(':');
    return (s === 'ALL' || partitionSystem === s) && (m === 'ALL' || partitionSymbol === m);
  });
  const partitions = await Promise.all(selected.map(async id => {
    const splitAt = id.indexOf(':');
    const partitionSystem = id.slice(0, splitAt);
    const partitionSymbol = id.slice(splitAt + 1);
    return await persistGet(partitionKey(partitionSystem, partitionSymbol)) || [];
  }));

  // Merge by stable evaluation key. Partitioned copies override legacy copies,
  // preserving old history while allowing migrated rows to be updated.
  const merged = new Map();
  for (const row of legacy) {
    if ((s === 'ALL' || row.system === s) && (m === 'ALL' || String(row.symbol || '').toUpperCase() === m)) merged.set(row.key || row.id, row);
  }
  for (const rows of partitions) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) merged.set(row.key || row.id, row);
  }
  return [...merged.values()].sort(rowSort).slice(0, Math.min(2000, Math.max(1, Number(limit) || 500)));
}

export async function clearSystemEvaluations() {
  const rows = await getSystemEvaluations({ limit: 2000 });
  const index = await persistGet(INDEX_KEY);
  const ids = Array.isArray(index) ? index : [];
  // Keep the old and partitioned keys available but empty; this avoids deleting
  // unrelated smc_kv data and makes the reset explicit for every known partition.
  await Promise.all(ids.map(async id => {
    const splitAt = id.indexOf(':');
    await persistSet(partitionKey(id.slice(0, splitAt), id.slice(splitAt + 1)), []);
  }));
  await persistSet(LEGACY_KEY, []);
  return rows.length;
}
