// Durable idempotency for Gemini publication side effects. Analysis responses are
// always returned; only duplicate external publications/ledger writes are gated.
import fs from 'node:fs';
import path from 'node:path';
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const FILE = path.join(DATA_DIR, 'gemini-publication-state.json');
const MAX_KEYS = 5000;
const published = new Set();
let loaded = false;
function load() {
  if (loaded) return;
  loaded = true;
  try { for (const key of JSON.parse(fs.readFileSync(FILE, 'utf8')).keys || []) published.add(key); } catch {}
}
function candleIdentity(result) {
  const rows = result?.multiTimeframePriceAction?.timeframes || result?.systems?.gemini?.multiTimeframePriceAction?.timeframes || [];
  const closed = rows.filter(row => row?.candleClosed === true && row?.candleTime).sort((a,b) => String(a.timeframe).localeCompare(String(b.timeframe)));
  return closed.map(row => `${row.timeframe}:${row.candleTime}`).join(',') || String(result?.updatedAt || result?.analysisTimestamp || 'latest');
}
export function geminiPublicationKey(symbol, tf, result, channel = 'lifecycle') {
  const status = String(result?.validatedStatus || result?.status || '').toUpperCase();
  const side = String(result?.side || result?.direction || '').toUpperCase();
  const levels = [result?.entry, result?.sl ?? result?.invalidation, result?.tp1, result?.tp2].map(v => Number.isFinite(Number(v)) ? Number(v).toPrecision(10) : '-').join(':');
  return [String(symbol).toUpperCase(), String(tf).toUpperCase(), status, side, levels, candleIdentity(result), channel].join('|');
}
export function reserveGeminiPublication(symbol, tf, result, channel = 'lifecycle') {
  load();
  const key = geminiPublicationKey(symbol, tf, result, channel);
  if (published.has(key)) return false;
  published.add(key);
  while (published.size > MAX_KEYS) published.delete(published.values().next().value);
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ keys: [...published], savedAt: new Date().toISOString() }));
    fs.renameSync(tmp, FILE);
  } catch (error) { console.warn('[Gemini publication guard] persistence failed:', error.message); }
  return true;
}
export function resetGeminiPublicationGuardForTests() { published.clear(); loaded = true; }
export function releaseGeminiPublication(symbol, tf, result, channel = 'lifecycle') {
  load();
  const key = geminiPublicationKey(symbol, tf, result, channel);
  const removed = published.delete(key);
  if (removed) {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = `${FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ keys: [...published], savedAt: new Date().toISOString() }));
      fs.renameSync(tmp, FILE);
    } catch (error) { console.warn('[Gemini publication guard] release persistence failed:', error.message); }
  }
  return removed;
}
