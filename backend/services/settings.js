// Backend settings — FILE persistency only. No Supabase.
// File: backend/data/settings.json
// Frontend uses browser localStorage (smc-settings-v1).
// Backend uses this file. Route Settings.js bridges them: frontend POST -> this file -> getSettings() reads it live.
import fs from 'fs/promises';
import { persistGet, persistSet, isSupabaseConfigured } from './persist.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// backend/services/ -> backend/data/settings.json
const FILE = path.join(__dirname, '..', 'data', 'settings.json');

// UPGRADED: was 6 symbols — XAGUSD + AUDUSD were filtered out here even though
// frontend Scanner/App have 8. Now backend, frontend, Scanner all agree on 8.
const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];

// SMC-MAIN project constraint: keep the Engine minimum at 15/20.
const FROZEN_MIN_SCORE = 15;
const FROZEN_MIN_RR = 1.5;

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: FROZEN_MIN_SCORE,
  minScore20: FROZEN_MIN_SCORE, // single source of truth — /20 everywhere. minScore is kept as legacy alias.
  minRR: FROZEN_MIN_RR,
  maxTradesPerDay: 3,
  maxTradesPerZone: 1,
  requireSweep: false, // INTEGRATED: was true — too strict + displacement + HTF = 0 trades. Gemini checks sweep on chart.
  requireDisplacement: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  requireHTFZone: true,
  requireConfirmationCandle: true,
  confirmationTfOverrides: {},
  usePatterns: true,
  patternBoost: true,
  blockPatternConflict: false,
  weekendLock: true,
  testingAlerts: true,
  blockNewsMinutes: 30,
  geminiEnabled: true, // default true. Only a saved false in settings.json turns it OFF.
  counterTrendEnabled: false, // counter-trend (against the 4H trend) setups are OFF until you turn them on
  rangeModeEnabled: false, // range mode: trade either side when the 4H is neutral, labelled RANGE. OFF = no trade on a neutral 4H
  alertsEnabled: true,
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  telegramChannelId: '',
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertOnPending: true,
  symbols: ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: FROZEN_MIN_RR, minScore: FROZEN_MIN_SCORE, minScore20: FROZEN_MIN_SCORE, requireSweep: false, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  // v4.7 INTEGRATED: NEVER hard-code 15 / 2.0 here. That was the bug — every save/load forced 15/2.0.
  // If frozen, use frozenRules snapshot. If no snapshot, use saved values, else 12 / 1.5.
  if (out.rulesFrozen) {
    const frozenScore = Math.max(FROZEN_MIN_SCORE, Number(out.frozenRules?.minScore ?? out.frozenRules?.minScore20 ?? out.minScore ?? out.minScore20 ?? FROZEN_MIN_SCORE));
    const frozenRR = Number(out.frozenRules?.minRR ?? out.minRR ?? FROZEN_MIN_RR);
    out.minScore = frozenScore;
    out.minScore20 = frozenScore;
    out.minRR = frozenRR;
    out.maxTradesPerDay = Number(out.maxTradesPerDay ?? 3) || 3;
    // INTEGRATED: don't force requireSweep=true when frozen — respect frozenRules (false).
    // Forcing it + displacement + HTF was part of why you got 0 trades.
    out.requireSweep = out.frozenRules?.requireSweep ?? out.requireSweep ?? false;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
    // Keep frozenRules in sync so next load doesn't revert to old 15 / 2.0
    out.frozenRules = {
      ...(out.frozenRules || {}),
      minScore: frozenScore,
      minScore20: frozenScore,
      minRR: frozenRR,
      requireSweep: out.requireSweep,
      requireDisplacement: true,
      requireHTFAlignment: true,
      requireFreshZone: true,
    };
  }
  // Keep minScore / minScore20 in sync — frontend may send either one.
  if (out.minScore20 == null && out.minScore != null) out.minScore20 = out.minScore;
  if (out.minScore == null && out.minScore20 != null) out.minScore = out.minScore20;
  // Only Telegram is forced ON. Alert toggles are NEVER forced here.
  out.alertTelegram = true;
  for (const k of ['alertsEnabled', 'alertOnTesting', 'alertOnConfirmed', 'alertOnInvalidated', 'alertOnPending']) {
    if (typeof out[k] !== 'boolean') out[k] = DEFAULT_SETTINGS[k];
  }
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)].map(x => String(x).toUpperCase().trim()).filter(x => ALLOWED_SYMBOLS.includes(x));
    // Only auto-add missing symbols if user has 0 — don't force 8 if they picked 6.
    if (out.symbols.length === 0) out.symbols = [...DEFAULT_SETTINGS.symbols];
  } else {
    out.symbols = [...DEFAULT_SETTINGS.symbols];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || FROZEN_MIN_RR));
  // v4.7 FIX: was `|| 15` and max 16. Now `|| 12` and max 20, so 12 saves.
  out.minScore = Math.min(20, Math.max(FROZEN_MIN_SCORE, Number.isFinite(Number(out.minScore)) ? Math.max(FROZEN_MIN_SCORE, Number(out.minScore)) : FROZEN_MIN_SCORE));
  out.minScore20 = Math.min(20, Math.max(FROZEN_MIN_SCORE, Number.isFinite(Number(out.minScore20 ?? out.minScore)) ? Math.max(FROZEN_MIN_SCORE, Number(out.minScore20 ?? out.minScore)) : FROZEN_MIN_SCORE));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 3));
  for (const k of ['requireSweep', 'requireDisplacement', 'requireHTFAlignment', 'requireFreshZone', 'requireConfirmationCandle', 'usePatterns', 'patternBoost', 'blockPatternConflict', 'weekendLock', 'geminiEnabled', 'rulesFrozen', 'testingAlerts']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
  }
  // Never drop string settings on a partial save.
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

const SETTINGS_KEY = 'smc:settings:v1';

export async function getSettings() {
  try {
    const cloudStored = await persistGet(SETTINGS_KEY);
    if (cloudStored && typeof cloudStored === 'object') return cleanSettings({ ...DEFAULT_SETTINGS, ...cloudStored, alertTelegram: true });
    const stored = await readFile();
    if (!stored) {
      const seeded = { ...DEFAULT_SETTINGS, alertTelegram: true };
      await persistSet(SETTINGS_KEY, seeded);
      return seeded;
    }
    const migrated = cleanSettings({ ...DEFAULT_SETTINGS, ...stored, alertTelegram: true });
    await persistSet(SETTINGS_KEY, migrated);
    return migrated;
  } catch (error) {
    if (isSupabaseConfigured) throw new Error(`Settings could not be loaded from Supabase: ${error.message}`);
    return { ...DEFAULT_SETTINGS, alertTelegram: true };
  }
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  // Only force Telegram ON. Testing / Confirmed / Invalidated / Pending pass through untouched.
  // geminiEnabled is NEVER forced here — if the user deliberately turned it OFF in Settings,
  // a random save must not silently turn it back ON. Use POST /api/settings/gemini-on for the explicit fix.
  const safePatch = { ...patch, alertTelegram: true };
  // Keep minScore / minScore20 in sync on patch too.
  if (safePatch.minScore != null && safePatch.minScore20 == null) safePatch.minScore20 = safePatch.minScore;
  if (safePatch.minScore20 != null && safePatch.minScore == null) safePatch.minScore = safePatch.minScore20;
  // v4.7 INTEGRATED: if freezing now, snapshot CURRENT score + RR into frozenRules.
  // Otherwise old frozenRules { minScore: 15, minRR: 2.0 } stays forever and reload brings back 15/2.0.
  if (safePatch.rulesFrozen) {
    const fs_score = Math.max(FROZEN_MIN_SCORE, Math.max(FROZEN_MIN_SCORE, Number(safePatch.minScore ?? safePatch.minScore20 ?? cur.minScore ?? FROZEN_MIN_SCORE)));
    const fs_rr = Number(safePatch.minRR ?? cur.minRR ?? FROZEN_MIN_RR);
    safePatch.frozenRules = {
      ...(cur.frozenRules || {}),
      ...(safePatch.frozenRules || {}),
      minScore: fs_score,
      minScore20: fs_score,
      minRR: fs_rr,
      requireSweep: safePatch.requireSweep ?? cur.requireSweep ?? false,
      requireDisplacement: safePatch.requireDisplacement ?? cur.requireDisplacement ?? true,
      requireHTFAlignment: safePatch.requireHTFAlignment ?? cur.requireHTFAlignment ?? true,
      requireFreshZone: safePatch.requireFreshZone ?? cur.requireFreshZone ?? true,
    };
  }
  const next = cleanSettings({ ...cur, ...safePatch });
  await persistSet(SETTINGS_KEY, next);
  return next;
}

// Explicit one-tap fix for "Gemini OFF" — the only place that forces geminiEnabled back to true.
// Use this when settings.json has a stale false saved in it.
export async function setGeminiEnabled(enabled) {
  const cur = await getSettings();
  const next = cleanSettings({ ...cur, geminiEnabled: !!enabled });
  await persistSet(SETTINGS_KEY, next);
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;
