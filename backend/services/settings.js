import fs from 'fs';
import path from 'path';

const FILE = path.join(process.cwd(), 'data', 'settings.json');

const ALLOWED_SYMBOLS = ['XAUUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','USDJPY'];

const DEFAULTS = {
  minRR: 2.0,
  minScore: 12,
  requireSweep: false,
  requireDisplacement: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  maxTradesPerDay: 3,
  symbols: [...ALLOWED_SYMBOLS],
  geminiEnabled: true,
  alertsEnabled: true,
  alertTelegram: true,
  telegramChatId: '',
  telegramBotToken: '',
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  mode: 'PAPER',
  rulesFrozen: false,
  frozenAt: null,
};

function cleanSettings(s) {
  const out = { ...s };
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)]
      .map(x => String(x).toUpperCase().trim())
      .filter(x => ALLOWED_SYMBOLS.includes(x));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2));
  out.minScore = Math.min(14, Math.max(0, Number(out.minScore) || 12));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 3));
  for (const k of ['requireSweep','requireDisplacement','requireHTFAlignment','requireFreshZone','geminiEnabled','alertsEnabled','alertTelegram','alertOnTesting','alertOnConfirmed','alertOnInvalidated','rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULTS[k];
  }
  return out;
}

export function getSettings() {
  let fileData = {};
  try {
    if (!fs.existsSync(FILE)) {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(DEFAULTS, null, 2));
    } else {
      fileData = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    }
  } catch {}

  let merged = cleanSettings({ ...DEFAULTS, ...fileData });

  // --- FIX: Render env vars override empty file values ---
  // This is why Telegram never sent - file had '' and false
  if (process.env.TELEGRAM_BOT_TOKEN) merged.telegramBotToken = process.env.TELEGRAM_BOT_TOKEN.trim();
  if (process.env.TELEGRAM_CHAT_ID) merged.telegramChatId = process.env.TELEGRAM_CHAT_ID.trim();
  // If env has token+chat, force Telegram on even if file says false
  if (merged.telegramBotToken && merged.telegramChatId) merged.alertTelegram = true;
  if (merged.telegramBotToken && merged.telegramChatId) merged.alertsEnabled = true;

  return merged;
}

export function saveSettings(patch) {
  const cur = getSettings();
  const next = cleanSettings({ ...cur, ...patch });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}