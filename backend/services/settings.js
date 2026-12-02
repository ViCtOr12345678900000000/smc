import fs from 'fs';
import path from 'path';

const FILE = path.join(process.cwd(), 'data', 'settings.json');
const ALLOWED_SYMBOLS = ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY'];

export const DEFAULT_SETTINGS = {
  mode: 'GOD',
  minScore: 15,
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
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  // INTEGRATED: User controls these. Was all forced true in cleanSettings + saveSettings.
  alertOnTesting: false,
  alertOnConfirmed: true,
  alertOnInvalidated: false,
  symbols: [...ALLOWED_SYMBOLS],
  rulesFrozen: true,
  frozenAt: null,
  frozenRules: { minRR: 2.5, minScore: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

function cleanSettings(s) {
  const out = { ...s };
  if (out.rulesFrozen) {
    out.minScore = 15;
    out.minRR = 2.5;
    out.maxTradesPerDay = 2;
    out.requireSweep = true;
    out.requireDisplacement = true;
    out.requireHTFAlignment = true;
    out.requireFreshZone = true;
  }
  // INTEGRATED FIX: Was out.alertsEnabled = true; out.alertTelegram = true; out.alertOn* = true; (twice). Removed.
  for (const k of ['alertsEnabled','alertTelegram','alertOnTesting','alertOnConfirmed','alertOnInvalidated']) {
    if (typeof out[k] !== 'boolean') out[k] = DEFAULT_SETTINGS[k];
  }
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)].map(x => String(x).toUpperCase().trim()).filter(x => ALLOWED_SYMBOLS.includes(x));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2.5));
  out.minScore = Math.min(16, Math.max(0, Number(out.minScore) || 15));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 2));
  for (const k of ['requireSweep','requireDisplacement','requireHTFAlignment','requireFreshZone','geminiEnabled','rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULT_SETTINGS[k];
  }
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
  // INTEGRATED FIX: Was { ...patch, alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true }. Removed — patch wins.
  const next = cleanSettings({ ...cur, ...patch });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;