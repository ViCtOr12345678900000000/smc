import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings } from '../lib/api';
const ALLOWED_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const inputCls = "bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-2 text-[13px] outline-none focus:bg-white focus:border-[#C6A664] disabled:opacity-50 w-full";
const LS_KEY = 'smc-settings-v1';

// GOD MODE defaults — same as backend/services/settings.js
// INTEGRATED: Telegram + Alerts ALWAYS ON — user cannot disable
const DEFAULTS = { symbols: [...ALLOWED_SYMBOLS], minRR: 2.5, minScore: 15, requireDisplacement: true, requireSweep: true, requireHTFAlignment: true, requireFreshZone: true, requireHTFZone: true, blockAsiaUnlessAPlus: true, blockNewsMinutes: 30, maxTradesPerDay: 2, maxTradesPerZone: 1, mode: 'GOD', rulesFrozen: true, frozenAt: null, geminiEnabled: true, alertsEnabled: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true, alertTelegram: true, telegramBotToken: '', telegramChatId: '', frozenRules: { minRR: 2.5, minScore: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true } };

function loadLocal() { try { const raw = localStorage.getItem(LS_KEY); if (!raw) return null; return JSON.parse(raw); } catch { return null; } }

export default function SettingsPage() {
  const [s, setS] = useState(() => ({ ...DEFAULTS, ...(loadLocal() || {}), alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true }));
  const [saved, setSaved] = useState(false); const [error, setError] = useState(''); const [testing, setTesting] = useState(false);

  useEffect(() => {
    fetchSettings().then(data => {
      if (!data || !data.minScore) return;
      const local = loadLocal() || {};
      // FIX: Backend wins for GOD MODE rules. Local only wins for Telegram secrets.
      const merged = {
        ...DEFAULTS, ...local, ...data,
        telegramBotToken: local.telegramBotToken || data.telegramBotToken || '',
        telegramChatId: local.telegramChatId || data.telegramChatId || '',
        symbols: data.symbols?.length ? data.symbols : (local.symbols || DEFAULTS.symbols),
        // INTEGRATED: Force Telegram alerts ALWAYS ON — ignore backend/local false values
        alertsEnabled: true,
        alertTelegram: true,
        alertOnTesting: true,
        alertOnConfirmed: true,
        alertOnInvalidated: true,
      };
      // Enforce frozen GOD MODE
      if (merged.rulesFrozen) { merged.minScore = 15; merged.minRR = 2.5; merged.maxTradesPerDay = 2; merged.requireSweep = true; merged.requireDisplacement = true; merged.requireHTFAlignment = true; merged.requireFreshZone = true; }
      setS(merged);
      localStorage.setItem(LS_KEY, JSON.stringify(merged));
    }).catch(() => {});
  }, []);

  const update = (patch) => { setS(prev => {
    // INTEGRATED: Block any attempt to turn Telegram/alerts OFF
    const forced = { ...patch };
    if ('alertTelegram' in forced) forced.alertTelegram = true;
    if ('alertsEnabled' in forced) forced.alertsEnabled = true;
    if ('alertOnTesting' in forced) forced.alertOnTesting = true;
    if ('alertOnConfirmed' in forced) forced.alertOnConfirmed = true;
    if ('alertOnInvalidated' in forced) forced.alertOnInvalidated = true;
    const next = { ...prev, ...forced, alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true };
    try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch {} return next;
  }); };
  const toggleSymbol = (sym) => { const has = s.symbols.includes(sym); update({ symbols: has ? s.symbols.filter(x => x !== sym) : [...s.symbols, sym] }); };

  const save = async () => {
    setError('');
    // FIX: Allow 15-16 for GOD MODE
    if (s.minScore < 0 || s.minScore > 16) return setError('Min Score must be 0-16');
    if (s.minRR < 1 || s.minRR > 5) return setError('Min R:R must be 1-5');
    if (s.maxTradesPerDay < 1 || s.maxTradesPerDay > 10) return setError('Max Trades/Day must be 1-10');
    if (!s.symbols?.length) return setError('Pick at least 1 symbol');
    // INTEGRATED: Telegram is always on, so token/chat are now REQUIRED
    if (!s.telegramBotToken || !s.telegramChatId) return setError('Telegram Alerts are ALWAYS ON — paste Bot Token + Chat ID below');
    try {
      // INTEGRATED: Force ON in payload sent to backend, even if backend had false
      const payload = { ...s, alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true };
      const r = await saveSettings(payload); if (r.error) throw new Error(r.error);
      const merged = { ...payload, ...r, alertsEnabled: true, alertTelegram: true, alertOnTesting: true, alertOnConfirmed: true, alertOnInvalidated: true };
      setS(merged); localStorage.setItem(LS_KEY, JSON.stringify(merged)); setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e) { setError(e.message); }
  };

  const testTelegram = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) return setError('Paste Bot Token + Chat ID first, then Save, then Test'); setTesting(true);
    try { const r = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:3001'}/api/settings/test-telegram`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ telegramBotToken: s.telegramBotToken, telegramChatId: s.telegramChatId }) }).then(x => x.json()); if (r.error) throw new Error(r.error); setError(''); alert('✅ Check Telegram — test message sent!'); } catch (e) { setError(e.message); } setTesting(false);
  };

  const Field = ({ label, children, help }) => (<div className="card p-5"><p className="font-serif font-semibold text-[14px]">{label}</p>{help && <p className="text-[11px] text-[#6B655A] mt-1">{help}</p>}<div className="mt-3">{children}</div></div>);
  const Toggle = ({ checked, onChange }) => (<button onClick={() => onChange(!checked)} className={`w-[44px] h-[24px] rounded-full p-[2px] transition ${checked ? 'bg-[#1A1815]' : 'bg-[#D8CFC0]'}`}><div className={`w-[20px] h-[20px] bg-white rounded-full transition shadow ${checked ? 'translate-x-[20px]' : 'translate-x-0'}`} /></button>);

  return (
    <div className="space-y-4 max-w-[800px]">
      <h2 className="font-serif font-semibold tracking-tight text-[22px]">Settings</h2>
      {error && <div className="p-3 bg-[#8E3B3B]/10 border border-[#8E3B3B]/20 rounded-xl text-[13px] text-[#8E3B3B] font-medium">{error}</div>}
      <Field label="Symbols — Free Plan (Max 6)" help="Free Twelve Data = 8 credits/min. Keep to 6 symbols or you get 429. XAGUSD / US30 / SPX500 are paid-only.">
        <div className="flex flex-wrap gap-2">{ALLOWED_SYMBOLS.map(sym => (<button key={sym} disabled={s.rulesFrozen} onClick={() => toggleSymbol(sym)} className={`px-4 py-2 rounded-full text-[12px] font-semibold border ${s.symbols?.includes(sym) ? 'bg-[#1A1815] text-white border-[#1A1815]' : 'bg-white text-[#6B655A] border-[#E8E0D3] hover:border-[#C6A664] hover:text-[#1A1815]'} disabled:opacity-50`}>{sym}</button>))}</div>
        <p className="text-[11px] text-[#A8A094] mt-2">Selected: {s.symbols?.join(', ') || 'None'}</p>
      </Field>
      <Field label="Minimum Risk : Reward" help="Signals with lower R:R are rejected, even if score is high."><input type="number" step="0.5" min="1" max="5" value={s.minRR} onChange={e => update({ minRR: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} /></Field>
      <Field label="Minimum Score (0-16) — GOD MODE = 15" help="Only signals >= this score become CONFIRMED. 15 = A+ ONLY."><input type="number" min="0" max="16" value={s.minScore} onChange={e => update({ minScore: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} /></Field>
      <Field label="Strict Filter — Optimise for Better, Not More" help="Tightening reduces trades but increases quality. Target: 15 excellent/month.">
        <div className="space-y-3 text-[13px]">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1A1815]" checked={s.requireDisplacement} disabled={s.rulesFrozen} onChange={e => update({ requireDisplacement: e.target.checked })} /> Require Displacement (no weak BOS)</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1A1815]" checked={s.requireSweep} disabled={s.rulesFrozen} onChange={e => update({ requireSweep: e.target.checked })} /> Require Liquidity Sweep</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1A1815]" checked={s.requireHTFAlignment} disabled={s.rulesFrozen} onChange={e => update({ requireHTFAlignment: e.target.checked })} /> Require 4H Alignment</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1A1815]" checked={s.requireFreshZone} disabled={s.rulesFrozen} onChange={e => update({ requireFreshZone: e.target.checked })} /> Require Fresh Zone (no mitigated OB)</label>
          <label className="flex items-center gap-2">Max Trades / Day <input type="number" min="1" max="10" value={s.maxTradesPerDay} disabled={s.rulesFrozen} onChange={e => update({ maxTradesPerDay: +e.target.value })} className="w-[64px] bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-1.5 ml-2 disabled:opacity-50" /></label>
        </div>
      </Field>
      <Field label="100-Trade Frozen Test — GOD MODE" help="Freeze rules for 100 trades. Do NOT change algorithm mid-test, or results are invalid. Demo/paper trading, not live money.">
        <div className="space-y-3 text-[13px]">
          <div className="flex items-center gap-3 flex-wrap"><span>Mode:</span><select value={s.mode} onChange={e => update({ mode: e.target.value })} disabled={s.rulesFrozen} className="bg-[#FAF7F2] border border-[#E8E0D3] rounded-full px-3 py-1.5"><option value="GOD">GOD — A+ Only</option><option value="PAPER">PAPER — Demo / Frozen Test</option><option value="LIVE">LIVE — Real</option></select><span className="text-[11px] text-[#6B655A]">Starting $5,000 • Risk $50 • 1 trade/day</span></div>
          <div className="flex items-center gap-2"><input type="checkbox" className="accent-[#1A1815]" checked={s.rulesFrozen} onChange={e => update({ rulesFrozen: e.target.checked, frozenAt: e.target.checked ? new Date().toISOString() : null })} /><span>{s.rulesFrozen ? `Rules FROZEN at ${s.frozenAt ? new Date(s.frozenAt).toLocaleString() : ''} — Settings locked` : 'Freeze Rules for 100-Trade Test'}</span></div>
          {s.rulesFrozen && <p className="text-[11px] text-[#3A352E] bg-[#FAF7F2] border border-[#E8E0D3] rounded-xl p-3">Rules frozen. To change minScore / minRR / sweep / displacement / HTF / fresh zone, you must unfreeze — which restarts your 100-trade sample.</p>}
          <p className="text-[11px] text-[#6B655A]">Targets: &lt;40% Reassess • 40-49% Investigate • 50-55% Strong OOS • &gt;55% Check overfitting • Break-even at 1:2 = 33.3%</p>
        </div>
      </Field>
      <Field label="Gemini AI" help="Gemini 2.5 Flash interprets engine output. Turn off for engine-only mode."><Toggle checked={s.geminiEnabled} onChange={v => update({ geminiEnabled: v })} /></Field>

      {/* INTEGRATED: Alerts + Telegram ALWAYS ON — no off toggle */}
      <Field label="Alerts — ALWAYS ON" help="You will always get TESTING, CONFIRMED and INVALIDATED alerts. Cannot be turned off.">
        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-full bg-[#1A1815] text-white text-[12px] font-semibold">● ALWAYS ON</span>
          <span className="text-[12px] text-[#6B655A]">TESTING • CONFIRMED • INVALIDATED</span>
        </div>
      </Field>
      <Field label="Telegram Alerts — ALWAYS ON" help="1. Search @BotFather → /newbot → copy token. 2. Search @userinfobot → copy Chat ID. 3. Open your new bot and press START. 4. Paste below → Save → Test. Telegram cannot be disabled.">
        <div className="space-y-2">
          <div className="flex items-center gap-2"><span className="px-3 py-1.5 rounded-full bg-[#1A1815] text-white text-[12px] font-semibold">● ALWAYS ON</span><span className="text-[12px] text-[#6B655A]">Telegram Alerts Enabled</span></div>
          <input placeholder="Telegram Bot Token" value={s.telegramBotToken || ''} onChange={e => update({ telegramBotToken: e.target.value })} className={inputCls} />
          <input placeholder="Telegram Chat ID" value={s.telegramChatId || ''} onChange={e => update({ telegramChatId: e.target.value })} className={inputCls} />
          <div className="flex gap-2"><button onClick={testTelegram} className="bg-white border border-[#1A1815] px-4 py-2 rounded-full text-[12px] font-semibold">{testing ? 'Sending...' : 'Send Test Telegram'}</button><span className="text-[11px] text-[#6B655A] self-center">If test fails: did you press START on your bot?</span></div>
        </div>
      </Field>
      <button onClick={save} className="bg-[#1A1815] text-white px-6 py-2.5 rounded-full text-[13px] font-semibold">{saved ? 'Saved!' : 'Save Settings'}</button>
      <p className="text-[11px] text-[#A8A094]">Saved to LocalStorage (smc-settings-v1) + backend/data/settings.json. Engine reads backend live. Backend wins on load. Telegram Alerts are always on.</p>
    </div>
  );
}