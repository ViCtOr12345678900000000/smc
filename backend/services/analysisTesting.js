// Recent Gemini testing setups found on the Analysis page. Kept server-side for a few minutes so they
// survive a page refresh or a Gemini outage, then removed automatically.
import { persistGet, persistSet } from './persist.js';

const KEY = 'analysis-testing-recent:v1';
export const RECENT_TTL_MS = 10 * 60 * 1000;

const keyOf = a => `${a.symbol}|${a.side}|${Number(a.entry).toFixed(6)}`;

async function load() {
  try { return (await persistGet(KEY)) || {}; } catch { return {}; }
}

function prune(all, now = Date.now()) {
  for (const k of Object.keys(all)) if (!(Number(all[k].expiresAt) > now)) delete all[k];
  return all;
}

// Record a setup for RECENT_TTL_MS. A setup that is seen again keeps its original expiry.
export async function rememberTesting(a) {
  const all = prune(await load());
  const id = keyOf(a);
  const existing = all[id];
  all[id] = {
    ...a,
    id,
    at: existing?.at || Date.now(),
    expiresAt: existing?.expiresAt || Date.now() + RECENT_TTL_MS,
  };
  await persistSet(KEY, all).catch(() => {});
  return all[id];
}

export async function listRecent() {
  const all = prune(await load());
  await persistSet(KEY, all).catch(() => {});
  return Object.values(all).sort((x, y) => y.at - x.at);
}

export async function forgetRecent(id) {
  const all = await load();
  delete all[id];
  await persistSet(KEY, all).catch(() => {});
}
