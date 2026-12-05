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

const ALLOWED_SYMBOLS = ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY'];

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: 15,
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
  // ALLOW ALL ALERTS — Testing + Confirmed + Invalidated all ON by default
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  symbols: [...ALLOWED_SYMBOLS],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: 2.0, minScore: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  if (out.rulesFrozen) {
    out.minScore = 15;
    out.minRR = 2.0;
    out.maxTradesPerDay = 2;
    out.requireSweep = true;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
  }
  // Only Telegram is forced ON. Alert toggles are NEVER forced here.
  out.alertTelegram = true;
  for (const k of ['alertsEnabled','alertOnTesting','alertOnConfirmed','alertOnInvalidated']) {
    if (typeof out[k] !== 'boolean') out[k] = DEFAULT_SETTINGS[k];
  }
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)].map(x => String(x).toUpperCase().trim()).filter(x => ALLOWED_SYMBOLS.includes(x));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2.0));
  out.minScore = Math.min(16, Math.max(0, Number(out.minScore) || 15));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 2));
  for (const k of ['requireSweep','requireDisplacement','requireHTFAlignment','requireFreshZone','geminiEnabled','rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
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
  // Only force Telegram ON. Testing / Confirmed / Invalidated pass through untouched.
  const safePatch = { ...patch, alertTelegram: true };
  const next = cleanSettings({ ...cur, ...safePatch });
  await writeFile(next);
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;
