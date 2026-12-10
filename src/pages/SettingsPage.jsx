import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings, API_URL, clearScannerCache } from '../lib/api';

const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];
const inputCls = "bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-4 py-2.5 text-[13px] outline-none focus:bg-white focus:border-[#C9A227] focus:ring-2 focus:ring-[#C9A227]/15 disabled:opacity-50 w-full transition text-[#1A1815] placeholder:text-zinc-400";
const LS_KEY = 'smc-settings-v1';
const API = API_URL;
// v4.7 FIX: Frozen standard is now 12, not 15. 15 was Engine score, Engine never reaches 15.
// Gemini still confirms at 15+ inside (17+ counter-trend) — freeze is the Engine gate.
const FROZEN_MIN_SCORE = 12;
const FROZEN_MIN_RR = 2.0;
const DEFAULTS = {
  symbols: [...ALLOWED_SYMBOLS].slice(0, 6),
  minRR: 2.0, minScore: FROZEN_MIN_SCORE,
  requireDisplacement: true, requireSweep: true, requireHTFAlignment: true, requireFreshZone: true, requireHTFZone: true,
  blockAsiaUnlessAPlus: true, blockNewsMinutes: 30,
  maxTradesPerDay: 2, maxTradesPerZone: 1,
  mode: 'GOD', rulesFrozen: true, frozenAt: null, unfrozenAt: null,
  geminiEnabled: true,
  alertsEnabled: true, alertOnTesting: false, alertOnConfirmed: true, alertOnInvalidated: true, alertOnPending: true, alertTelegram: true,
  telegramBotToken: '', telegramChatId: '', telegramChannelId: '',
  frozenRules: { minRR: FROZEN_MIN_RR, minScore: FROZEN_MIN_SCORE, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

const THEME_KEY = 'smc-v7-theme';
const THEMES = [
  { id: 'aurora', name: 'Aurora Gradient', desc: 'Original sapphire, cyan, jade and violet gradients', swatches: ['#EAF4FF','#2F6BFF','#16B8A6','#8067F2'] },
  { id: 'ivory', name: 'Obsidian Gold', desc: 'Warm ivory, champagne and deep teal', swatches: ['#FBF7EF','#B8872E','#D95F45'] },
  { id: 'arctic', name: 'Arctic Blue', desc: 'Sapphire, cyan and amber accents', swatches: ['#EFF6FF','#2457E6','#00A6C8','#F59E0B'] },
  { id: 'sage', name: 'Midnight Emerald', desc: 'Emerald, mint and bronze accents', swatches: ['#0D1916','#187A61','#91A83B','#D58B36'] },
  { id: 'rose', name: 'Rose Quartz', desc: 'Plum, violet and warm copper accents', swatches: ['#FFF3F5','#7356C8','#D88A45'] },
  { id: 'classic-white', name: 'Classic White', desc: 'Traditional white canvas and black typography', swatches: ['#FFFFFF','#F3F4F6','#111827'] },
  { id: 'classic-black', name: 'Classic Black', desc: 'Traditional black canvas and white typography', swatches: ['#050505','#171717','#FFFFFF'] },
  { id: 'carbon-slate', name: 'Carbon Slate', desc: 'Graphite surfaces with electric blue accents', swatches: ['#111820','#273747','#4D9FFF','#DCE8F5'] },
  { id: 'crimson-circuit', name: 'Crimson Circuit', desc: 'Deep charcoal with crimson and silver highlights', swatches: ['#151014','#3A1B28','#E34D68','#D9DDE5'] },
  { id: 'copper-dusk', name: 'Copper Dusk', desc: 'Dark umber, copper and muted sand', swatches: ['#1C1714','#38271F','#C4774B','#E7C7A6'] },
  { id: 'solar-flare', name: 'Solar Flare', desc: 'Warm light surfaces with amber and orange accents', swatches: ['#FFF8E9','#F2E4C7','#E59A24','#D65B32'] },
  { id: 'ocean-depth', name: 'Ocean Depth', desc: 'Deep navy with turquoise and sea-glass accents', swatches: ['#071A24','#103746','#12A6A0','#8AD9D0'] },
  { id: 'violet-nebula', name: 'Violet Nebula', desc: 'Midnight plum with violet and magenta highlights', swatches: ['#171126','#30204D','#9670F5','#E17ACB'] },
  { id: 'sandstone-pro', name: 'Sandstone Pro', desc: 'Soft stone neutrals with forest-green accents', swatches: ['#F1EDE4','#FBF9F3','#52745D','#273A30'] },
];
function ThemePalettePicker() {
  const [theme, setTheme] = useState(() => { try { const saved = localStorage.getItem(THEME_KEY) || 'aurora'; return THEMES.some(t => t.id === saved) ? saved : 'aurora'; } catch { return 'aurora'; } });
  const selectedTheme = THEMES.find(t => t.id === theme) || THEMES[0];
  useEffect(() => { document.documentElement.dataset.smcTheme = theme; try { localStorage.setItem(THEME_KEY, theme); } catch {} }, [theme]);
  return <section className="theme-picker rounded-2xl border p-4 sm:p-5 space-y-3">
    <div><h3 className="font-bold text-[15px]">Workspace appearance</h3><p className="text-[12px] opacity-70 mt-1">Choose from 14 palettes. Your selection is saved on this device.</p></div>
    <label className="block space-y-2" htmlFor="smc-theme-select"><span className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Theme</span>
      <select id="smc-theme-select" className="theme-select w-full rounded-xl border px-4 py-3 text-sm font-semibold" value={theme} onChange={e => setTheme(e.target.value)}>
        <optgroup label="Original themes">{THEMES.slice(0, 7).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
        <optgroup label="New themes">{THEMES.slice(7).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
      </select>
    </label>
    <div className="flex items-center gap-3 rounded-xl border p-3" style={{borderColor:'var(--smc-border)',background:'var(--smc-surface-raised)'}}>
      <span className="flex h-10 w-20 shrink-0 overflow-hidden rounded-lg border" style={{borderColor:'var(--smc-border)'}}>{selectedTheme.swatches.map(c=><i key={c} className="flex-1" style={{background:c}} />)}</span>
      <span className="min-w-0"><b className="block text-[12px]">{selectedTheme.name}</b><small className="mt-0.5 block text-[10px] opacity-70">{selectedTheme.desc}</small></span>
      <span className="ml-auto text-xs font-bold" aria-live="polite">Active</span>
    </div>
  </section>;
}

function Field({ label, children, help, accent }) {
  return <div className="bg-white border border-[#EDE6D6] rounded-[22px] p-5 shadow-[0_2px_16px_rgba(201,162,39,0.05)] overflow-hidden relative">
    <div className={`absolute top-0 left-0 right-0 h-[3px] ${accent || 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C]'}`} />
    <p className="font-bold text-[14.5px] text-[#1A1815] tracking-tight">{label}</p>{help && <p className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed">{help}</p>}<div className="mt-3.5">{children}</div>
  </div>;
}
function Toggle({ checked, onChange, disabled }) {
  return <button type="button" disabled={disabled} aria-pressed={!!checked} onClick={() => onChange(!checked)} className={`w-[46px] h-[25px] rounded-full p-[2px] transition shrink-0 ${checked ? 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C] shadow' : 'bg-zinc-200'} disabled:opacity-50`}><div className={`w-[21px] h-[21px] bg-white rounded-full transition shadow ${checked ? 'translate-x-[21px]' : 'translate-x-0'}`} /></button>;
}

function loadLocal() { try { const raw = localStorage.getItem(LS_KEY); if (!raw) return null; return JSON.parse(raw); } catch { return null; } }

export default function SettingsPage() {
  const [s, setS] = useState(() => ({ ...DEFAULTS, ...(loadLocal() || {}), alertTelegram: true }));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [sendingSample, setSendingSample] = useState(false);
  const [resettingAnalytics, setResettingAnalytics] = useState(false);
  useEffect(() => {
    let active = true;
    fetchSettings().then(data => {
      if (!active) return;
      if (!data || data.minScore == null) return;
      const local = loadLocal() || {};
      const merged = {
        ...DEFAULTS, ...local, ...data, alertTelegram: true,
        telegramBotToken: local.telegramBotToken || data.telegramBotToken || '',
        telegramChatId: local.telegramChatId || data.telegramChatId || '',
        telegramChannelId: local.telegramChannelId || data.telegramChannelId || data.channelId || '',
        symbols: data.symbols?.length ? data.symbols : (local.symbols || DEFAULTS.symbols),
        alertsEnabled: data.alertsEnabled ?? local.alertsEnabled ?? DEFAULTS.alertsEnabled,
        alertOnTesting: data.alertOnTesting ?? local.alertOnTesting ?? DEFAULTS.alertOnTesting,
        alertOnConfirmed: data.alertOnConfirmed ?? local.alertOnConfirmed ?? DEFAULTS.alertOnConfirmed,
        alertOnInvalidated: data.alertOnInvalidated ?? local.alertOnInvalidated ?? DEFAULTS.alertOnInvalidated,
        alertOnPending: data.alertOnPending ?? local.alertOnPending ?? DEFAULTS.alertOnPending,
        blockAsiaUnlessAPlus: data.blockAsiaUnlessAPlus ?? local.blockAsiaUnlessAPlus ?? DEFAULTS.blockAsiaUnlessAPlus,
        blockNewsMinutes: data.blockNewsMinutes ?? local.blockNewsMinutes ?? DEFAULTS.blockNewsMinutes,
        maxTradesPerZone: data.maxTradesPerZone ?? local.maxTradesPerZone ?? DEFAULTS.maxTradesPerZone,
      };
      // v4.7 FIX: Don't hard-code 15. If frozen, use frozenRules (which is now 12) or the saved values.
      // Previously this line forced minScore back to 15 on every reload, even after you saved 12.
      if (merged.rulesFrozen) {
        const fr = merged.frozenRules || {};
        merged.minScore = fr.minScore ?? FROZEN_MIN_SCORE;
        merged.minRR = fr.minRR ?? FROZEN_MIN_RR;
        merged.maxTradesPerDay = 2;
        merged.requireSweep = true; merged.requireDisplacement = true; merged.requireHTFAlignment = true; merged.requireFreshZone = true;
      }
      setS(merged);
      try { localStorage.setItem(LS_KEY, JSON.stringify(merged)); } catch {}
    }).catch(() => { if (active) setError('Could not load server settings. Showing the last locally saved settings.'); });
    return () => { active = false; };
  }, []);
  const update = (patch) => {
    if (patch.alertTelegram === false) patch = { ...patch, alertTelegram: true };
    setS(prev => { const next = { ...prev, ...patch, alertTelegram: true }; try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch {} return next; });
  };
  const toggleSymbol = (sym) => { const has = s.symbols.includes(sym); update({ symbols: has ? s.symbols.filter(x => x !== sym) : [...s.symbols, sym] }); };
  const unfreezeRules = () => {
    if (!confirm('Unfreezing voids the 100-trade test. Your frozen results will no longer be valid. Continue?')) return;
    update({ rulesFrozen: false, unfrozenAt: new Date().toISOString() });
  };
  const freezeRules = () => {
    // When you re-freeze, snapshot CURRENT values as frozenRules so reload doesn't revert to 15.
    const frozenRules = { minRR: s.minRR, minScore: s.minScore, requireSweep: s.requireSweep, requireDisplacement: s.requireDisplacement, requireHTFAlignment: s.requireHTFAlignment, requireFreshZone: s.requireFreshZone };
    update({ rulesFrozen: true, frozenAt: new Date().toISOString(), frozenRules });
  };
  const save = async () => {
    setError('');
    if (!Number.isFinite(Number(s.minScore)) || Number(s.minScore) < 0 || Number(s.minScore) > 20) return setError('Min Score must be 0-20');
    if (!Number.isFinite(Number(s.minRR)) || Number(s.minRR) < 1 || Number(s.minRR) > 5) return setError('Min R:R must be 1-5');
    if (!Number.isInteger(Number(s.maxTradesPerDay)) || Number(s.maxTradesPerDay) < 1 || Number(s.maxTradesPerDay) > 10) return setError('Max Trades/Day must be 1-10');
    if (!Number.isInteger(Number(s.maxTradesPerZone)) || Number(s.maxTradesPerZone) < 1 || Number(s.maxTradesPerZone) > 5) return setError('Max Trades/Zone must be 1-5');
    if (!Number.isFinite(Number(s.blockNewsMinutes)) || Number(s.blockNewsMinutes) < 0 || Number(s.blockNewsMinutes) > 120) return setError('Block News must be 0-120 minutes');
    if (!Array.isArray(s.symbols) || !s.symbols.length) return setError('Pick at least 1 symbol');
    if (s.symbols.some(sym => !ALLOWED_SYMBOLS.includes(sym))) return setError('One or more selected symbols are not supported.');
    if (s.alertsEnabled && (!s.telegramBotToken || !s.telegramChatId)) return setError('Alerts are ON — paste Bot Token + Chat ID first, or turn Alerts Enabled off.');
    try {
      // If frozen, save frozenRules snapshot too so backend + reload keep 12, not 15.
      const payload = { ...s, alertTelegram: true, telegramChannelId: (s.telegramChannelId || '').trim(), frozenRules: s.rulesFrozen ? { minRR: s.minRR, minScore: s.minScore, requireSweep: s.requireSweep, requireDisplacement: s.requireDisplacement, requireHTFAlignment: s.requireHTFAlignment, requireFreshZone: s.requireFreshZone } : s.frozenRules };
      const r = await saveSettings(payload);
      if (!r || r.error) throw new Error(r?.error || 'The server did not confirm that settings were saved.');
      const merged = { ...payload, ...r, alertTelegram: true, telegramChannelId: payload.telegramChannelId };
      setS(merged); localStorage.setItem(LS_KEY, JSON.stringify(merged));
      setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e) { setError(e.message); }
  };
  const testTelegram = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) return setError('Paste Bot Token + Chat ID first, then Save, then Test');
    setTesting(true);
    try {
      const response = await fetch(`${API}/api/settings/test-telegram`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ telegramBotToken: s.telegramBotToken, telegramChatId: s.telegramChatId, telegramChannelId: s.telegramChannelId || '' }) });
      const r = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(r.error || `Telegram test failed (${response.status})`);
      if (r.error) throw new Error(r.error);
      setError(''); alert(`✅ Check Telegram — test sent to ${s.telegramChannelId ? 'your chat + channel' : 'your chat'}!`);
    } catch (e) { setError(e.message || 'Telegram test failed.'); }
    finally { setTesting(false); }
  };
  const sendSampleSetup = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) return setError('Paste Bot Token + Chat ID first, then Save, then Send Sample');
    setSendingSample(true);
    try {
      const response = await fetch(`${API}/api/settings/sample-setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ telegramBotToken: s.telegramBotToken, telegramChatId: s.telegramChatId, telegramChannelId: s.telegramChannelId || '' }) });
      const r = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(r.error || `Sample send failed (${response.status})`);
      if (r.error) throw new Error(r.error);
      setError(''); alert(`✅ Sample sent! Entry ${r.sample.entry} • SL ${r.sample.sl} • TP1 ${r.sample.tp1} • RR ${r.sample.rr}R — check Telegram${s.telegramChannelId ? ' (chat + channel)' : ''}`);
    } catch (e) { setError(e.message || 'Sample Telegram send failed.'); }
    finally { setSendingSample(false); }
  };
  const resetAnalytics = async () => {
    const confirmed = window.confirm('Reset analytics and testing data? This clears Engine/Gemini setup-history rows (which feed dual-system history/performance), evaluation records, alerts and scanner caches. Manual/unknown-origin journal entries, settings, API keys, risk rules and S/R/zone data will be preserved.');
    if (!confirmed) return;
    setResettingAnalytics(true);
    setError('');
    try {
      const response = await fetch(`${API}/api/settings/reset-analytics`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.error) throw new Error(result.error || `Reset failed (${response.status})`);
      // Clear browser-side analytics/backtest caches only; do not touch settings or trade cache.
      for (const key of ['backtestHistory', 'lastBacktest', 'smc:backtest-history', 'smc:last-backtest', 'analyticsCache', 'scannerCache']) { try { localStorage.removeItem(key); } catch {} }
      clearScannerCache();
      window.dispatchEvent(new CustomEvent('smc:analytics-reset', { detail: result.cleared || {} }));
      window.dispatchEvent(new CustomEvent('smc:history-refresh', { detail: { reason: 'analytics-reset' } }));
      alert(`Analytics reset complete. Cleared: ${result.cleared?.alerts || 0} alerts, ${result.cleared?.evaluations || 0} evaluations and ${result.cleared?.systemTrades || 0} Engine/Gemini setup-history rows. Manual journal entries and settings were preserved.`);
      window.location.reload();
    } catch (e) { setError(e.message || 'Analytics reset failed.'); }
    finally { setResettingAnalytics(false); }
  };

  const alertRow = (label, desc, key) => (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div><p className="font-semibold text-[13.5px]">{label}</p><p className="text-[11.5px] text-zinc-500">{desc}</p></div>
      <Toggle checked={!!s[key]} disabled={!s.alertsEnabled} onChange={v => update({ [key]: v })} />
    </div>
  );

  return (
    <div className="smc-page smc-settings-page smc-page-settings smc-view-settings space-y-5 w-full max-w-[1120px] min-w-0">
      <div>
        <h2 className="font-bold tracking-tight text-[24px] text-[#1A1815]">Settings</h2>
        <p className="text-[12.5px] text-zinc-500 mt-1">Control your risk, alerts and Telegram. Gold = saved & active.</p>
      </div>
      <ThemePalettePicker />
      {error && <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-[13px] text-rose-700 font-medium">{error}</div>}
      <Field label="Symbols — Free Plan (Max 6)" help="Free Twelve Data = 8 credits/min. Keep to 6 symbols or you get 429." accent="bg-gradient-to-r from-sky-400 to-violet-400">
        <div className="flex flex-wrap gap-2">{ALLOWED_SYMBOLS.map(sym => (<button key={sym} disabled={s.rulesFrozen} onClick={() => toggleSymbol(sym)} className={`px-4 py-2.5 rounded-full text-[12px] font-bold border transition ${s.symbols?.includes(sym) ? 'bg-[#1A1815] text-white border-[#1A1815] shadow' : 'bg-white text-zinc-500 border-[#EDE6D6] hover:border-[#C9A227]/50 hover:text-black'} disabled:opacity-50`}>{sym}</button>))}</div>
        <p className="text-[11px] text-zinc-400 mt-2.5">Selected: {s.symbols?.join(', ') || 'None'}</p>
      </Field>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Minimum Risk : Reward" help="Signals with lower R:R are rejected, even if score is high." accent="bg-gradient-to-r from-sky-400 to-sky-300"><input type="number" step="0.5" min="1" max="5" value={s.minRR} onChange={e => update({ minRR: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} /></Field>
        <Field label="Minimum Score (0-20) — ENGINE GATE = 12" help="Engine must score >= this to send to Gemini. Gemini then confirms at 15+ on its own score (17+ counter-trend). 12 = Engine gate, NOT Gemini gate." accent="bg-gradient-to-r from-violet-400 to-violet-300"><input type="number" min="0" max="20" value={s.minScore} onChange={e => update({ minScore: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} /></Field>
      </div>
      <Field label="Strict Filter — Optimise for Better, Not More" help="Tightening reduces trades but increases quality." accent="bg-gradient-to-r from-[#C9A227] to-violet-400">
        <div className="space-y-3 text-[13px] text-[#1A1815]">
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireDisplacement} disabled={s.rulesFrozen} onChange={e => update({ requireDisplacement: e.target.checked })} /> Require Displacement (no weak BOS)</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireSweep} disabled={s.rulesFrozen} onChange={e => update({ requireSweep: e.target.checked })} /> Require Liquidity Sweep</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireHTFAlignment} disabled={s.rulesFrozen} onChange={e => update({ requireHTFAlignment: e.target.checked })} /> Require 4H Alignment</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireFreshZone} disabled={s.rulesFrozen} onChange={e => update({ requireFreshZone: e.target.checked })} /> Require Fresh Zone (no mitigated OB)</label>
          <label className="flex items-center gap-2.5">Max Trades / Day <input type="number" min="1" max="10" value={s.maxTradesPerDay} disabled={s.rulesFrozen} onChange={e => update({ maxTradesPerDay: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /></label>
          <label className="flex items-center gap-2.5">Max Trades / Zone <input type="number" min="1" max="5" value={s.maxTradesPerZone} disabled={s.rulesFrozen} onChange={e => update({ maxTradesPerZone: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /></label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.blockAsiaUnlessAPlus} disabled={s.rulesFrozen} onChange={e => update({ blockAsiaUnlessAPlus: e.target.checked })} /> Block Asia session unless A+ (Score 18+)</label>
          <label className="flex items-center gap-2.5">Block News <input type="number" min="0" max="120" value={s.blockNewsMinutes} disabled={s.rulesFrozen} onChange={e => update({ blockNewsMinutes: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /> min before / after news</label>
        </div>
      </Field>
      <Field label="100-Trade Frozen Test — GOD MODE" help="Freeze rules for 100 trades. Do NOT change algorithm mid-test." accent="bg-gradient-to-r from-violet-400 to-sky-400">
        <div className="space-y-3 text-[13px]">
          <div className="flex items-center gap-3 flex-wrap"><span className="font-medium">Mode:</span><select value={s.mode} onChange={e => update({ mode: e.target.value })} disabled={s.rulesFrozen} className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3.5 py-2 text-[13px] outline-none focus:border-[#C9A227]"><option value="GOD">GOD — A+ Only</option><option value="PAPER">PAPER — Demo / Frozen Test</option><option value="LIVE">LIVE — Real</option></select></div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.rulesFrozen} onChange={e => { if (e.target.checked) freezeRules(); else unfreezeRules(); }} />
            <span>{s.rulesFrozen ? `Rules FROZEN at ${s.frozenAt ? new Date(s.frozenAt).toLocaleString() : ''}` : 'Freeze Rules for 100-Trade Test'}</span>
            {s.rulesFrozen && <button onClick={unfreezeRules} className="px-3.5 py-1.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-full text-[11px] font-bold">Unfreeze — voids test</button>}
          </div>
          {s.unfrozenAt && <p className="text-[11.5px] text-rose-600 font-medium">⚠️ Last unfrozen at {new Date(s.unfrozenAt).toLocaleString()} — any test that crossed that time is void.</p>}
          {s.rulesFrozen && <p className="text-[11.5px] text-zinc-500">Frozen = Min Score {s.minScore} • Min RR {s.minRR} • Max 2/day • Sweep + Displacement + HTF + Fresh Zone required. To change anything, unfreeze first (voids test).</p>}
        </div>
      </Field>
      <Field label="Gemini AI" help="Gemini independently analyzes the same raw market candles. Disabling Gemini does not stop the SMC Engine." accent="bg-gradient-to-r from-violet-400 to-violet-300">
        <div className="flex items-center justify-between"><span className="text-[13px] font-medium">Gemini Independent Trader <span className="ml-1 px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold">INDEPENDENT</span></span><Toggle checked={s.geminiEnabled} onChange={v => update({ geminiEnabled: v })} /></div>
      </Field>
      <Field label="Alerts — You Control Them" help="Master switch first. Telegram is ALWAYS ON. Then pick which statuses ping you." accent="bg-gradient-to-r from-[#C9A227] to-sky-400">
        <div className="space-y-1 text-[13px]">
          <div className="flex items-center justify-between gap-3 py-2.5"><div><p className="font-semibold">Alerts Enabled</p><p className="text-[11.5px] text-zinc-500">Master switch — off = no alerts at all</p></div><Toggle checked={!!s.alertsEnabled} onChange={v => update({ alertsEnabled: v })} /></div>
          <div className="flex items-center justify-between gap-3 py-2.5"><div><p className="font-semibold">Telegram Alerts</p><p className="text-[11.5px] text-zinc-500">Always on — if Alerts Enabled is ON, Telegram sends</p></div><span className="px-3 py-1.5 text-[11px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">● ALWAYS ON</span></div>
          <div className="border-t border-[#F3EEE2] mt-2 pt-2">
            {alertRow('CONFIRMED', 'Real A+ signal — entry / SL / TP ready — ENTER', 'alertOnConfirmed')}
            {alertRow('PENDING', 'Wick touched SL/TP — waiting for candle close — WATCH, do not close yet', 'alertOnPending')}
            {alertRow('TESTING', 'Almost there — waiting for alignment / zone / sweep — DO NOT ENTER YET, just watch (bell only, not Telegram)', 'alertOnTesting')}
            {alertRow('INVALIDATED', 'Signal killed — HTF SR blocked it / RR too low / zone used — DO NOT ENTER', 'alertOnInvalidated')}
          </div>
          {!s.alertsEnabled && <p className="text-[11.5px] text-rose-600 font-medium">Alerts are OFF — you will not get TESTING / CONFIRMED / PENDING / INVALIDATED.</p>}
          {s.alertsEnabled && !s.alertOnConfirmed && !s.alertOnTesting && !s.alertOnInvalidated && !s.alertOnPending && <p className="text-[11.5px] text-rose-600 font-medium">All 4 statuses are OFF — turn at least one on or you get nothing.</p>}
          {s.alertsEnabled && (s.alertOnTesting || s.alertOnConfirmed || s.alertOnInvalidated || s.alertOnPending) && <p className="text-[11.5px] text-emerald-600 font-medium">Active: {[s.alertOnTesting && 'TESTING', s.alertOnConfirmed && 'CONFIRMED', s.alertOnPending && 'PENDING', s.alertOnInvalidated && 'INVALIDATED'].filter(Boolean).join(' • ')}</p>}
        </div>
      </Field>
      <Field label="Telegram" help="1. @BotFather → /newbot → copy token. 2. @userinfobot → copy Chat ID. 3. Open your bot and press START. 4. Paste below → Save → Test." accent="bg-gradient-to-r from-sky-400 to-[#C9A227]">
        <div className="space-y-2.5">
          <input placeholder="Telegram Bot Token" value={s.telegramBotToken || ''} onChange={e => update({ telegramBotToken: e.target.value })} className={inputCls} />
          <input placeholder="Telegram Chat ID" value={s.telegramChatId || ''} onChange={e => update({ telegramChatId: e.target.value })} className={inputCls} />
          <input placeholder="Telegram Channel ID (optional) — e.g. -1004353400039" value={s.telegramChannelId || ''} onChange={e => update({ telegramChannelId: e.target.value.trim() })} className={inputCls} />
          <p className="text-[11px] text-zinc-400 leading-relaxed">Channel: add your bot as Admin in the channel with Post Messages, or the channel won't receive it. Leave blank if you only want your personal chat.</p>
          {s.telegramChannelId && <p className="text-[11px] text-emerald-600 font-medium">✓ Will send to BOTH: Chat {s.telegramChatId} + Channel {s.telegramChannelId}</p>}
          <div className="flex gap-2 flex-wrap pt-1">
            <button onClick={testTelegram} disabled={testing || sendingSample} className="bg-white border border-[#1A1815] px-5 py-2.5 rounded-full text-[12px] font-bold hover:bg-[#FBF9F6] transition">{testing ? 'Sending...' : 'Send Test Telegram'}</button>
            <button onClick={sendSampleSetup} disabled={testing || sendingSample} className="bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white px-5 py-2.5 rounded-full text-[12px] font-bold shadow-[0_4px_16px_rgba(201,162,39,0.35)] hover:brightness-[1.03] transition">{sendingSample ? 'Sending...' : '✨ Send Sample Setup'}</button>
          </div>
        </div>
      </Field>
      <Field label="Testing Data" help="Start a fresh analytics run without deleting your trade journal or changing your strategy configuration." accent="bg-gradient-to-r from-rose-400 to-[#C9A227]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0"><p className="text-[13px] font-semibold text-[#1A1815]">Reset Analytics</p><p className="text-[11.5px] text-zinc-500 mt-1">Clears alert history, Engine/Gemini evaluation records, scanner cache and local backtest summaries. Preserves trade journal, API keys, settings, risk rules and S/R/zone data.</p></div>
          <button type="button" onClick={resetAnalytics} disabled={resettingAnalytics} className="shrink-0 px-5 py-2.5 rounded-full border border-rose-300 bg-rose-50 text-rose-700 text-[12px] font-bold hover:bg-rose-100 disabled:opacity-50">{resettingAnalytics ? 'Resetting…' : 'Reset Analytics'}</button>
        </div>
      </Field>
      <button onClick={save} disabled={testing || sendingSample} className="bg-[#1A1815] hover:bg-black text-white px-7 py-3 rounded-full text-[13px] font-bold shadow-lg transition">{saved ? '✓ Saved!' : 'Save Settings'}</button>
      <p className="text-[11px] text-zinc-400">Saved to LocalStorage (smc-settings-v1) + Supabase backend. Engine + Alerts read backend live.</p>
    </div>
  );
}
