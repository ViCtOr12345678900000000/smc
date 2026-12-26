import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings, fetchTestSetup } from '../lib/api';
import { syncTone } from '../theme.js';

const ALLOWED_SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];
const inputCls = "bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-4 py-2.5 text-[13px] outline-none focus:bg-white focus:border-[#C9A227] focus:ring-2 focus:ring-[#C9A227]/15 disabled:opacity-50 w-full transition text-[#1A1815] placeholder:text-zinc-400";
const LS_KEY = 'smc-settings-v1';
const API = import.meta.env.VITE_API_URL || 'http://localhost:3001';
// SMC-MAIN project constraint: keep the Engine minimum at 15/20.
const FROZEN_MIN_SCORE = 15;
const FROZEN_MIN_RR = 2.0;
const DEFAULTS = {
  symbols: [...ALLOWED_SYMBOLS].slice(0, 6),
  minRR: 2.0, minScore: FROZEN_MIN_SCORE,
  requireDisplacement: true, requireSweep: true, requireHTFAlignment: true, requireFreshZone: true, requireHTFZone: true, requireConfirmationCandle: true, confirmationTfOverrides: {}, usePatterns: true, patternBoost: true, blockPatternConflict: false,
  maxTradesPerDay: 2, maxTradesPerZone: 1,
  blockNewsMinutes: 30,
  mode: 'GOD', rulesFrozen: true, frozenAt: null, unfrozenAt: null,
  geminiEnabled: true,
  alertsEnabled: true, alertOnTesting: false, alertOnConfirmed: true, alertOnInvalidated: true, alertOnPending: true, alertTelegram: true,
  telegramBotToken: '', telegramChatId: '', telegramChannelId: '',
  frozenRules: { minRR: FROZEN_MIN_RR, minScore: FROZEN_MIN_SCORE, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

const THEMES = [
  ['aurora','Aurora Gradient',['#EAF4FF','#2F6BFF','#16B8A6','#8067F2']],['ivory','Obsidian Gold',['#FBF7EF','#B8872E','#D95F45']],['arctic','Arctic Blue',['#EFF6FF','#2457E6','#00A6C8','#F59E0B']],['sage','Midnight Emerald',['#0D1916','#187A61','#91A83B','#D58B36']],['rose','Rose Quartz',['#FFF3F5','#7356C8','#D88A45']],['classic-white','Classic Light',['#FFFFFF','#F3F4F6','#111827']],['classic-black','Classic Dark',['#050505','#171717','#FFFFFF']],['midnight','Midnight Blue',['#081426','#173B70','#48A6E8']],['amethyst','Royal Amethyst',['#1D142B','#67439A','#C3A4F5']],['ocean','Abyss Ocean',['#071C22','#087E83','#62D6C8']],['copper','Copper Luxe',['#211713','#A85C37','#E2B58C']],['graphite','Graphite Steel',['#15191F','#566575','#D5DEE8']],['sunset','Desert Sunset',['#281923','#B65345','#F0A36B']],['cyber','Cyber Mint',['#071511','#00A982','#42D9E8']],["sakura","Sakura Blossom",["#fdf4f7","#c2185b","#0f766e","#3d1f2e"]],["meadow","Meadow Green",["#f4f9f1","#2e7d32","#b45309","#1f3a1d"]],["sandstone","Sandstone",["#f7f1ea","#b45309","#0369a1","#3b2a1a"]],["ice-lilac","Ice Lilac",["#f3f1fb","#6d28d9","#0891b2","#2a2559"]],["nordic-slate","Nordic Slate",["#0e1116","#7cc4ff","#7ee2b8","#e6edf3"]],["plum-night","Plum Night",["#17101d","#e879f9","#fbbf24","#f3e8ff"]],["forest-ember","Forest Ember",["#0f1a14","#f59e0b","#4ade80","#e9f5dc"]]
];
function ThemePalettePicker(){
 const [theme,setTheme]=useState(()=>document.documentElement.dataset.smcTheme||'aurora');
 const [mode,setMode]=useState(()=>localStorage.getItem('smc-theme-mode')||'system');
 const [gradient,setGradient]=useState(()=>localStorage.getItem('smc-gradient-preset')||'1');
 useEffect(()=>{syncTone();},[theme,mode]);
 useEffect(()=>{const sync=()=>{const d=document.documentElement.dataset.smcTheme;if(d)setTheme(d)};const timer=setInterval(sync,60000);return()=>clearInterval(timer)},[]);
 const chooseMode=(value)=>{setMode(value);localStorage.setItem('smc-theme-mode',value);document.documentElement.dataset.smcMode=value;document.documentElement.classList.toggle('smc-dark',value==='dark'||(value==='system'&&matchMedia('(prefers-color-scheme: dark)').matches));};
 const chooseGradient=(value)=>{setGradient(value);localStorage.setItem('smc-gradient-preset',value);document.documentElement.dataset.smcGradient=value;};
 const dayStamp=()=>{const d=new Date();return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`};
 const chooseTheme=(id)=>{setTheme(id);localStorage.setItem('smc-v7-theme',id);localStorage.setItem('smc-theme-day',dayStamp());localStorage.setItem('smc-theme-user','1');document.documentElement.dataset.smcTheme=id;};
 const useDailyTheme=()=>{localStorage.removeItem('smc-theme-user');localStorage.removeItem('smc-theme-day');localStorage.removeItem('smc-v7-theme');location.reload();};
 const active=THEMES.find(t=>t[0]===theme)||THEMES[0];
 return <section className="theme-picker rounded-2xl border p-4 sm:p-5">
  <details className="theme-disclosure" >
  <summary className="flex flex-wrap justify-between items-center gap-3 cursor-pointer list-none"><span><h3 className="font-bold text-base">Appearance & daily palette</h3><span className="text-sm mt-1 block opacity-75">Tap any palette to apply it everywhere · tap to expand controls</span></span><span className="theme-lock-badge">DAILY AUTO-ROTATION　⌄</span></summary>
  <div className="space-y-4 mt-4">
  <div className="theme-active-card"><span className="flex overflow-hidden rounded-lg border w-16 h-11">{active[2].map(c=><i key={c} className="flex-1" style={{background:c}}/>)}</span><span><b className="block">{active[1]}</b><small className="opacity-75">Today's selected palette</small></span><b className="ml-auto text-xs">TODAY</b></div>
  <div><label className="block text-xs font-bold uppercase tracking-wider mb-2">Display mode</label><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[['light','Light'],['dark','Dark'],['system','System'],['therese','Therese']].map(([v,l])=><button key={v} onClick={()=>chooseMode(v)} aria-pressed={mode===v} className={`theme-mode-button ${mode===v?'is-selected':''}`}>{l}</button>)}</div><p className="text-xs opacity-70 mt-2">Therese is the signature editorial preset; its palette can be customized through the --smc-* CSS variables.</p></div>
  <div><label className="block text-xs font-bold uppercase tracking-wider mb-2">Active gradient accent</label><div className="grid grid-cols-7 gap-2">{Array.from({length:14},(_,i)=>String(i+1)).map(n=><button key={n} onClick={()=>chooseGradient(n)} aria-label={`Gradient ${n}`} aria-pressed={gradient===n} className={`gradient-swatch ${gradient===n?'is-selected':''}`} style={{background:`var(--gradient-${n})`}}/>)}</div></div>
  <div><p className="text-xs font-bold uppercase tracking-wider mb-2">{THEMES.length}-palette library</p><div className="theme-cycle-grid">{THEMES.map(t=><button type="button" key={t[0]} onClick={()=>chooseTheme(t[0])} aria-pressed={theme===t[0]} className={`theme-cycle-item ${theme===t[0]?'is-today':''}`}><span className="theme-mini-swatches">{t[2].map(c=><i key={c} style={{background:c}}/>)}</span><span>{t[1]}</span>{theme===t[0]&&<b>Active</b>}</button>)}</div><button type="button" onClick={useDailyTheme} className="mt-3 text-xs font-bold underline">Return to daily random theme</button></div>
  </div>
  </details>
 </section>;
}
function loadLocal() { try { const raw = localStorage.getItem(LS_KEY); if (!raw) return null; return JSON.parse(raw); } catch { return null; } }

export default function SettingsPage() {
  const [s, setS] = useState(() => ({ ...DEFAULTS, ...(loadLocal() || {}), alertTelegram: true }));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [sendingSample, setSendingSample] = useState(false);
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
        blockNewsMinutes: data.blockNewsMinutes ?? local.blockNewsMinutes ?? DEFAULTS.blockNewsMinutes,
        requireConfirmationCandle: data.requireConfirmationCandle ?? local.requireConfirmationCandle ?? DEFAULTS.requireConfirmationCandle,
        confirmationTfOverrides: data.confirmationTfOverrides ?? local.confirmationTfOverrides ?? DEFAULTS.confirmationTfOverrides,
        usePatterns: data.usePatterns ?? local.usePatterns ?? DEFAULTS.usePatterns,
        patternBoost: data.patternBoost ?? local.patternBoost ?? DEFAULTS.patternBoost,
        blockPatternConflict: data.blockPatternConflict ?? local.blockPatternConflict ?? DEFAULTS.blockPatternConflict,
        maxTradesPerZone: data.maxTradesPerZone ?? local.maxTradesPerZone ?? DEFAULTS.maxTradesPerZone,
      };
      // Keep the configured Engine minimum at 15/20 after reload, even if older local settings contain 12.
      if (merged.rulesFrozen) {
        const fr = merged.frozenRules || {};
        merged.minScore = Math.max(FROZEN_MIN_SCORE, Number(fr.minScore ?? FROZEN_MIN_SCORE));
        merged.minRR = fr.minRR ?? FROZEN_MIN_RR;
        // Only min score and min RR are frozen by project rule. Strict toggles and max trades per day stay as the user set them.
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
    if (!Number.isFinite(Number(s.minScore)) || Number(s.minScore) < 15 || Number(s.minScore) > 20) return setError('Min Score must be 15-20');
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
    setSendingSample(true); setError(''); setStatusNote('');
    try {
      const result = await fetchTestSetup(s.telegramBotToken, s.telegramChatId, s.telegramChannelId || '');
      setStatusNote(`Telegram confirmed delivery request to ${result.sentTo?.join(' + ') || 'your configured destination'}. Sample: Entry ${result.sample?.entry} · SL ${result.sample?.sl} · TP1 ${result.sample?.tp1} · RR ${result.sample?.rr}R.`);
    } catch (e) { setError(e.message || 'Sample Telegram send failed.'); }
    finally { setSendingSample(false); }
  };
  const Field = ({ label, children, help, accent }) => (
    <div className="bg-white border border-[#EDE6D6] rounded-[22px] p-5 shadow-[0_2px_16px_rgba(201,162,39,0.05)] overflow-hidden relative">
      <div className={`absolute top-0 left-0 right-0 h-[3px] ${accent || 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C]'}`} />
      <p className="font-bold text-[14.5px] text-[#1A1815] tracking-tight">{label}</p>{help && <p className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed">{help}</p>}<div className="mt-3.5">{children}</div>
    </div>
  );
  const Toggle = ({ checked, onChange, disabled }) => (<button disabled={disabled} onClick={() => onChange(!checked)} className={`w-[46px] h-[25px] rounded-full p-[2px] transition shrink-0 ${checked ? 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C] shadow' : 'bg-zinc-200'} disabled:opacity-50`}><div className={`w-[21px] h-[21px] bg-white rounded-full transition shadow ${checked ? 'translate-x-[21px]' : 'translate-x-0'}`} /></button>);
  const alertRow = (label, desc, key) => (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div><p className="font-semibold text-[13.5px]">{label}</p><p className="text-[11.5px] text-zinc-500">{desc}</p></div>
      <Toggle checked={!!s[key]} disabled={!s.alertsEnabled} onChange={v => update({ [key]: v })} />
    </div>
  );

  return (
    <div className="space-y-4 w-full max-w-[820px] min-w-0">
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
        <Field label="Minimum Score (15-20) — ENGINE GATE = 15" help="Engine must score at least 15/20. Gemini retains its independent score and confirmation logic." accent="bg-gradient-to-r from-violet-400 to-violet-300"><input type="number" min="15" max="20" value={s.minScore} onChange={e => update({ minScore: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} /></Field>
      </div>
      <Field label="Strict Filter — Optimise for Better, Not More" help="Tightening reduces trades but increases quality." accent="bg-gradient-to-r from-[#C9A227] to-violet-400">
        <div className="space-y-3 text-[13px] text-[#1A1815]">
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireDisplacement} onChange={e => update({ requireDisplacement: e.target.checked })} /> Require Displacement (no weak BOS)</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireSweep} onChange={e => update({ requireSweep: e.target.checked })} /> Require Liquidity Sweep</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireHTFAlignment} onChange={e => update({ requireHTFAlignment: e.target.checked })} /> Require 4H Alignment</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireFreshZone} onChange={e => update({ requireFreshZone: e.target.checked })} /> Require Fresh Zone (no mitigated OB)</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.requireConfirmationCandle} onChange={e => update({ requireConfirmationCandle: e.target.checked })} /> Require a confirmation candle on the confirmation timeframe (off = allow wick-only setups)</label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] pl-6"><span className="font-bold">Confirm 1H entries on</span><select value={(s.confirmationTfOverrides||{})["1H"]||"30M"} onChange={e => update({ confirmationTfOverrides: { ...(s.confirmationTfOverrides||{}), "1H": e.target.value } })} className="rounded-lg border px-2 py-1"><option value="30M">30M (default)</option><option value="15M">15M</option></select><span className="font-bold">Confirm 4H entries on</span><select value={(s.confirmationTfOverrides||{})["4H"]||"1H"} onChange={e => update({ confirmationTfOverrides: { ...(s.confirmationTfOverrides||{}), "4H": e.target.value } })} className="rounded-lg border px-2 py-1"><option value="1H">1H (default)</option><option value="30M">30M</option></select></div>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.usePatterns} onChange={e => update({ usePatterns: e.target.checked })} /> Use chart patterns and trendlines (shown on cards and in scoring)</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.patternBoost} onChange={e => update({ patternBoost: e.target.checked })} /> Add one point when a confirmed pattern agrees with the trade</label>
          <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="accent-[#C9A227] w-4 h-4" checked={s.blockPatternConflict} onChange={e => update({ blockPatternConflict: e.target.checked })} /> Block a setup when a confirmed pattern points against it (off by default)</label>
          <label className="flex items-center gap-2.5">Max Trades / Day <input type="number" min="1" max="10" value={s.maxTradesPerDay} onChange={e => update({ maxTradesPerDay: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /></label>
          <label className="flex items-center gap-2.5">Max Trades / Zone <input type="number" min="1" max="5" value={s.maxTradesPerZone} onChange={e => update({ maxTradesPerZone: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /></label>
          <label className="flex items-center gap-2.5">Block high-impact news ± <input type="number" min="0" max="120" value={s.blockNewsMinutes} onChange={e => update({ blockNewsMinutes: +e.target.value })} className="w-[64px] bg-[#FBF9F6] border border-[#EDE6D6] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50 outline-none focus:border-[#C9A227]" /> min before / after news</label>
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
      <button onClick={save} disabled={testing || sendingSample} className="bg-[#1A1815] hover:bg-black text-white px-7 py-3 rounded-full text-[13px] font-bold shadow-lg transition">{saved ? '✓ Saved!' : 'Save Settings'}</button>
      <p className="text-[11px] text-zinc-400">Saved to LocalStorage (smc-settings-v1) + Supabase backend. Engine + Alerts read backend live.</p>
    </div>
  );
}
