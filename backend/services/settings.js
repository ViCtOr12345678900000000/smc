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

// Canonical release standard: Engine 75/100 and executable TP1 RR strictly >1R.
// Hybrid approval separately uses a deterministic 0–100 score: Engine location quality + Gemini completed-candle confirmation.
const FROZEN_MIN_SCORE = 75;
const FROZEN_MIN_RR = 1;
const RR_POLICY_VERSION = 3;

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: FROZEN_MIN_SCORE,
  minScore100: FROZEN_MIN_SCORE,
  minRR: FROZEN_MIN_RR,
  rrPolicyVersion: RR_POLICY_VERSION,
  minHybridScore: 60,
  hybridEngineWeight: 0.6,
  maxTradesPerDay: 3,
  maxTradesPerZone: 1,
  requireSweep: false, // INTEGRATED: was true — too strict + displacement + HTF = 0 trades. Gemini checks sweep on chart.
  requireDisplacement: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  requireHTFZone: true,
  blockAsiaUnlessAPlus: true,
  blockNewsMinutes: 30,
  diagnosticMode: false, // Temporary analysis-only mode; never authorizes execution.
  geminiEnabled: true, // default true. Only a saved false in settings.json turns it OFF.
  alertsEnabled: true,
  contextualAlertsEnabled: true,
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  telegramChannelId: '',
  alertOnTesting: false,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertOnPending: true,
  symbols: ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: FROZEN_MIN_RR, minScore: FROZEN_MIN_SCORE, minScore100: FROZEN_MIN_SCORE, minHybridScore: 60, hybridEngineWeight: 0.6, requireSweep: false, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

export function cleanSettings(s) {
  const out = { ...s };
  // One-time migration from pre-v3 RR policy. Earlier defaults (1.5R/2R)
  // accidentally acted as mandatory filters. The new universal floor is >1R.
  if (Number(out.rrPolicyVersion || 0) < RR_POLICY_VERSION) {
    out.minRR = FROZEN_MIN_RR;
    out.frozenRules = { ...(out.frozenRules || {}), minRR: FROZEN_MIN_RR };
  }
  out.rrPolicyVersion = RR_POLICY_VERSION;
  // Frozen snapshots are migrated to canonical /100 scoring and a strictly >1R default.
  // Explicit later-version user RR settings remain respected.
  if (out.rulesFrozen) {
    const frozenRaw = Number(out.frozenRules?.minScore100 ?? out.frozenRules?.minScore ?? out.frozenRules?.minScore20 ?? out.minScore100 ?? out.minScore ?? out.minScore20 ?? FROZEN_MIN_SCORE);
    const frozenScore = Math.max(FROZEN_MIN_SCORE, frozenRaw <= 20 ? frozenRaw * 5 : frozenRaw);
    const frozenRR = Math.max(1, Number(out.frozenRules?.minRR ?? out.minRR ?? FROZEN_MIN_RR) || FROZEN_MIN_RR);
    out.minScore = frozenScore;
    out.minScore100 = frozenScore;
    out.minRR = frozenRR;
    out.minHybridScore = Number(out.frozenRules?.minHybridScore ?? out.minHybridScore ?? 60);
    out.hybridEngineWeight = Number(out.frozenRules?.hybridEngineWeight ?? out.hybridEngineWeight ?? 0.6);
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
      minScore100: frozenScore,
      minRR: frozenRR,
      requireSweep: out.requireSweep,
      requireDisplacement: true,
      requireHTFAlignment: true,
      requireFreshZone: true,
    };
  }
  // Canonical score settings use /100. Migrate legacy /20 settings once.
  if (out.minScore100 == null) {
    const legacy = Number(out.minScore20 ?? out.minScore);
    out.minScore100 = Number.isFinite(legacy) ? Math.max(FROZEN_MIN_SCORE, legacy <= 20 ? legacy * 5 : legacy) : FROZEN_MIN_SCORE;
  }
  out.minScore = out.minScore100;
  // Only Telegram is forced ON. Alert toggles are NEVER forced here.
  out.alertTelegram = true;
  out.alertOnTesting = false;
  for (const k of ['alertsEnabled', 'contextualAlertsEnabled', 'alertOnTesting', 'alertOnConfirmed', 'alertOnInvalidated', 'alertOnPending']) {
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
  out.minHybridScore = Math.min(100, Math.max(0, Number.isFinite(Number(out.minHybridScore)) ? Number(out.minHybridScore) : 60));
  out.hybridEngineWeight = Math.min(0.8, Math.max(0.5, Number.isFinite(Number(out.hybridEngineWeight)) ? Number(out.hybridEngineWeight) : 0.6));
  // Engine score thresholds are canonical /100 with a 75-point minimum release bar.
  out.minScore = Math.min(100, Math.max(FROZEN_MIN_SCORE, Number.isFinite(Number(out.minScore)) ? Number(out.minScore) : FROZEN_MIN_SCORE));
  out.minScore100 = Math.min(100, Math.max(FROZEN_MIN_SCORE, Number.isFinite(Number(out.minScore100 ?? out.minScore)) ? Number(out.minScore100 ?? out.minScore) : FROZEN_MIN_SCORE));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 3));
  for (const k of ['requireSweep', 'requireDisplacement', 'requireHTFAlignment', 'requireFreshZone', 'geminiEnabled', 'rulesFrozen', 'diagnosticMode']) {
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
  const safePatch = { ...patch, alertTelegram: true, alertOnTesting: false, rrPolicyVersion: RR_POLICY_VERSION };
  // Canonical score configuration is /100; accept old clients only as a migration input.
  if (safePatch.minScore100 == null && (safePatch.minScore != null || safePatch.minScore20 != null)) {
    const incoming = Number(safePatch.minScore100 ?? safePatch.minScore20 ?? safePatch.minScore);
    safePatch.minScore100 = Number.isFinite(incoming) ? (incoming <= 20 ? incoming * 5 : incoming) : FROZEN_MIN_SCORE;
  }
  if (safePatch.minScore100 != null) safePatch.minScore = safePatch.minScore100;
  // v4.7 INTEGRATED: if freezing now, snapshot CURRENT score + RR into frozenRules.
  // Otherwise old frozenRules { minScore: 15, minRR: 2.0 } stays forever and reload brings back 15/2.0.
  if (safePatch.rulesFrozen) {
    const fs_score = Number(safePatch.minScore100 ?? safePatch.minScore ?? cur.minScore100 ?? FROZEN_MIN_SCORE);
    const fs_rr = Math.min(5, Math.max(1, Number(safePatch.minRR ?? cur.minRR ?? FROZEN_MIN_RR) || FROZEN_MIN_RR));
    safePatch.frozenRules = {
      ...(cur.frozenRules || {}),
      ...(safePatch.frozenRules || {}),
      minScore: fs_score,
      minScore100: fs_score,
      minRR: fs_rr,
      minHybridScore: Number(safePatch.minHybridScore ?? cur.minHybridScore ?? 60),
      hybridEngineWeight: Number(safePatch.hybridEngineWeight ?? cur.hybridEngineWeight ?? 0.6),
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
