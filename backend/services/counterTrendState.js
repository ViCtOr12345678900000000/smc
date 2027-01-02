// Journal-backed state for counter-trend setups: one open per symbol, and a cooldown after one is cancelled or expired.
// Refreshed from the journal rows every time they are read. Pure: the journal module calls syncCounterTrendState.
import { counterTrendBlock, COUNTER_COOLDOWN_MS } from './trendDirection.js';

const OPEN_RESULTS = ['OPEN', 'PENDING'];
const INVALIDATED_RESULTS = ['CANCELLED', 'EXPIRED', 'LOSS']; // a cancelled, expired or stopped-out counter-trend starts the cooldown
const state = new Map(); // symbol -> { openCounterTrend, invalidatedAt }

const timeOf = t => {
  const v = t?.cancelledAt || t?.closedAt || t?.updatedAt || t?.confirmedAt || t?.createdAt || t?.timestamp;
  const ms = v ? new Date(v).getTime() : NaN;
  return Number.isFinite(ms) ? ms : null;
};

export function syncCounterTrendState(rows) {
  const next = new Map();
  for (const t of Array.isArray(rows) ? rows : []) {
    if (!t || !(t.counterTrend === true || t.counterTrendApproved === true)) continue;
    const symbol = String(t.symbol || '').toUpperCase();
    if (!symbol) continue;
    const entry = next.get(symbol) || { openCounterTrend: false, invalidatedAt: null };
    const result = String(t.result || '').toUpperCase();
    if (OPEN_RESULTS.includes(result)) entry.openCounterTrend = true;
    if (INVALIDATED_RESULTS.includes(result)) {
      const at = timeOf(t);
      if (at != null && (entry.invalidatedAt == null || at > entry.invalidatedAt)) entry.invalidatedAt = at;
    }
    next.set(symbol, entry);
  }
  state.clear();
  for (const [k, v] of next) state.set(k, v);
}

// Reason a new counter-trend setup is blocked for this symbol, or null.
export function counterTrendBlockFor(symbol, now = Date.now()) {
  const s = state.get(String(symbol || '').toUpperCase()) || {};
  return counterTrendBlock({ openCounterTrend: !!s.openCounterTrend, invalidatedAt: s.invalidatedAt ?? null, now, cooldownMs: COUNTER_COOLDOWN_MS });
}
