import fs from 'fs';
import path from 'path';

const FILE = path.join(process.cwd(), 'data', 'settings.json');

// FIXED: Free plan only - 6 symbols, no duplicates, no paid-only symbols
// XAGUSD / US30 / SPX500 need Grow/Venture plan - they were causing 400 + 429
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
  alertTelegram: false,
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

  // 1. Dedupe + filter to allowed only - kills XAGUSD/US30/SPX500/duplicates
  if (Array.isArray(out.symbols)) {
    out.symbols = [...new Set(out.symbols)]
      .map(x => String(x).toUpperCase().trim())
      .filter(x => ALLOWED_SYMBOLS.includes(x));
    if (out.symbols.length === 0) out.symbols = [...ALLOWED_SYMBOLS];
  } else {
    out.symbols = [...ALLOWED_SYMBOLS];
  }

  // 2. Clamp numbers - prevents saving minScore:99 / minRR:0 from UI
  out.minRR = Math.min(5, Math.max(1, Number(out.minRR) || 2));
  out.minScore = Math.min(14, Math.max(0, Number(out.minScore) || 12));
  out.maxTradesPerDay = Math.min(10, Math.max(1, Number(out.maxTradesPerDay) || 3));

  // 3. Booleans
  for (const k of ['requireSweep','requireDisplacement','requireHTFAlignment','requireFreshZone','geminiEnabled','alertsEnabled','alertTelegram','alertOnTesting','alertOnConfirmed','alertOnInvalidated','rulesFrozen']) {
    if (typeof out[k] !== 'boolean') out[k] = !!DEFAULTS[k];
  }

  return out;
}

export function getSettings() {
  try {
    if (!fs.existsSync(FILE)) {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(DEFAULTS, null, 2));
      return { ...DEFAULTS };
    }
    const fileData = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    // DEFAULTS first, file overrides, then clean - file can never re-introduce bad symbols
    return cleanSettings({ ...DEFAULTS, ...fileData });
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const cur = getSettings();
  const next = cleanSettings({ ...cur, ...patch });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}