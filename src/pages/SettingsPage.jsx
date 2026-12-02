import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings } from '../lib/api';

const ALLOWED_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const inputCls = "bg-zinc-100 border border-zinc-200 rounded-full px-3 py-2 text-[13px] outline-none focus:bg-white focus:border-black disabled:opacity-50 w-full";
const LS_KEY = 'smc-settings-v1';

const DEFAULTS = {
  symbols: [...ALLOWED_SYMBOLS],
  minRR: 2,
  minScore: 10,
  requireDisplacement: true,
  requireSweep: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  maxTradesPerDay: 3,
  mode: 'PAPER',
  rulesFrozen: false,
  frozenAt: null,
  geminiEnabled: true,
  alertsEnabled: true,
  alertOnTesting: true,
  alertOnConfirmed: true,
  alertOnInvalidated: true,
  alertTelegram: true,
  telegramBotToken: '',
  telegramChatId: '',
};

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

export default function SettingsPage() {
  const [s, setS] = useState(() => ({ ...DEFAULTS, ...(loadLocal() || {}) }));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    // FIXED: LocalStorage wins. Backend only fills gaps.
    // Before: {...DEFAULTS, ...local, ...data} -> backend wiped your ticks
    // Now:    {...DEFAULTS, ...data, ...local} -> your ticks survive
    fetchSettings().then(data => {
      if (!data) return;
      const local = loadLocal() || {};
      const merged = {
        ...DEFAULTS,
        ...data,
        ...local,
        telegramBotToken: local.telegramBotToken || data.telegramBotToken || '',
        telegramChatId: local.telegramChatId || data.telegramChatId || '',
      };
      setS(merged);
      localStorage.setItem(LS_KEY, JSON.stringify(merged));
      // Push LocalStorage back to backend so backend catches up and stops fighting you
      saveSettings(merged).catch(() => {});
    }).catch(() => {});
  }, []);

  const update = (patch) => {
    setS(prev => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const toggleSymbol = (sym) => {
    const has = s.symbols.includes(sym);
    update({ symbols: has ? s.symbols.filter(x => x !== sym) : [...s.symbols, sym] });
  };

  const save = async () => {
    setError('');
    if (s.minScore < 0 || s.minScore > 14) return setError('Min Score must be 0-14');
    if (s.minRR < 1 || s.minRR > 5) return setError('Min R:R must be 1-5');
    if (s.maxTradesPerDay < 1 || s.maxTradesPerDay > 10) return setError('Max Trades/Day must be 1-10');
    if (!s.symbols?.length) return setError('Pick at least 1 symbol');
    if (s.alertTelegram && (!s.telegramBotToken || !s.telegramChatId)) {
      return setError('Telegram ON but Bot Token / Chat ID missing — paste them below');
    }
    try {
      const r = await saveSettings(s);
      if (r.error) throw new Error(r.error);
      // FIXED: your current state wins, not backend's stale return
      const merged = { ...DEFAULTS, ...r, ...s };
      setS(merged);
      localStorage.setItem(LS_KEY, JSON.stringify(merged));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) { setError(e.message); }
  };

  const testTelegram = async () => {
    if (!s.telegramBotToken || !s.telegramChatId) return setError('Paste Bot Token + Chat ID first, then Save, then Test');
    setTesting(true);
    try {
      const r = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:3001'}/api/settings/test-telegram`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegramBotToken: s.telegramBotToken, telegramChatId: s.telegramChatId }),
      }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      setError('');
      alert('✅ Check Telegram — test message sent!');
    } catch (e) { setError(e.message); }
    setTesting(false);
  };

  const Field = ({ label, children, help }) => (<div className="card p-5"><p className="font-semibold text-[13px]">{label}</p>{help && <p className="text-[11px] text-zinc-500 mt-1">{help}</p>}<div className="mt-3">{children}</div></div>);
  const Toggle = ({ checked, onChange }) => (<button onClick={() => onChange(!checked)} className={`w-[44px] h-[24px] rounded-full p-[2px] transition ${checked ? 'bg-black' : 'bg-zinc-300'}`}><div className={`w-[20px] h-[20px] bg-white rounded-full transition shadow ${checked ? 'translate-x-[20px]' : 'translate-x-0'}`} /></button>);

  return (
    <div className="space-y-4 max-w-[800px]">
      <h2 className="font-bold tracking-tight text-[20px]">Settings</h2>
      {error && <div className="p-3 bg-zinc-100 border border-zinc-300 rounded-xl text-[13px] text-zinc-800 font-medium">{error}</div>}

      <Field label="Symbols — Free Plan (Max 6)" help="Free Twelve Data = 8 credits/min. Keep to 6 symbols or you get 429. XAGUSD / US30 / SPX500 are paid-only.">
        <div className="flex flex-wrap gap-2">{ALLOWED_SYMBOLS.map(sym => (
          <button key={sym} disabled={s.rulesFrozen} onClick={() => toggleSymbol(sym)} className={`px-4 py-2 rounded-full text-[12px] font-semibold border ${s.symbols?.includes(sym) ? 'bg-black text-white border-black' : 'bg-white text-zinc-500 border-zinc-200 hover:border-black hover:text-black'} disabled:opacity-50`}>{sym}</button>
        ))}</div>
        <p className="text-[11px] text-zinc-400 mt-2">Selected: {s.symbols?.join(', ') || 'None'}</p>
      </Field>

      <Field label="Minimum Risk : Reward" help="Signals with lower R:R are rejected, even if score is high.">
        <input type="number" step="0.5" min="1" max="5" value={s.minRR} onChange={e => update({ minRR: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} />
      </Field>

      <Field label="Minimum Score (0-14)" help="Only signals >= this score become CONFIRMED. 12 = fewer, better trades.">
        <input type="number" min="0" max="14" value={s.minScore} onChange={e => update({ minScore: +e.target.value })} disabled={s.rulesFrozen} className={inputCls} style={{ width: 120 }} />
      </Field>

      <Field label="Strict Filter — Optimise for Better, Not More" help="Tightening reduces trades but increases quality. Target: 15 excellent/month.">
        <div className="space-y-3 text-[13px]">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.requireDisplacement} disabled={s.rulesFrozen} onChange={e => update({ requireDisplacement: e.target.checked })} /> Require Displacement (no weak BOS)</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.requireSweep} disabled={s.rulesFrozen} onChange={e => update({ requireSweep: e.target.checked })} /> Require Liquidity Sweep</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.requireHTFAlignment} disabled={s.rulesFrozen} onChange={e => update({ requireHTFAlignment: e.target.checked })} /> Require 4H Alignment</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.requireFreshZone} disabled={s.rulesFrozen} onChange={e => update({ requireFreshZone: e.target.checked })} /> Require Fresh Zone (no mitigated OB)</label>
          <label className="flex items-center gap-2">Max Trades / Day <input type="number" min="1" max="10" value={s.maxTradesPerDay} disabled={s.rulesFrozen} onChange={e => update({ maxTradesPerDay: +e.target.value })} className="w-[64px] bg-zinc-100 border border-zinc-200 rounded-full px-3 py-1.5 ml-2 disabled:opacity-50" /></label>
        </div>
      </Field>

      <Field label="100-Trade Frozen Test — PAPER MODE" help="Freeze rules for 100 trades. Do NOT change algorithm mid-test, or results are invalid. Demo/paper trading, not live money.">
        <div className="space-y-3 text-[13px]">
          <div className="flex items-center gap-3 flex-wrap"><span>Mode:</span><select value={s.mode} onChange={e => update({ mode: e.target.value })} disabled={s.rulesFrozen} className="bg-zinc-100 border border-zinc-200 rounded-full px-3 py-1.5"><option value="PAPER">PAPER — Demo / Frozen Test</option><option value="LIVE">LIVE — Real</option></select><span className="text-[11px] text-zinc-500">Starting $5,000 • Risk $50 • 1 trade/day</span></div>
          <div className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.rulesFrozen} onChange={e => update({ rulesFrozen: e.target.checked, frozenAt: e.target.checked ? new Date().toISOString() : null })} /><span>{s.rulesFrozen ? `Rules FROZEN at ${s.frozenAt ? new Date(s.frozenAt).toLocaleString() : ''} — Settings locked` : 'Freeze Rules for 100-Trade Test'}</span></div>
          {s.rulesFrozen && <p className="text-[11px] text-zinc-700 bg-zinc-100 border border-zinc-200 rounded-xl p-3">Rules frozen. To change minScore / minRR / sweep / displacement / HTF / fresh zone, you must unfreeze — which restarts your 100-trade sample.</p>}
          <p className="text-[11px] text-zinc-500">Targets: &lt;40% Reassess • 40-49% Investigate • 50-55% Strong OOS • &gt;55% Check overfitting • Break-even at 1:2 = 33.3%</p>
        </div>
      </Field>

      <Field label="Gemini AI" help="Gemini 3.5 Flash Lite interprets engine output. Turn off for engine-only mode."><Toggle checked={s.geminiEnabled} onChange={v => update({ geminiEnabled: v })} /></Field>

      <Field label="Alerts Enabled"><Toggle checked={s.alertsEnabled} onChange={v => update({ alertsEnabled: v })} /><div className="flex gap-4 mt-3 text-[12px] text-zinc-500"><label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.alertOnTesting} onChange={e => update({ alertOnTesting: e.target.checked })} /> TESTING</label><label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.alertOnConfirmed} onChange={e => update({ alertOnConfirmed: e.target.checked })} /> CONFIRMED</label><label className="flex items-center gap-2"><input type="checkbox" className="accent-black" checked={s.alertOnInvalidated} onChange={e => update({ alertOnInvalidated: e.target.checked })} /> INVALIDATED</label></div></Field>

      <Field label="Telegram Alerts" help="1. Search @BotFather → /newbot → copy token. 2. Search @userinfobot → copy Chat ID. 3. Open your new bot and press START. 4. Paste below → Save → Test.">
        <div className="space-y-2">
          <div className="flex items-center gap-2"><Toggle checked={s.alertTelegram} onChange={v => update({ alertTelegram: v })} /><span className="text-[12px] text-zinc-500">Enable Telegram</span></div>
          <input placeholder="Telegram Bot Token" value={s.telegramBotToken || ''} onChange={e => update({ telegramBotToken: e.target.value })} className={inputCls} />
          <input placeholder="Telegram Chat ID" value={s.telegramChatId || ''} onChange={e => update({ telegramChatId: e.target.value })} className={inputCls} />
          <div className="flex gap-2">
            <button onClick={testTelegram} className="bg-white border border-black px-4 py-2 rounded-full text-[12px] font-semibold">{testing ? 'Sending...' : 'Send Test Telegram'}</button>
            <span className="text-[11px] text-zinc-500 self-center">If test fails: did you press START on your bot?</span>
          </div>
        </div>
      </Field>

      <button onClick={save} className="bg-black text-white px-6 py-2.5 rounded-full text-[13px] font-semibold">{saved ? 'Saved!' : 'Save Settings'}</button>
      <p className="text-[11px] text-zinc-400">Saved to LocalStorage + backend/data/settings.json. Engine reads backend live.</p>
    </div>
  );
}