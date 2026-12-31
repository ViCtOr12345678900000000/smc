import { persistGet, persistSet } from './persist.js';
import { sendTelegram, decimalsFor } from './telegram.js';

// Telegram alert for Gemini setups in the scanner's Testing section that already have an entry, stop and TP1.
// Each setup alerts once per six hours; a repeat is suppressed by its symbol, side and entry.
const KEY = 'testing-alerts:v1';
const TTL_MS = 6 * 60 * 60 * 1000;

export function alertableTesting(row) {
  const g = row?.systems?.gemini;
  const side = String(g?.side || g?.direction || '').toUpperCase();
  const levels = [g?.entry, g?.sl, g?.tp1].map(Number);
  const score = Number(g?.score20 ?? g?.score ?? 0);
  if (g?.status !== 'TESTING' || score < 15 || !['BUY', 'SELL'].includes(side) || !levels.every(v => Number.isFinite(v) && v > 0)) return null;
  return { symbol: row.symbol, side, entry: levels[0], sl: levels[1], tp1: levels[2], rr: g.rr ?? null, score: g.score20 ?? g.score ?? null, origin: row.origin || g.origin || 'SCANNER' };
}

export function testingKey(a) {
  return `${a.symbol}|${a.side}|${Number(a.entry).toFixed(decimalsFor(a.symbol))}`;
}

export function formatTestingAlert(a) {
  const d = decimalsFor(a.symbol);
  const rr = a.rr != null ? ` · R:R ${Number(a.rr).toFixed(2)}` : '';
  const score = a.score != null ? ` · Score ${a.score}/20` : '';
  const source = a.origin === 'ANALYSIS PAGE' ? 'Analysis page' : 'Scanner';
  return `🧪 TESTING SETUP (${source}): ${a.symbol} ${a.side}\nEntry ${a.entry.toFixed(d)} · SL ${a.sl.toFixed(d)} · TP1 ${a.tp1.toFixed(d)}${rr}${score}\nGemini is still evaluating this. It is not confirmed. Tap TS on the scanner to track it.`;
}

export async function alertTestingSetups(list, enabled = true) {
  if (!enabled) return 0;
  const alertables = (list || []).map(alertableTesting).filter(Boolean);
  if (!alertables.length) return 0;
  let seen = {};
  try { seen = (await persistGet(KEY)) || {}; } catch (e) { seen = {}; }
  const now = Date.now();
  let sent = 0;
  for (const a of alertables) {
    const k = testingKey(a);
    if (seen[k] && now - seen[k] < TTL_MS) continue;
    try {
      const ok = await sendTelegram(formatTestingAlert(a));
      if (ok !== false) { seen[k] = now; sent++; }
    } catch (e) { console.warn(`[Testing alerts] send failed for ${k}: ${e.message}`); }
  }
  for (const k of Object.keys(seen)) if (now - seen[k] > TTL_MS) delete seen[k];
  try { await persistSet(KEY, seen); } catch (e) { /* alerts still went out; dedupe will be rebuilt */ }
  return sent;
}
