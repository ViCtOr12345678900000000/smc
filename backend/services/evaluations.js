import { persistGet, persistSet, saveSignalSnapshot } from './persist.js';

const KEY = 'smc:dual-system:evaluations:v1';
const MAX_ROWS = 5000;
const BUCKET_MS = 5 * 60 * 1000;

export async function recordSystemEvaluation(system, payload = {}) {
  const origin = String(system || payload.signalOrigin || '').toUpperCase();
  if (!['ENGINE', 'GEMINI'].includes(origin) || !payload.symbol) return null;
  const bucket = Math.floor(Date.now() / BUCKET_MS);
  const key = `${origin}:${String(payload.symbol).toUpperCase()}:${payload.tf || payload.entryTf || '1H'}:${bucket}`;
  let rows = await persistGet(KEY);
  if (!Array.isArray(rows)) rows = [];
  const existing = rows.find(x => x.key === key);
  const rawScore = payload.score20 ?? payload.score?.total;
  const score = rawScore == null || rawScore === '' ? NaN : Number(rawScore);
  const row = {
    id: key, key, system: origin, symbol: String(payload.symbol).toUpperCase(),
    tf: payload.tf || payload.entryTf || '1H', status: String(payload.validatedStatus || payload.status || 'WAITING').toUpperCase(),
    score20: Number.isFinite(score) ? score : null,
    direction: payload.direction || payload.side || 'Neutral',
    price: Number.isFinite(Number(payload.livePrice ?? payload.price)) ? Number(payload.livePrice ?? payload.price) : null,
    entry: payload.entry ?? null, sl: payload.sl ?? null, tp1: payload.tp1 ?? null,
    reason: String(payload.reason || payload.aiExplanation || '').slice(0, 500),
    evaluatedAt: existing?.evaluatedAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  if (existing) rows = rows.map(x => x.key === key ? row : x);
  else rows.unshift(row);
  rows = rows.slice(0, MAX_ROWS);
  await persistSet(KEY, rows);
  await saveSignalSnapshot({ ...payload, ...row, signalOrigin: origin, id: payload.id || row.id });
  return row;
}

export async function getSystemEvaluations({ limit = 500, system = 'ALL', symbol = 'ALL' } = {}) {
  let rows = await persistGet(KEY);
  if (!Array.isArray(rows)) rows = [];
  const s = String(system).toUpperCase(), m = String(symbol).toUpperCase();
  return rows.filter(x => (s === 'ALL' || x.system === s) && (m === 'ALL' || x.symbol === m)).slice(0, Math.min(2000, Math.max(1, Number(limit) || 500)));
}

export async function clearSystemEvaluations() {
  const rows = await persistGet(KEY);
  const count = Array.isArray(rows) ? rows.length : 0;
  await persistSet(KEY, []);
  return count;
}
