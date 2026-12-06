// Backend settings — FILE persistency only. No Supabase.
// File: backend/data/settings.json
// Frontend uses browser localStorage (smc-settings-v1).
// Backend uses this file. Route Settings.js bridges them: frontend POST -> this file -> getSettings() reads it live.
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'data', 'settings.json');

const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];

// v4.7 FIX: Frozen standard is now 12, not 15. Engine never reaches 15, so 15 = 0 trades.
// Gemini still confirms at 15+ on its own score (17+ counter-trend) — freeze is the Engine gate.
const FROZEN_MIN_SCORE = 12;

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: FROZEN_MIN_SCORE,
  minScore20: FROZEN_MIN_SCORE,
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
  geminiEnabled: true,
  alertsEnabled: true,
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  telegramChannelId: '',
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertOnPending: true,
  symbols: [...ALLOWED_SYMBOLS],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: 2.0, minScore: FROZEN_MIN_SCORE, minScore20: FROZEN_MIN_SCORE, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  // v4.7 FIX: NEVER hard-code 15 here. This was the bug — every save/load forced 15.
  // If frozen, use frozenRules snapshot (which is now 12). If no snapshot, use saved minScore, else 12.
  if (out.rulesFrozen) {
    const frozenScore = Number(out.frozenRules?.minScore ?? out.frozenRules?.minScore20 ?? out.minScore ?? out.minScore20 ?? FROZEN_MIN_SCORE);
    const frozenRR = Number(out.frozenRules?.minRR ?? out.minRR ?? 2.0);
    out.minScore = frozenScore;
    out.minScore20 = frozenScore;
    out.minRR = frozenRR;
    out.maxTradesPerDay = 2;
    out.requireSweep = true;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
    // Keep frozenRules in sync so next load doesn't revert to old 15
    out.frozenRules = {
      ...(out.frozenRules || {}),
      minScore: frozenScore,
      minScore20: frozenScore,
      minRR: frozenRR,
      requireSweep: true,
      requireDisplacement: true,
      requireHTFAlignment: true,
      requireFreshZone: true,
    };
  }
  if (out.minScore20 == null && out.minScore != null) out.minScore20 = out.minScore;
  if (out.minScore == null && out.minScore20 != null) out.minScore = out.minScore20;
  out.alertTelegram = true;
  for (const k of ['alertsEnabled', 'alertOnTesting', 'alertOnConfirmed', 'alertOnInvalidated', 'alertOnPending']) {
    if (typeof out[k] !== 'boolean') out[k] = DEFAULT_SETTINGS[k];
  }
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)].map(x => String(x).toUpperCase().trim()).filter(x => ALLOWED_SYMBOLS.includes(x));
    for (const sym of ALLOWED_SYMBOLS) {
      if (!out.symbols.includes(sym)) out.symbols.push(sym);
    }
    out.symbols.sort((a, b) => ALLOWED_SYMBOLS.indexOf(a) - ALLOWED_SYMBOLS.indexOf(b));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2.0));
  // v4.7 FIX: was `|| 15` and max 16. Now `|| 12` and max 20, so 12 saves.
  out.minScore = Math.min(20, Math.max(0, Number.isFinite(Number(out.minScore)) ? Number(out.minScore) : FROZEN_MIN_SCORE));
  out.minScore20 = Math.min(20, Math.max(0, Number.isFinite(Number(out.minScore20 ?? out.minScore)) ? Number(out.minScore20 ?? out.minScore) : FROZEN_MIN_SCORE));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 2));
  for (const k of ['requireSweep', 'requireDisplacement', 'requireHTFAlignment', 'requireFreshZone', 'geminiEnabled', 'rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
  }
  for (const k of ['telegramBotToken', 'telegramChatId', 'telegramChannelId', 'mode']) {
    if (out[k] == null) out[k] = DEFAULT_SETTINGS[k] ?? '';
  }
  return out;
}

async function readFile() {
  try {
    const raw = await fs.readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed?.value ?? parsed;
  } catch {
    return null;
  }
}

async function writeFile(settings) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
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
  const safePatch = { ...patch, alertTelegram: true };
  if (safePatch.minScore != null && safePatch.minScore20 == null) safePatch.minScore20 = safePatch.minScore;
  if (safePatch.minScore20 != null && safePatch.minScore == null) safePatch.minScore = safePatch.minScore20;
  // v4.7 FIX: if freezing now, snapshot the CURRENT score into frozenRules.
  // Otherwise the old frozenRules { minScore: 15 } stays forever and reload brings back 15.
  if (safePatch.rulesFrozen) {
    const fs_score = Number(safePatch.minScore ?? safePatch.minScore20 ?? cur.minScore ?? FROZEN_MIN_SCORE);
    safePatch.frozenRules = {
      ...(cur.frozenRules || {}),
      ...(safePatch.frozenRules || {}),
      minScore: fs_score,
      minScore20: fs_score,
      minRR: safePatch.minRR ?? cur.minRR ?? 2.0,
    };
  }
  const next = cleanSettings({ ...cur, ...safePatch });
  await writeFile(next);
  return next;
}

export async function setGeminiEnabled(enabled) {
  const cur = await getSettings();
  const next = cleanSettings({ ...cur, geminiEnabled: !!enabled });
  await writeFile(next);
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;
