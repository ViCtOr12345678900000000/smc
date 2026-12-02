import fs from 'fs';
import path from 'path';

const FILE = path.join(process.cwd(), 'data', 'settings.json');

// Free plan only — XAGUSD / AUDUSD / US30 / SPX500 cause 400 + 429
const ALLOWED_SYMBOLS = ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY'];

// GOD MODE — Trades better than human by NOT trading like human
// INTEGRATED: Telegram ALWAYS ON
export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: 15, // A+ ONLY
  minRR: 2.5,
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
  alertTelegram: true, // INTEGRATED: was false -> now true, always on
  telegramChatId: '',
  telegramBotToken: '',
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  symbols: [...ALLOWED_SYMBOLS],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: 2.5, minScore: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  // GOD MODE frozen — file / UI can never lower it
  if (out.rulesFrozen) {
    out.minScore = 15;
    out.minRR = 2.5;
    out.maxTradesPerDay = 2;
    out.requireSweep = true;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
  }
  // INTEGRATED: Telegram + Alerts ALWAYS ON — ignore any saved / patched false
  out.alertsEnabled = true;
  out.alertTelegram = true;
  out.alertOnTesting = true;
  out.alertOnConfirmed = true;
  out.alertOnInvalidated = true;

  // Dedupe + filter to allowed only
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)]
      .map(x => String(x).toUpperCase().trim())
      .filter(x => ALLOWED_SYMBOLS.includes(x));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  // Clamp — minScore can go to 16, not 14
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2.5));
  out.minScore = Math.min(16, Math.max(0, Number(out.minScore) || 15));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 2));
  for (const k of ['requireSweep','requireDisplacement','requireHTFAlignment','requireFreshZone','geminiEnabled','rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
  }
  // INTEGRATED: Don't let the boolean loop above ever flip Telegram back — force again after loop
  out.alertsEnabled = true;
  out.alertTelegram = true;
  out.alertOnTesting = true;
  out.alertOnConfirmed = true;
  out.alertOnInvalidated = true;
  return out;
}

export function getSettings() {
  try {
    if (!fs.existsSync(FILE)) {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
      return { ...DEFAULT_SETTINGS };
    }
    const fileData = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return cleanSettings({ ...DEFAULT_SETTINGS, ...fileData });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch) {
  const cur = getSettings();
  // INTEGRATED: Strip any OFF attempt from patch before merging
  const safePatch = { ...patch, alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true };
  const next = cleanSettings({ ...cur, ...safePatch });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;