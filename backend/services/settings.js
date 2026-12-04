import { supabase } from '../lib/supabase.js';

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
  alertTelegram: true, // ALWAYS ON
  telegramChatId: '',
  telegramBotToken: '',
  alertOnTesting: false,
  alertOnConfirmed: true,
  alertOnInvalidated: false,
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
  // Telegram ALWAYS ON — ignore any saved false / patch false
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

export async function getSettings() {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'main')
      .single();

    if (error || !data) {
      // First run - seed defaults in Supabase
      const seeded = { ...DEFAULT_SETTINGS, alertTelegram: true };
      await supabase.from('settings').upsert({
        key: 'main',
        value: seeded,
        updated_at: new Date().toISOString()
      });
      return seeded;
    }
    return cleanSettings({ ...DEFAULT_SETTINGS, ...data.value, alertTelegram: true });
  } catch {
    return { ...DEFAULT_SETTINGS, alertTelegram: true };
  }
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  // Block turning Telegram off via API / frontend
  const safePatch = { ...patch, alertTelegram: true };
  const next = cleanSettings({ ...cur, ...safePatch });

  const { error } = await supabase.from('settings').upsert({
    key: 'main',
    value: next,
    updated_at: new Date().toISOString()
  });
  if (error) throw error;
  return next;
}

export const updateSettings = saveSettings;
export default DEFAULT_SETTINGS;