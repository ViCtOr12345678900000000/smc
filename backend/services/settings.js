// Backend settings — FILE persistency only. No Supabase.
// File: backend/data/settings.json
// Frontend uses browser localStorage (smc-settings-v1).
// Backend uses this file. Route Settings.js bridges them: frontend POST -> this file -> getSettings() reads it live.
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// backend/services/ -> backend/data/settings.json
const FILE = path.join(__dirname, '..', 'data', 'settings.json');

// UPGRADED: was 6 symbols — XAGUSD + AUDUSD were filtered out here even though
// frontend Scanner/App have 8. Now backend, frontend, Scanner all agree on 8.
const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: 15,
  minScore20: 15, // UPGRADED: single source of truth — /20 everywhere. minScore is kept as legacy alias.
  minRR: 2.0,
  maxTradesPerDay: 2,
  maxTradesPerZone: 1,
  requireSweep: true,
  requireDisplacement: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  requireHTFZone: true,
  blockAsiaUnlessAPlus: true,
  blockNewsMinutes: 30,
  geminiEnabled: true, // UPGRADED: default true. Only a saved false in settings.json turns it OFF.
  alertsEnabled: true,
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  telegramChannelId: '', // UPGRADED: was missing — routes/settings.js already reads it.
  // UPGRADED: alertOnPending was missing — server.js reads settings.alertOnPending for PENDING_* alerts.
  // Without it, PENDING defaulted to !== false (true), but an old saved file could silently lose it.
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertOnPending: true,
  symbols: [...ALLOWED_SYMBOLS],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: 2.0, minScore: 15, minScore20: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  if (out.rulesFrozen) {
    out.minScore = 15;
    out.minScore20 = 15;
    out.minRR = 2.0;
    out.maxTradesPerDay = 2;
    out.requireSweep = true;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
  }
  // UPGRADED: keep minScore / minScore20 in sync — frontend may send either one.
  if (out.minScore20 == null && out.minScore != null) out.minScore20 = out.minScore;
  if (out.minScore == null && out.minScore20 != null) out.minScore = out.minScore20;
  // Only Telegram is forced ON. Alert toggles are NEVER forced here.
  out.alertTelegram = true;
  for (const k of ['alertsEnabled', 'alertOnTesting', 'alertOnConfirmed', 'alertOnInvalidated', 'alertOnPending']) {
    if (typeof out[k] !== 'boolean') out[k] = DEFAULT_SETTINGS[k];
  }
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)].map(x => String(x).toUpperCase().trim()).filter(x => ALLOWED_SYMBOLS.includes(x));
    // UPGRADED: auto-upgrade old 6-symbol saved files to 8.
    // Before, a saved ['XAUUSD','BTCUSD',...] file stayed 6 forever, even after the code list grew to 8.
    for (const sym of ALLOWED_SYMBOLS) {
      if (!out.symbols.includes(sym)) out.symbols.push(sym);
    }
    // Keep canonical order: XAUUSD, XAGUSD, BTCUSD, ETHUSD, EURUSD, GBPUSD, AUDUSD, USDJPY
    out.symbols.sort((a, b) => ALLOWED_SYMBOLS.indexOf(a) - ALLOWED_SYMBOLS.indexOf(b));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2.0));
  out.minScore = Math.min(16, Math.max(0, Number(out.minScore) || 15));
  out.minScore20 = Math.min(20, Math.max(0, Number(out.minScore20 ?? out.minScore) || 15));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 2));
  for (const k of ['requireSweep', 'requireDisplacement', 'requireHTFAlignment', 'requireFreshZone', 'geminiEnabled', 'rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
  }
  // UPGRADED: never drop string settings on a partial save.
  for (const k of ['telegramBotToken', 'telegramChatId', 'telegramChannelId', 'mode']) {
    if (out[k] == null) out[k] = DEFAULT_SETTINGS[k] ?? '';
  }
  return out;
}

// --- File helpers ---
async function readFile() {
  try {
    const raw = await fs.readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    // Support both formats: { ...settings } and { value: { ...settings } } (old Supabase shape)
    return parsed?.value ?? parsed;
  } catch {
    return null;
  }
}

async function writeFile(settings) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  // Atomic-ish: write temp then rename, so a crash mid-save never corrupts settings.json
  const tmp = `${FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(settings, null, 2), 'utf8');
  await fs.rename(tmp, FILE);
}

export async function getSettings() {
  try {
    const stored = await readFile();
    if (!stored) {
      const seeded = { ...DEFAULT_SETTINGS, alertTelegram: true };
      await writeFile(seeded);
      return seeded;
    }
    return cleanSettings({ ...DEFAULT_SETTINGS, ...stored, alertTelegram: true });
  } catch {
    return { ...DEFAULT_SETTINGS, alertTelegram: true };
  }
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  // Only force Telegram ON. Testing / Confirmed / Invalidated / Pending pass through untouched.
  // UPGRADED: geminiEnabled is NEVER forced here — if the user deliberately turned it OFF in Settings,
  // a random save must not silently turn it back ON. Use POST /api/settings/gemini-on for the explicit fix.
  const safePatch = { ...patch, alertTelegram: true };
  // UPGRADED: keep minScore / minScore20 in sync on patch too.
  if (safePatch.minScore != null && safePatch.minScore20 == null) safePatch.minScore20 = safePatch.minScore;
  if (safePatch.minScore20 != null && safePatch.minScore == null) safePatch.minScore = safePatch.minScore20;
  const next = cleanSettings({ ...cur, ...safePatch });
  await writeFile(next);
  return next;
}

// UPGRADED: explicit one-tap fix for "Gemini OFF" — the only place that forces geminiEnabled back to true.
// Use this when settings.json has a stale false saved in it.
export async function setGeminiEnabled(enabled) {
  const cur = await getSettings();
  const next = cleanSettings({ ...cur, geminiEnabled: !!enabled });
  await writeFile(next);
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;
