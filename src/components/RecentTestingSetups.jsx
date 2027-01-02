import { useEffect, useState, useCallback } from 'react';
import { fetchRecentTesting, forgetRecentTesting, createHistoryTrade } from '../lib/api';
import { selectSystemScore } from '../lib/scoreSelection';

// Analysis page: Gemini testing setups kept for a few minutes. Stored on the server, so a refresh or a Gemini outage doesn't lose them.
export default function RecentTestingSetups() {
  const [items, setItems] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState({});

  const load = useCallback(() => {
    fetchRecentTesting().then(r => setItems(Array.isArray(r) ? r : [])).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, 15000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [load]);

  const live = items.filter(i => Number(i.expiresAt) > now);
  if (!live.length) return null;

  // Same save as the Scanner's TS button.
  const takeIt = async (i) => {
    setBusy(i.id);
    setMsg(m => ({ ...m, [i.id]: '' }));
    try {
      const stamp = new Date().toISOString();
      await createHistoryTrade({
        id: `TS-${i.symbol}-${Date.now()}`, symbol: i.symbol, side: i.side, direction: i.side,
        system: 'GEMINI', signalOrigin: 'MANUAL', source: 'taken-from-analysis',
        entry: i.entry, sl: i.sl, tp1: i.tp1, tp2: null, rr: i.rr ?? null,
        status: 'CONFIRMED', validatedStatus: 'CONFIRMED', timestamp: stamp, createdAt: stamp, reason: i.reason || i.aiExplanation || '', note: i.reason || i.aiExplanation || '', score20: selectSystemScore(i, 'GEMINI') ?? i.score20 ?? null, counterTrend: i.counterTrendApproved === true, chochLevel: i.chochLevel ?? null, trendMode: i.trendMode || null,
      });
      await forgetRecentTesting(i.id).catch(() => {});
      setItems(xs => xs.filter(x => x.id !== i.id));
    } catch (e) {
      setMsg(m => ({ ...m, [i.id]: `Not saved: ${e.message}` }));
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async (i) => {
    await forgetRecentTesting(i.id).catch(() => {});
    setItems(xs => xs.filter(x => x.id !== i.id));
  };

  return (
    <section className="mb-4 rounded-[24px] border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4 shadow-sm">
      <div className="text-[11px] font-extrabold tracking-[0.18em] text-[var(--smc-accent-text)]">ANALYSIS PAGE · RECENT TESTING</div>
      <div className="mt-1 text-[12px] text-slate-500">Kept for 10 minutes, so a refresh or a Gemini outage can't lose them.</div>
      <div className="mt-3 space-y-3">
        {live.map(i => {
          const left = Math.max(0, Math.ceil((Number(i.expiresAt) - now) / 1000));
          const mm = String(Math.floor(left / 60)).padStart(2, '0');
          const ss = String(left % 60).padStart(2, '0');
          return (
            <div key={i.id} className="rounded-2xl border border-[var(--smc-border)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-extrabold text-[var(--smc-text)]">{i.symbol} · {i.side}</div>
                <div className="text-[11px] font-bold tabular-nums text-[var(--smc-accent-text)]">{mm}:{ss} left</div>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 text-[12px] text-[var(--smc-text)]">
                <div><div className="text-[10px] font-bold text-slate-500">ENTRY</div>{i.entry}</div>
                <div><div className="text-[10px] font-bold text-slate-500">SL</div>{i.sl}</div>
                <div><div className="text-[10px] font-bold text-slate-500">TP1</div>{i.tp1}</div>
                <div><div className="text-[10px] font-bold text-slate-500">R:R</div>{i.rr != null ? Number(i.rr).toFixed(2) : '—'}</div>
              </div>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={busy === i.id} onClick={() => takeIt(i)} className="smc-btn-blue min-h-9 rounded-lg bg-blue-600 px-4 text-[12px] font-extrabold text-white disabled:opacity-50">
                  {busy === i.id ? 'Saving…' : 'TS'}
                </button>
                <button type="button" onClick={() => dismiss(i)} className="min-h-9 rounded-lg border border-[var(--smc-border)] px-4 text-[12px] font-bold text-[var(--smc-text)]">Dismiss</button>
              </div>
              {msg[i.id] && <div className="mt-2 text-[11px] font-bold text-rose-700">{msg[i.id]}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
