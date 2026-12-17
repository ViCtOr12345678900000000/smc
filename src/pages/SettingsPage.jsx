import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings, API_URL, clearScannerCache } from '../lib/api';
import { getDailyThemeId, THEME_KEY } from '../lib/dailyTheme';

const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];
const inputCls =
  'bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-4 py-2.5 text-[13px] outline-none focus:border-[var(--smc-accent)] disabled:opacity-50 w-full transition text-[var(--smc-text)]';
const LS_KEY = 'smc-settings-v1';
const FROZEN_MIN_SCORE = 75;
const FROZEN_MIN_RR = 1;

const DEFAULTS = {
  symbols: [...ALLOWED_SYMBOLS].slice(0, 6),
  minRR: FROZEN_MIN_RR,
  minScore: FROZEN_MIN_SCORE,
  minHybridScore: 60,
  hybridEngineWeight: 0.6,
  requireDisplacement: true,
  requireSweep: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  requireHTFZone: true,
  blockAsiaUnlessAPlus: true,
  blockNewsMinutes: 30,
  maxTradesPerDay: 2,
  maxTradesPerZone: 1,
  mode: 'GOD',
  rulesFrozen: true,
  diagnosticMode: false,
  frozenAt: null,
  unfrozenAt: null,
  geminiEnabled: true,
  alertsEnabled: true,
  contextualAlertsEnabled: true,
  alertOnTesting: false,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertOnPending: true,
  alertTelegram: true,
  telegramBotToken: '',
  telegramChatId: '',
  telegramChannelId: '',
  frozenRules: {
    minRR: FROZEN_MIN_RR,
    minScore: FROZEN_MIN_SCORE,
    minHybridScore: 60,
    hybridEngineWeight: 0.6,
    requireSweep: true,
    requireDisplacement: true,
    requireHTFAlignment: true,
    requireFreshZone: true,
  },
};

const THEMES = [
  { id: 'aurora', name: 'Aurora Gradient', desc: 'Sapphire, cyan, jade and violet surfaces', swatches: ['#EAF4FF', '#2F6BFF', '#16B8A6', '#8067F2'] },
  { id: 'ivory', name: 'Obsidian Gold', desc: 'Warm ivory, champagne and deep teal', swatches: ['#FBF7EF', '#B8872E', '#D95F45'] },
  { id: 'arctic', name: 'Arctic Blue', desc: 'Sapphire, cyan and amber accents', swatches: ['#EFF6FF', '#2457E6', '#00A6C8', '#F59E0B'] },
  { id: 'sage', name: 'Midnight Emerald', desc: 'Emerald, mint and bronze accents', swatches: ['#0D1916', '#187A61', '#91A83B', '#D58B36'] },
  { id: 'rose', name: 'Rose Quartz', desc: 'Plum, violet and warm copper accents', swatches: ['#FFF3F5', '#7356C8', '#D88A45'] },
  { id: 'classic-white', name: 'Classic White', desc: 'Crisp white canvas and high-contrast ink', swatches: ['#FFFFFF', '#F3F4F6', '#111827'] },
  { id: 'classic-black', name: 'Classic Black', desc: 'High-contrast dark canvas and sharp typography', swatches: ['#050505', '#171717', '#FFFFFF'] },
  { id: 'carbon-slate', name: 'Carbon Slate', desc: 'Graphite surfaces with electric blue accents', swatches: ['#111820', '#273747', '#4D9FFF', '#DCE8F5'] },
  { id: 'crimson-circuit', name: 'Crimson Circuit', desc: 'Deep charcoal with crimson and silver highlights', swatches: ['#151014', '#3A1B28', '#E34D68', '#D9DDE5'] },
  { id: 'copper-dusk', name: 'Copper Dusk', desc: 'Dark umber, copper and muted sand', swatches: ['#1C1714', '#38271F', '#C4774B', '#E7C7A6'] },
  { id: 'solar-flare', name: 'Solar Flare', desc: 'Warm light surfaces with amber and orange accents', swatches: ['#FFF8E9', '#F2E4C7', '#E59A24', '#D65B32'] },
  { id: 'ocean-depth', name: 'Ocean Depth', desc: 'Deep navy with turquoise and sea-glass accents', swatches: ['#071A24', '#103746', '#12A6A0', '#8AD9D0'] },
  { id: 'violet-nebula', name: 'Violet Nebula', desc: 'Midnight plum with violet and magenta highlights', swatches: ['#171126', '#30204D', '#9670F5', '#E17ACB'] },
  { id: 'sandstone-pro', name: 'Sandstone Pro', desc: 'Soft stone neutrals with forest-green accents', swatches: ['#F1EDE4', '#FBF9F3', '#52745D', '#273A30'] },
];

function ThemePalettePicker() {
  const [theme, setTheme] = useState(() => getDailyThemeId());
  const selectedTheme = THEMES.find((t) => t.id === theme) || THEMES[0];

  useEffect(() => {
    const applyDailyTheme = () => setTheme(getDailyThemeId());
    applyDailyTheme();
    const timer = setInterval(applyDailyTheme, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.smcTheme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {}
  }, [theme]);

  return (
    <section className="theme-picker border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4 sm:p-5 space-y-3">
      <div>
        <h3 className="font-bold text-[15px] uppercase tracking-wider">Workspace appearance</h3>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">
          The workspace rotates palette automatically each day (Africa/Lagos).
        </p>
      </div>
      <div className="flex items-center justify-between gap-3 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-3">
        <span className="flex h-10 w-20 shrink-0 overflow-hidden border border-[var(--smc-border)]">
          {selectedTheme.swatches.map((c) => (
            <i key={c} className="flex-1" style={{ background: c }} />
          ))}
        </span>
        <span className="min-w-0">
          <b className="block text-[12px]">{selectedTheme.name}</b>
          <small className="mt-0.5 block text-[10px] text-[var(--smc-muted)]">{selectedTheme.desc}</small>
        </span>
        <span className="ml-auto text-[10px] font-extrabold tracking-wider px-2.5 py-1 border border-[var(--smc-border)]">
          DAILY LOCK
        </span>
      </div>
    </section>
  );
}

function Field({ label, children, help }) {
  return (
    <div className="bg-[var(--smc-surface)] border border-[var(--smc-border)] p-5 relative">
      <div className="absolute top-0 left-0 right-0 h-[2px] bg-[var(--smc-accent)]" />
      <p className="font-bold text-[14.5px] tracking-tight">{label}</p>
      {help && <p className="text-[11.5px] text-[var(--smc-muted)] mt-1 leading-relaxed">{help}</p>}
      <div className="mt-3.5">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={!!checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`w-[46px] h-[24px] p-[2px] border transition shrink-0 ${
        checked
          ? 'bg-[var(--smc-accent)] border-[var(--smc-accent)]'
          : 'bg-[var(--smc-surface-raised)] border-[var(--smc-border)]'
      } disabled:opacity-50`}
    >
      <div
        className={`w-[18px] h-[18px] bg-white transition ${
          checked ? 'translate-x-[22px]' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Number(parsed.rrPolicyVersion || 0) < 3) parsed.minRR = 1;
    const legacyScore = Number(parsed.minScore100 ?? parsed.minScore);
    parsed.minScore100 = Number.isFinite(legacyScore) ? Math.max(FROZEN_MIN_SCORE, legacyScore <= 20 ? legacyScore * 5 : legacyScore) : FROZEN_MIN_SCORE;
    parsed.minScore = parsed.minScore100;
    parsed.rrPolicyVersion = 3;
    return parsed;
  } catch {
    return null;
  }
}

export default function SettingsPage() {
  const [s, setS] = useState(() => ({ ...DEFAULTS, ...(loadLocal() || {}), alertTelegram: true }));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [testing, setTesting] = useState(false);
  const [sendingSample, setSendingSample] = useState(false);
  const [resettingAnalytics, setResettingAnalytics] = useState(false);
  const [savingContextual, setSavingContextual] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(null);

  useEffect(() => {
    let active = true;
    fetchSettings()
      .then((data) => {
        if (!active) return;
        if (!data || data.minScore == null) return;
        const local = loadLocal() || {};
        const merged = {
          ...DEFAULTS,
          ...local,
          ...data,
          minScore: Number(data.minScore100 ?? data.minScore ?? FROZEN_MIN_SCORE),
          minScore100: Number(data.minScore100 ?? data.minScore ?? FROZEN_MIN_SCORE),
          rrPolicyVersion: 3,
          alertTelegram: true,
          telegramBotToken: local.telegramBotToken || data.telegramBotToken || '',
          telegramChatId: local.telegramChatId || data.telegramChatId || '',
          telegramChannelId: local.telegramChannelId || data.telegramChannelId || data.channelId || '',
          symbols: data.symbols?.length ? data.symbols : local.symbols || DEFAULTS.symbols,
          alertsEnabled: data.alertsEnabled ?? local.alertsEnabled ?? DEFAULTS.alertsEnabled,
          contextualAlertsEnabled: data.contextualAlertsEnabled ?? local.contextualAlertsEnabled ?? DEFAULTS.contextualAlertsEnabled,
          alertOnTesting: data.alertOnTesting ?? local.alertOnTesting ?? DEFAULTS.alertOnTesting,
          alertOnConfirmed: data.alertOnConfirmed ?? local.alertOnConfirmed ?? DEFAULTS.alertOnConfirmed,
          alertOnInvalidated: data.alertOnInvalidated ?? local.alertOnInvalidated ?? DEFAULTS.alertOnInvalidated,
          alertOnPending: data.alertOnPending ?? local.alertOnPending ?? DEFAULTS.alertOnPending,
          blockAsiaUnlessAPlus: data.blockAsiaUnlessAPlus ?? local.blockAsiaUnlessAPlus ?? DEFAULTS.blockAsiaUnlessAPlus,
          blockNewsMinutes: data.blockNewsMinutes ?? local.blockNewsMinutes ?? DEFAULTS.blockNewsMinutes,
          maxTradesPerZone: data.maxTradesPerZone ?? local.maxTradesPerZone ?? DEFAULTS.maxTradesPerZone,
          diagnosticMode: data.diagnosticMode ?? local.diagnosticMode ?? false,
        };

        if (merged.rulesFrozen) {
          const fr = merged.frozenRules || {};
          merged.minScore = Number(fr.minScore100 ?? fr.minScore ?? merged.minScore100 ?? FROZEN_MIN_SCORE);
          merged.minScore100 = merged.minScore;
          merged.minRR = fr.minRR ?? FROZEN_MIN_RR;
          merged.maxTradesPerDay = 2;
          merged.requireSweep = true;
          merged.requireDisplacement = true;
          merged.requireHTFAlignment = true;
          merged.requireFreshZone = true;
        }

        setS(merged);
        try {
          localStorage.setItem(LS_KEY, JSON.stringify(merged));
        } catch {}
      })
      .catch(() => {
        if (active) setError('Could not load server settings. Showing the last locally saved settings.');
      });

    return () => {
      active = false;
    };
  }, []);

  const update = (patch) => {
    setS((prev) => {
      const next = { ...prev, ...patch, alertTelegram: true };
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const persistContextualToggle = async (enabled) => {
    const previous = s.contextualAlertsEnabled !== false;
    const next = { ...s, contextualAlertsEnabled: !!enabled, alertTelegram: true };
    update({ contextualAlertsEnabled: !!enabled });
    setSavingContextual(true);
    setError('');
    try {
      const result = await saveSettings(next);
      if (!result || result.error) throw new Error(result?.error || 'Server did not confirm the contextual setting.');
      const merged = { ...next, ...result, alertTelegram: true };
      setS(merged);
      try { localStorage.setItem(LS_KEY, JSON.stringify(merged)); } catch {}
      setStatusNote(enabled ? 'Contextual monitoring enabled.' : 'Contextual monitoring, Telegram alerts, on-site alerts and outcome processing are now OFF.');
    } catch (e) {
      update({ contextualAlertsEnabled: previous });
      setError(`Could not save contextual setting: ${e.message}`);
    } finally {
      setSavingContextual(false);
    }
  };

  const toggleSymbol = (sym) => {
    const has = s.symbols.includes(sym);
    update({
      symbols: has ? s.symbols.filter((x) => x !== sym) : [...s.symbols, sym],
    });
  };

  const applyUnfreeze = () => {
    update({ rulesFrozen: false, unfrozenAt: new Date().toISOString() });
    setPendingConfirm(null);
    setStatusNote('Rules unfrozen. Any active 100-trade frozen benchmark is now marked void.');
  };

  const freezeRules = () => {
    const frozenRules = {
      minRR: Number(s.minRR) || FROZEN_MIN_RR,
      minScore: Number(s.minScore) || FROZEN_MIN_SCORE,
      minScore100: Number(s.minScore100 ?? s.minScore) || FROZEN_MIN_SCORE,
      minHybridScore: Number(s.minHybridScore ?? 60),
      hybridEngineWeight: Number(s.hybridEngineWeight ?? 0.6),
      requireSweep: !!s.requireSweep,
      requireDisplacement: !!s.requireDisplacement,
      requireHTFAlignment: !!s.requireHTFAlignment,
      requireFreshZone: !!s.requireFreshZone,
    };
    update({ rulesFrozen: true, frozenAt: new Date().toISOString(), frozenRules });
    setStatusNote('Rules frozen with current threshold snapshot.');
  };

  const save = async () => {
    setError('');
    setStatusNote('');
    const numScore = Number(s.minScore);
    const numHybridScore = Number(s.minHybridScore ?? 60);
    const numEngineWeight = Number(s.hybridEngineWeight ?? 0.6);
    const numRR = Number(s.minRR);
    const numMaxDay = Number(s.maxTradesPerDay);
    const numMaxZone = Number(s.maxTradesPerZone);
    const numNews = Number(s.blockNewsMinutes);

    if (!Number.isFinite(numScore) || numScore < 75 || numScore > 100) return setError('Minimum Engine Score must be 0–100');
    if (!Number.isFinite(numHybridScore) || numHybridScore < 0 || numHybridScore > 100) return setError('Minimum Hybrid Score must be 0–100');
    if (!Number.isFinite(numEngineWeight) || numEngineWeight < 0.5 || numEngineWeight > 0.8) return setError('Engine score weight must be 50–80%');
    if (!Number.isFinite(numRR) || numRR < 1 || numRR > 5) return setError('Min R:R must be 1–5');
    if (!Number.isInteger(numMaxDay) || numMaxDay < 1 || numMaxDay > 10) return setError('Max Trades/Day must be 1–10');
    if (!Number.isInteger(numMaxZone) || numMaxZone < 1 || numMaxZone > 5) return setError('Max Trades/Zone must be 1–5');
    if (!Number.isFinite(numNews) || numNews < 0 || numNews > 120) return setError('Block News must be 0–120 minutes');
    if (!Array.isArray(s.symbols) || !s.symbols.length) return setError('Pick at least 1 symbol');
    if (s.symbols.some((sym) => !ALLOWED_SYMBOLS.includes(sym))) return setError('Unsupported symbol selected.');
    if (s.alertsEnabled && (!s.telegramBotToken || !s.telegramChatId)) {
      return setError('Alerts are ON — paste Bot Token + Chat ID first, or turn Alerts Enabled off.');
    }

    try {
      const payload = {
        ...s,
        minScore: numScore,
        minScore100: numScore,
        rrPolicyVersion: 3,
        alertTelegram: true,
        telegramChannelId: (s.telegramChannelId || '').trim(),
        frozenRules: s.rulesFrozen
          ? {
              minRR: numRR,
              minScore: numScore,
              minScore100: numScore,
              minHybridScore: numHybridScore,
              hybridEngineWeight: numEngineWeight,
              requireSweep: s.requireSweep,
              requireDisplacement: s.requireDisplacement,
              requireHTFAlignment: s.requireHTFAlignment,
              requireFreshZone: s.requireFreshZone,
            }
          : s.frozenRules,
      };
      const r = await saveSettings(payload);
      if (!r || r.error) throw new Error(r?.error || 'The server did not confirm that settings were saved.');
      const merged = { ...payload, ...r, alertTelegram: true, telegramChannelId: payload.telegramChannelId };
      setS(merged);
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(merged));
      } catch {}
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e.message || 'Could not save settings.');
    }
  };

  const testTelegram = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) {
      return setError('Paste Bot Token + Chat ID first, then Save, then Test');
    }
    setTesting(true);
    setError('');
    setStatusNote('');
    try {
      const response = await fetch(`${API_URL}/api/settings/test-telegram`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramBotToken: s.telegramBotToken,
          telegramChatId: s.telegramChatId,
          telegramChannelId: s.telegramChannelId || '',
        }),
      });
      const r = await response.json().catch(() => ({}));
      if (!response.ok || r.error) throw new Error(r.error || `Telegram test failed (${response.status})`);
      setStatusNote(
        `Test message dispatched to ${s.telegramChannelId ? 'chat and channel' : 'personal chat'}.`
      );
    } catch (e) {
      setError(e.message || 'Telegram test failed.');
    } finally {
      setTesting(false);
    }
  };

  const sendSampleSetup = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) {
      return setError('Paste Bot Token + Chat ID first, then Save, then Send Sample');
    }
    setSendingSample(true);
    setError('');
    setStatusNote('');
    try {
      const response = await fetch(`${API_URL}/api/settings/sample-setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramBotToken: s.telegramBotToken,
          telegramChatId: s.telegramChatId,
          telegramChannelId: s.telegramChannelId || '',
        }),
      });
      const r = await response.json().catch(() => ({}));
      if (!response.ok || r.error) throw new Error(r.error || `Sample send failed (${response.status})`);
      setStatusNote(
        `Sample sent: Entry ${r.sample?.entry} · SL ${r.sample?.sl} · TP1 ${r.sample?.tp1} · RR ${r.sample?.rr}R.`
      );
    } catch (e) {
      setError(e.message || 'Sample Telegram send failed.');
    } finally {
      setSendingSample(false);
    }
  };

  const executeResetAnalytics = async () => {
    setPendingConfirm(null);
    setResettingAnalytics(true);
    setError('');
    setStatusNote('');
    try {
      const response = await fetch(`${API_URL}/api/settings/reset-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.error) throw new Error(result.error || `Reset failed (${response.status})`);
      for (const key of [
        'backtestHistory',
        'lastBacktest',
        'smc:backtest-history',
        'smc:last-backtest',
        'analyticsCache',
        'scannerCache',
      ]) {
        try {
          localStorage.removeItem(key);
        } catch {}
      }
      clearScannerCache();
      window.dispatchEvent(new CustomEvent('smc:analytics-reset', { detail: result.cleared || {} }));
      window.dispatchEvent(new CustomEvent('smc:history-refresh', { detail: { reason: 'analytics-reset' } }));
      setStatusNote(
        `Analytics reset complete (${result.cleared?.alerts || 0} alerts, ${
          result.cleared?.evaluations || 0
        } evaluations, ${result.cleared?.systemTrades || 0} system setup rows cleared).`
      );
    } catch (e) {
      setError(e.message || 'Analytics reset failed.');
    } finally {
      setResettingAnalytics(false);
    }
  };

  const alertRow = (label, desc, key) => (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--smc-border)] last:border-b-0">
      <div>
        <p className="font-semibold text-[13.5px]">{label}</p>
        <p className="text-[11.5px] text-[var(--smc-muted)]">{desc}</p>
      </div>
      <Toggle checked={!!s[key]} disabled={!s.alertsEnabled} label={label} onChange={(v) => update({ [key]: v })} />
    </div>
  );

  return (
    <div className="smc-page smc-settings-page smc-page-settings smc-view-settings space-y-5 w-full max-w-[1120px] min-w-0">
      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--smc-accent)]">Configuration</p>
        <h2 className="font-bold tracking-tight text-[24px] mt-1">Settings</h2>
        <p className="text-[12.5px] text-[var(--smc-muted)] mt-1">
          Control symbols, risk filters, frozen test rules, and Telegram notifications.
        </p>
      </div>

      <ThemePalettePicker />

      <Field label="Diagnostic Mode — 50% Softer Filters" help="ON runs a temporary analysis-only pass with soft score thresholds reduced by 50% and permits directional Gemini candidates to appear as DIAGNOSTIC TESTING. It does not create fake candle evidence, bypass Engine-owned locations, structural invalidation, completed-candle checks, or risk geometry, and it cannot publish executable trades or trade alerts. OFF restores the normal frozen production rules.">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[13px] font-bold">{s.diagnosticMode ? 'DIAGNOSTIC MODE ACTIVE' : 'PRODUCTION FILTERS ACTIVE'}</p>
            <p className="text-[11px] text-[var(--smc-muted)] mt-1">{s.diagnosticMode ? 'Relaxed analysis only · no live trade authorization' : 'Current strict settings are unchanged'}</p>
          </div>
          <Toggle checked={!!s.diagnosticMode} disabled={savingContextual} label="Diagnostic Mode" onChange={async (enabled) => {
            const previous = !!s.diagnosticMode;
            const next = { ...s, diagnosticMode: enabled, alertTelegram: true };
            update({ diagnosticMode: enabled });
            try {
              const result = await saveSettings(next);
              if (!result || result.error) throw new Error(result?.error || 'Server did not confirm the setting.');
              const merged = { ...next, ...result, diagnosticMode: enabled, alertTelegram: true };
              setS(merged);
              try { localStorage.setItem(LS_KEY, JSON.stringify(merged)); } catch {}
              setStatusNote(enabled ? 'Diagnostic Mode enabled. Results are observational TESTING only; no executable signals will be released.' : 'Diagnostic Mode disabled. Normal frozen production filters restored.');
            } catch (e) {
              update({ diagnosticMode: previous });
              setError(`Could not save Diagnostic Mode: ${e.message}`);
            }
          }} />
        </div>
      </Field>

      {pendingConfirm && (
        <div className="border border-[var(--smc-accent)] bg-[var(--smc-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold">{pendingConfirm.message}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={pendingConfirm.action === 'unfreeze' ? applyUnfreeze : executeResetAnalytics}
              className="px-4 py-2 bg-rose-600 text-white text-xs font-bold uppercase tracking-wider"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setPendingConfirm(null)}
              className="px-4 py-2 border border-[var(--smc-border)] text-xs font-bold uppercase tracking-wider"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 bg-rose-500/10 border border-rose-500/40 text-[13px] text-rose-700 font-medium">
          {error}
        </div>
      )}

      {statusNote && (
        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/40 text-[13px] text-emerald-800 font-medium">
          {statusNote}
        </div>
      )}

      <Field
        label="Symbols — Free Plan (Max 6)"
        help="Keep active watchlist focused to avoid rate limits during scanner cycles."
      >
        <div className="flex flex-wrap gap-2">
          {ALLOWED_SYMBOLS.map((sym) => (
            <button
              type="button"
              key={sym}
              disabled={s.rulesFrozen}
              onClick={() => toggleSymbol(sym)}
              className={`px-4 py-2.5 text-[12px] font-bold border transition ${
                s.symbols?.includes(sym)
                  ? 'bg-[var(--smc-accent)] text-white border-[var(--smc-accent)]'
                  : 'bg-[var(--smc-surface-raised)] text-[var(--smc-muted)] border-[var(--smc-border)] hover:border-[var(--smc-accent)]'
              } disabled:opacity-50`}
            >
              {sym}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-[var(--smc-muted)] mt-2.5">
          Selected: {s.symbols?.join(', ') || 'None'}
        </p>
      </Field>

      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Minimum Risk : Reward" help="Executable TP1 must be strictly above 1R. Raise this only if you intentionally want a higher minimum.">
          <input
            type="number"
            step="0.01"
            min="1"
            max="5"
            value={s.minRR}
            onChange={(e) => update({ minRR: e.target.value === '' ? '' : Number(e.target.value) })}
            disabled={s.rulesFrozen}
            className={inputCls}
            style={{ maxWidth: 140 }}
          />
        </Field>
        <Field
          label="Minimum Gemini PA Evidence Score (0–100)"
          help="Gemini must provide at least this much explicit completed-candle price-action evidence. This is not a win probability; location, structural invalidation, geometry and account-risk safeguards still apply."
        >
          <input
            type="number"
            step="5"
            min="0"
            max="100"
            value={s.minHybridScore ?? 60}
            onChange={(e) => update({ minHybridScore: e.target.value === '' ? '' : Number(e.target.value) })}
            disabled={s.rulesFrozen}
            className={inputCls}
            style={{ maxWidth: 140 }}
          />
        </Field>
      </div>
      <Field label="Decision Authority" help="The Engine supplies deterministic market intelligence. Gemini owns market interpretation, its 4H reaction zones and the final trade decision. Engine structural quality is not blended into or substituted for Gemini's score.">
        <div className="rounded-xl border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-3 text-[12px] leading-relaxed text-[var(--smc-muted)]">
          <b className="text-[var(--smc-text)]">Gemini = autonomous trader.</b> Engine = regime, multi-timeframe structure, OB, BB, FVG and support/resistance intelligence. Gemini can trade from its own validated 4H reaction zones or Engine-provided structural locations. System-enforced risk controls retain veto authority.
        </div>
      </Field>

      <Field label="Strict Filter — Quality Over Volume" help="Tightening criteria lowers signal count and raises selectivity.">
        <div className="space-y-3 text-[13px]">
          {[
            ['Require Displacement', 'requireDisplacement'],
            ['Require Liquidity Sweep', 'requireSweep'],
            ['Require 4H Alignment', 'requireHTFAlignment'],
            ['Require Fresh Zone', 'requireFreshZone'],
          ].map(([text, key]) => (
            <label key={key} className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="accent-[var(--smc-accent)] w-4 h-4"
                checked={!!s[key]}
                disabled={s.rulesFrozen}
                onChange={(e) => update({ [key]: e.target.checked })}
              />
              <span>{text}</span>
            </label>
          ))}

          <label className="flex items-center gap-2.5">
            <span>Max Trades / Day</span>
            <input
              type="number"
              min="1"
              max="10"
              value={s.maxTradesPerDay}
              disabled={s.rulesFrozen}
              onChange={(e) => update({ maxTradesPerDay: e.target.value === '' ? '' : Number(e.target.value) })}
              className="w-[72px] bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[var(--smc-accent)]"
            />
          </label>

          <label className="flex items-center gap-2.5">
            <span>Max Trades / Zone</span>
            <input
              type="number"
              min="1"
              max="5"
              value={s.maxTradesPerZone}
              disabled={s.rulesFrozen}
              onChange={(e) => update({ maxTradesPerZone: e.target.value === '' ? '' : Number(e.target.value) })}
              className="w-[72px] bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[var(--smc-accent)]"
            />
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              className="accent-[var(--smc-accent)] w-4 h-4"
              checked={!!s.blockAsiaUnlessAPlus}
              disabled={s.rulesFrozen}
              onChange={(e) => update({ blockAsiaUnlessAPlus: e.target.checked })}
            />
            <span>Block Asia session unless A+ (Score 18+)</span>
          </label>

          <label className="flex items-center gap-2.5">
            <span>Block News</span>
            <input
              type="number"
              min="0"
              max="120"
              value={s.blockNewsMinutes}
              disabled={s.rulesFrozen}
              onChange={(e) => update({ blockNewsMinutes: e.target.value === '' ? '' : Number(e.target.value) })}
              className="w-[72px] bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[var(--smc-accent)]"
            />
            <span>min before / after high-impact news</span>
          </label>
        </div>
      </Field>

      <Field label="100-Trade Frozen Test" help="Lock rules across a sample window so parameter drift does not invalidate results.">
        <div className="space-y-3 text-[13px]">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-medium">Mode:</span>
            <select
              value={s.mode}
              onChange={(e) => update({ mode: e.target.value })}
              disabled={s.rulesFrozen}
              className="bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3.5 py-2 text-[13px] outline-none focus:border-[var(--smc-accent)]"
            >
              <option value="GOD">GOD — A+ Only</option>
              <option value="PAPER">PAPER — Demo / Frozen Test</option>
              <option value="LIVE">LIVE — Real</option>
            </select>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <input
              type="checkbox"
              className="accent-[var(--smc-accent)] w-4 h-4"
              checked={!!s.rulesFrozen}
              onChange={(e) => {
                if (e.target.checked) {
                  freezeRules();
                } else {
                  setPendingConfirm({
                    action: 'unfreeze',
                    message: 'Unfreezing voids the active 100-trade test benchmark. Proceed?',
                  });
                }
              }}
            />
            <span>
              {s.rulesFrozen
                ? `Rules FROZEN${s.frozenAt ? ` at ${new Date(s.frozenAt).toLocaleString()}` : ''}`
                : 'Freeze Rules for 100-Trade Test'}
            </span>
            {s.rulesFrozen && (
              <button
                type="button"
                onClick={() =>
                  setPendingConfirm({
                    action: 'unfreeze',
                    message: 'Unfreezing voids the active 100-trade test benchmark. Proceed?',
                  })
                }
                className="px-3.5 py-1.5 bg-rose-500/10 text-rose-700 border border-rose-500/40 text-[11px] font-bold uppercase tracking-wider"
              >
                Unfreeze — voids test
              </button>
            )}
          </div>

          {s.unfrozenAt && (
            <p className="text-[11.5px] text-rose-700 font-medium">
              Last unfrozen at {new Date(s.unfrozenAt).toLocaleString()} — tests spanning this change are void.
            </p>
          )}

          {s.rulesFrozen && (
            <p className="text-[11.5px] text-[var(--smc-muted)]">
              Frozen snapshot: Gemini PA evidence {s.minHybridScore ?? 60} · Min RR {s.minRR} · Max 2/day · Sweep, Displacement, HTF
              Alignment, and Fresh Zone enforced.
            </p>
          )}
        </div>
      </Field>

      <Field label="Contextual Setups & Alerts" help="Master switch for contextual monitoring and delivery. OFF stops contextual polling, Telegram alerts, on-site notifications and outcome processing. Contextual alerts are never written to Trading History.">
        <div className="flex items-center justify-between gap-3 py-2">
          <div>
            <p className="font-semibold text-[13px]">Contextual Setups & Alerts</p>
            <p className="text-[11.5px] text-[var(--smc-muted)]">{savingContextual ? 'SAVING…' : s.contextualAlertsEnabled ? 'ON — qualifying contextual ideas can be monitored and alerted.' : 'OFF — contextual scanning, alerts and outcome processing are fully stopped.'}</p>
          </div>
          <Toggle checked={s.contextualAlertsEnabled !== false} disabled={savingContextual} label="Contextual Setups and Alerts" onChange={persistContextualToggle} />
        </div>
      </Field>

      <Field label="Gemini AI" help="Gemini analyses completed price action only at SMC Engine-defined zones and support/resistance. It cannot create or modify market locations.">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium">
            Gemini Price-Action Confirmation{' '}
            <span className="ml-1 px-2 py-0.5 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] text-[10px] font-bold">
              PRICE ACTION
            </span>
          </span>
          <Toggle checked={!!s.geminiEnabled} label="Gemini Price-Action Confirmation" onChange={(v) => update({ geminiEnabled: v })} />
        </div>
      </Field>

      <Field label="Alerts" help="Toggle master alerts and choose which setup state transitions trigger notifications.">
        <div className="space-y-1 text-[13px]">
          <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--smc-border)]">
            <div>
              <p className="font-semibold">Alerts Enabled</p>
              <p className="text-[11.5px] text-[var(--smc-muted)]">Master switch — off disables outgoing alerts</p>
            </div>
            <Toggle checked={!!s.alertsEnabled} label="Alerts Enabled" onChange={(v) => update({ alertsEnabled: v })} />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--smc-border)]">
            <div>
              <p className="font-semibold">Telegram Delivery</p>
              <p className="text-[11.5px] text-[var(--smc-muted)]">Active channel when master alerts are enabled</p>
            </div>
            <span className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider border border-emerald-500/40 bg-emerald-500/10 text-emerald-700">
              ACTIVE
            </span>
          </div>

          <div className="pt-1">
            {alertRow('CONFIRMED', 'Setup confirmed with entry, stop loss, and targets', 'alertOnConfirmed')}
            {alertRow('PENDING', 'Price touched level; awaiting candle close confirmation', 'alertOnPending')}
            {alertRow('TESTING', 'Setup approaching criteria; watch only', 'alertOnTesting')}
            {alertRow('INVALIDATED', 'Setup invalidated by structure, zone, or risk rules', 'alertOnInvalidated')}
          </div>
        </div>
      </Field>

      <Field label="Telegram" help="Configure bot token, target chat ID, and optional channel ID.">
        <div className="space-y-2.5">
          <input
            placeholder="Telegram Bot Token"
            value={s.telegramBotToken || ''}
            onChange={(e) => update({ telegramBotToken: e.target.value })}
            className={inputCls}
          />
          <input
            placeholder="Telegram Chat ID"
            value={s.telegramChatId || ''}
            onChange={(e) => update({ telegramChatId: e.target.value })}
            className={inputCls}
          />
          <input
            placeholder="Telegram Channel ID (optional) — e.g. -1004353400039"
            value={s.telegramChannelId || ''}
            onChange={(e) => update({ telegramChannelId: e.target.value.trim() })}
            className={inputCls}
          />
          <div className="flex gap-2 flex-wrap pt-1">
            <button
              type="button"
              onClick={testTelegram}
              disabled={testing || sendingSample}
              className="bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] hover:border-[var(--smc-accent)] px-5 py-2.5 text-[12px] font-bold uppercase tracking-wider transition"
            >
              {testing ? 'Sending...' : 'Send Test Telegram'}
            </button>
            <button
              type="button"
              onClick={sendSampleSetup}
              disabled={testing || sendingSample}
              className="bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] px-5 py-2.5 text-[12px] font-bold uppercase tracking-wider transition"
            >
              {sendingSample ? 'Sending...' : 'Send Sample Setup'}
            </button>
          </div>
        </div>
      </Field>

      <Field
        label="Testing Data"
        help="Clear evaluation, alert, and scanner caches while keeping journal trades and configuration intact."
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">Reset Analytics</p>
            <p className="text-[11.5px] text-[var(--smc-muted)] mt-1">
              Clears alert history, Engine/Gemini evaluation snapshots, and local backtest summaries.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setPendingConfirm({
                action: 'reset',
                message: 'Reset analytics, evaluation snapshots, alerts, and scanner cache?',
              })
            }
            disabled={resettingAnalytics}
            className="shrink-0 px-5 py-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-700 text-[12px] font-bold uppercase tracking-wider hover:bg-rose-500/20 disabled:opacity-50"
          >
            {resettingAnalytics ? 'Resetting…' : 'Reset Analytics'}
          </button>
        </div>
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={testing || sendingSample}
          className="bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] px-7 py-3 text-[12px] font-bold uppercase tracking-wider transition"
        >
          {saved ? 'Saved' : 'Save Settings'}
        </button>
        <span className="text-[11px] text-[var(--smc-muted)]">
          Persists to local storage ({LS_KEY}) and backend settings store.
        </span>
      </div>
    </div>
  );
}
