import { useEffect } from 'react';
import { X, Check, XCircle, ShieldCheck, Sparkles, Target, Ban, Flag } from 'lucide-react';

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
const price = (symbol, v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(DECIMALS[symbol] ?? 2));
const when = d => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
const pct = (from, to) => (Number.isFinite(Number(from)) && Number.isFinite(Number(to)) && Number(from) ? `${Math.abs((Number(to) - Number(from)) / Number(from) * 100).toFixed(2)}%` : '—');

// Trade detail: everything about one trade plus the actions for an open position.
export default function TradeDetailModal({ trade: t, busy, onClose, onWin, onLoss, onBE, onCancel, onRecordExit, onAskGemini }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isLong = t.side === 'LONG';
  const beSet = !!(t.beAt || t.stopMovedToBEAt);
  const reason = t.aiExplanation || t.gemini_reason || t.reason || t.explanation || '';
  const breakdown = t.scoreBreakdown || t.score?.breakdown || null;
  const risk = Math.abs(Number(t.entry) - Number(t.sl));
  const reward = Math.abs(Number(t.tp1) - Number(t.entry));

  const timeline = [
    t.createdAt && { label: 'Recorded', at: t.createdAt },
    t.confirmedAt && t.confirmedAt !== t.createdAt && { label: 'Confirmed', at: t.confirmedAt },
    ...(t.partials || []).map(p => ({ label: `Partial exit · ${p.percentClosed}% at ${price(t.symbol, p.exitPrice)} (${Number(p.pnlR).toFixed(2)}R)`, at: p.closedAt })),
    t.stopMovedToBEAt && { label: 'Stop moved to breakeven', at: t.stopMovedToBEAt },
    t.closedAt && { label: `Closed · ${t.resultLabel}${t.exitPrice != null ? ` at ${price(t.symbol, t.exitPrice)}` : ''}`, at: t.closedAt },
  ].filter(Boolean);

  const Stat = ({ label, value, tone = 'text-slate-800' }) => (
    <div className="min-w-0 rounded-xl bg-[var(--smc-subtle)] px-3 py-2.5">
      <p className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={`mt-1 text-[13px] font-extrabold tabular-nums ${tone}`}>{value}</p>
    </div>
  );

  const actionBtn = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3.5 text-[12px] font-extrabold disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={`${t.symbol} trade details`}>
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-[var(--smc-surface)] shadow-xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[17px] font-extrabold tracking-tight text-slate-950">{t.symbol}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${isLong ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : 'bg-[var(--smc-subtle)] text-rose-700'}`}>{isLong ? 'LONG' : t.side === 'SHORT' ? 'SHORT' : '—'}</span>
              <span className="rounded-full bg-[var(--smc-subtle)] px-2 py-0.5 text-[10px] font-extrabold text-slate-600">{t.status}</span>
              <span className="rounded-full bg-[var(--smc-subtle)] px-2 py-0.5 text-[10px] font-extrabold text-slate-600">{t.resultLabel}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Recorded {when(t.createdAt || t.date) || '—'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-[var(--smc-subtle)]"><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <section>
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Levels and risk</h4>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Stat label="Entry" value={price(t.symbol, t.entry)} />
              <Stat label="Stop loss" value={`${price(t.symbol, t.sl)}${beSet ? ' (BE)' : ''}`} tone="text-rose-700" />
              <Stat label="Target 1" value={`${price(t.symbol, t.tp1)} · ${pct(t.entry, t.tp1)} away`} tone="text-[var(--smc-accent-text)]" />
              <Stat label="Target 2" value={t.tp2 != null ? price(t.symbol, t.tp2) : '—'} />
              <Stat label="Risk" value={Number.isFinite(risk) ? `${price(t.symbol, risk)} (${pct(t.entry, t.sl)})` : '—'} />
              <Stat label="Risk / reward" value={t.rr != null ? `${t.rr}R` : Number.isFinite(reward / risk) && risk ? `${(reward / risk).toFixed(2)}R` : '—'} />
            </div>
          </section>

          <section>
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Why it was taken</h4>
            <div className="mt-2 rounded-xl bg-[var(--smc-subtle)] px-3 py-3 text-[12px] leading-relaxed text-slate-700">
              {reason ? <p>{reason}</p> : <p className="text-slate-400">No Gemini reasoning saved for this trade.</p>}
              {t.score?.total != null || t.score20 != null ? <p className="mt-2 text-[11px] font-bold text-slate-600">Score {t.scoreTotal ?? t.score20 ?? '—'}/20</p> : null}
              {breakdown && typeof breakdown === 'object' && (
                <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
                  {Object.entries(breakdown).map(([k, v]) => <li key={k}>{k}: <b>{typeof v === 'object' ? v?.score ?? JSON.stringify(v) : String(v)}</b></li>)}
                </ul>
              )}
            </div>
          </section>

          <section>
            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Timeline</h4>
            {timeline.length ? (
              <ol className="mt-2 space-y-2 border-l-2 border-slate-100 pl-4">
                {timeline.map((e, i) => (
                  <li key={i} className="relative text-[12px]">
                    <span className="absolute -left-[22px] top-1 h-2.5 w-2.5 rounded-full bg-slate-300" />
                    <p className="font-semibold text-slate-800">{e.label}</p>
                    <p className="text-[10px] text-slate-500">{when(e.at) || '—'}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="mt-2 text-[12px] text-slate-400">No events recorded.</p>}
          </section>

          {t.isOpen && (
            <section>
              <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Actions</h4>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} onClick={onBE} className={`${actionBtn} border-blue-200 bg-blue-50 text-[var(--smc-accent-text)]`}><ShieldCheck size={14} /> Move to BE</button>
                <button type="button" disabled={busy} onClick={onWin} className={`${actionBtn} border-emerald-600 bg-emerald-600 text-white`}><Check size={14} /> Mark win</button>
                <button type="button" disabled={busy} onClick={onLoss} className={`${actionBtn} border-rose-200 bg-[var(--smc-surface)] text-rose-700`}><XCircle size={14} /> Mark loss</button>
                <button type="button" disabled={busy} onClick={onRecordExit} className={`${actionBtn} border-slate-200 bg-[var(--smc-surface)] text-slate-700`}><Flag size={14} /> Record exit</button>
                <button type="button" disabled={busy} onClick={onAskGemini} className={`${actionBtn} border-violet-300 bg-[var(--smc-subtle)] text-violet-800`}><Sparkles size={14} /> Ask Gemini</button>
                <button type="button" disabled={busy} onClick={onCancel} className={`${actionBtn} border-slate-200 bg-[var(--smc-surface)] text-slate-600`}><Ban size={14} /> Cancel trade</button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
