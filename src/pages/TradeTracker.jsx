import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { API_URL, fetchHistory } from '../lib/api';
import { extractHistoryRows, resolveOrigin, resolveSide } from '../lib/tradeHelpers';

const LS_KEY = 'smc-tracker-manual-trades';

export default function TradeTracker({ onAskAI }) {
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [image, setImage] = useState(null);
  const [question, setQuestion] = useState('Should I set this trade to BE or not?');
  const [review, setReview] = useState(null);
  const [beTimeframe, setBeTimeframe] = useState('30m');
  const [beMode, setBeMode] = useState('CLOSE');
  const [beReview, setBeReview] = useState(null);
  const [beLoading, setBeLoading] = useState(false);
  const [beApplyLoading, setBeApplyLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [formError, setFormError] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [manual, setManual] = useState({
    symbol: 'BTCUSD',
    direction: 'SELL',
    entry: '56170',
    sl: '57150',
    tp1: '53500',
    tp2: '',
    status: 'CONFIRMED',
    signalOrigin: 'GEMINI',
  });

  const pasteRef = useRef(null);
  const selectedIdRef = useRef(null);
  selectedIdRef.current = selected?.id ?? null;

  const loadHistory = useCallback(async () => {
    let backendTrades = [];
    try {
      const h = await fetchHistory();
      backendTrades = extractHistoryRows(h);
    } catch {}

    let local = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
      local = Array.isArray(parsed) ? parsed : [];
    } catch {}

    const byId = new Map();
    for (const t of [...local, ...backendTrades]) {
      const origin = resolveOrigin(t);
      const normalized = { ...t, signalOrigin: origin };
      const key = t.id ? `id:${t.id}` : `${origin}:${t.symbol}:${t.entry}`;
      byId.set(key, normalized);
    }

    const merged = [...byId.values()].sort(
      (a, b) => new Date(b.createdAt || b.timestamp || 0) - new Date(a.createdAt || a.timestamp || 0)
    );
    setHistory(merged);

    if (selectedIdRef.current) {
      const fresh = merged.find((t) => String(t.id) === String(selectedIdRef.current));
      if (fresh) setSelected(fresh);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const saveManual = async () => {
    setFormError('');
    const entry = Number(manual.entry);
    const sl = Number(manual.sl);
    const tp1 = Number(manual.tp1);
    const tp2 = manual.tp2 === '' ? null : Number(manual.tp2);

    if (
      !manual.symbol ||
      !Number.isFinite(entry) ||
      entry <= 0 ||
      !Number.isFinite(sl) ||
      sl <= 0 ||
      !Number.isFinite(tp1) ||
      tp1 <= 0 ||
      (tp2 != null && (!Number.isFinite(tp2) || tp2 <= 0))
    ) {
      setFormError('Enter a valid symbol, positive entry, stop loss, and TP1. TP2 is optional.');
      return;
    }

    const isLong = resolveSide(manual) === 'LONG';
    if ((isLong && !(sl < entry && tp1 > entry)) || (!isLong && !(sl > entry && tp1 < entry))) {
      setFormError('Price levels do not match the trade direction. Long: SL < Entry < TP1. Short: SL > Entry > TP1.');
      return;
    }

    const side = isLong ? 'BUY' : 'SELL';
    const trade = {
      ...manual,
      side,
      direction: side,
      system: manual.signalOrigin,
      signalOrigin: manual.signalOrigin,
      entry,
      sl,
      tp1,
      tp2,
      id: `${manual.symbol}-${entry}-${Date.now()}`,
      timestamp: new Date().toISOString(),
      source: 'manual-telegram-restore',
    };

    setSavingManual(true);
    try {
      let local = [];
      try {
        const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
        local = Array.isArray(parsed) ? parsed : [];
      } catch {}
      localStorage.setItem(LS_KEY, JSON.stringify([trade, ...local]));

      try {
        const response = await fetch(`${API_URL}/api/history`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(trade),
        });
        if (!response.ok) setFormError(`Trade saved locally, but backend sync failed (${response.status}).`);
      } catch {
        setFormError('Trade saved locally, but backend sync failed.');
      }

      setShowManual(false);
      setSelected(trade);
      await loadHistory();
    } catch (err) {
      setFormError(err.message || 'Could not save this trade locally.');
    } finally {
      setSavingManual(false);
    }
  };

  const handlePaste = (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Screenshot must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Screenshot must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const reviewStructureBE = async () => {
    if (!selected) return;
    setBeLoading(true);
    setBeReview(null);
    try {
      const res = await fetch(`${API_URL}/api/trade-review/structure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trade: selected,
          timeframe: beTimeframe,
          mode: beMode,
          activationR: 1,
          bufferAtr: 0.1,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `BE review failed (${res.status})`);
      setBeReview(data);
    } catch (err) {
      setBeReview({ state: 'UNAVAILABLE', error: err.message || 'Could not evaluate candle structure.' });
    } finally {
      setBeLoading(false);
    }
  };

  const applyTrackerBE = async () => {
    if (!selected?.id || beReview?.state !== 'BE_READY') return;
    setBeApplyLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/history/${encodeURIComponent(selected.id)}/be`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade: selected }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) throw new Error(data.error || 'Could not update tracker stop.');
      const updated = {
        ...selected,
        ...data,
        sl: Number(data.sl ?? selected.entry),
        beAt: data.beAt || data.stopMovedToBEAt || new Date().toISOString(),
        stopMovedToBEAt: data.stopMovedToBEAt || data.beAt || new Date().toISOString(),
        beStatus: 'BE_ACTIVE',
        status: 'BE_ACTIVE',
        result: 'OPEN',
      };
      setSelected(updated);
      try {
        const cached = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
        localStorage.setItem(
          LS_KEY,
          JSON.stringify(cached.map((t) => (String(t.id) === String(updated.id) ? updated : t)))
        );
      } catch {}
      setBeReview({
        ...beReview,
        state: 'BE_RECORDED',
        reason: `Tracker stop updated to entry (${updated.sl}). Update broker stop separately.`,
      });
      await loadHistory();
    } catch (err) {
      setBeReview({ ...beReview, applyError: err.message });
    } finally {
      setBeApplyLoading(false);
    }
  };

  const askGemini = async () => {
    if (!selected || !image) return;
    setLoading(true);
    setReview(null);
    try {
      const res = await fetch(`${API_URL}/api/trade-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade: selected, imageBase64: image, question }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Trade review failed (${res.status})`);
      setReview(payload);
    } catch (err) {
      setReview({ verdict: 'ERROR', reason: err.message || 'Backend failed. Check backend logs.' });
    } finally {
      setLoading(false);
    }
  };

  const verdictColor = {
    MOVE_TO_BE: 'bg-emerald-600 text-white border-emerald-600',
    HOLD_SL: 'bg-sky-600 text-white border-sky-600',
    CLOSE_PARTIAL_THEN_BE: 'bg-violet-600 text-white border-violet-600',
    CLOSE_NOW: 'bg-rose-600 text-white border-rose-600',
  };

  return (
    <div className="smc-page smc-tracker-page smc-page-tracker smc-view-tracker space-y-5">
      <div className="flex flex-wrap gap-3 items-center justify-between border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--smc-accent)]">
            Active Position Review
          </p>
          <h1 className="font-bold tracking-tight text-[22px] mt-1">Trade Tracker</h1>
          <p className="text-[13px] text-[var(--smc-muted)] mt-1">
            Select a trade, verify candle structure or attach a chart screenshot, and review stop management.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowManual(!showManual)}
          className="px-5 py-2.5 bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] text-[12px] font-bold uppercase tracking-wider transition"
        >
          {showManual ? 'Close Restore Form' : '+ Restore a Signal'}
        </button>
      </div>

      {formError && (
        <div role="alert" className="border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-700">
          {formError}
        </div>
      )}

      {showManual && (
        <div className="bg-[var(--smc-surface)] border border-[var(--smc-border)] p-5 space-y-3 relative">
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-[var(--smc-accent)]" />
          <p className="text-[13.5px] font-bold">Restore a confirmed signal into its system ledger</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <label className="text-[12px] text-[var(--smc-muted)] font-medium">
              SYSTEM ORIGIN
              <select
                value={manual.signalOrigin}
                onChange={(e) => setManual({ ...manual, signalOrigin: e.target.value })}
                className="w-full mt-1.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3.5 py-2.5 text-[13px] text-[var(--smc-text)]"
              >
                <option value="ENGINE">SMC Engine</option>
                <option value="GEMINI">Gemini</option>
              </select>
            </label>
            {['symbol', 'direction', 'entry', 'sl', 'tp1', 'tp2'].map((k) => (
              <label key={k} className="text-[12px] text-[var(--smc-muted)] font-medium">
                {k.toUpperCase()}
                <input
                  value={manual[k]}
                  onChange={(e) => setManual({ ...manual, [k]: e.target.value })}
                  className="w-full mt-1.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3.5 py-2.5 text-[13px] text-[var(--smc-text)] outline-none focus:border-[var(--smc-accent)] transition"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={saveManual}
            disabled={savingManual}
            className="w-full py-3 bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] font-bold text-[12px] uppercase tracking-wider transition"
          >
            {savingManual ? 'Saving…' : 'Save Trade to Tracker'}
          </button>
          <p className="text-[11px] text-[var(--smc-muted)]">
            Validates entry, stop loss, and target orientation before saving.
          </p>
        </div>
      )}

      <div className="grid gap-2.5">
        {history.length === 0 && (
          <p className="text-[var(--smc-muted)] text-[13px] bg-[var(--smc-surface)] border border-[var(--smc-border)] p-5">
            No trades yet. Use &ldquo;+ Restore a Signal&rdquo; to add a trade record.
          </p>
        )}

        {history.map((t, i) => {
          const key = t.id || `${t.symbol}-${t.entry}-${i}`;
          const active =
            selected && (selected.id === t.id || (selected.symbol === t.symbol && String(selected.entry) === String(t.entry)));
          const origin = resolveOrigin(t);
          const side = resolveSide(t);

          return (
            <button
              type="button"
              key={key}
              onClick={() => {
                setSelected(t);
                setReview(null);
                setImage(null);
              }}
              className={`text-left p-4 border flex flex-wrap gap-3 items-center transition ${
                active
                  ? 'border-[var(--smc-accent)] bg-[var(--smc-accent-soft)]'
                  : 'border-[var(--smc-border)] bg-[var(--smc-surface)] hover:border-[var(--smc-accent)]'
              }`}
            >
              <span className="font-bold">{t.symbol}</span>
              <span className="text-[10px] px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] font-bold">
                {origin === 'ENGINE' ? 'SMC ENGINE' : origin === 'GEMINI' ? 'GEMINI' : origin === 'CONTEXTUAL' ? 'CONTEXTUAL' : 'UNKNOWN SOURCE'}
              </span>
              <span
                className={`text-[11px] px-2.5 py-1 font-bold border ${
                  side === 'SHORT'
                    ? 'bg-rose-500/10 text-rose-700 border-rose-500/40'
                    : 'bg-emerald-500/10 text-emerald-700 border-emerald-500/40'
                }`}
              >
                {side}
              </span>
              <span className="text-[12px] text-[var(--smc-muted)]">
                Entry <b className="text-[var(--smc-text)] font-mono">{t.entry}</b>
              </span>
              <span className="text-[12px] text-[var(--smc-muted)]">
                SL <b className="text-[var(--smc-text)] font-mono">{t.sl}</b>
              </span>
              <span className="text-[12px] text-[var(--smc-muted)]">
                TP1 <b className="text-[var(--smc-text)] font-mono">{t.tp1}</b>
              </span>
              <span className="text-[11px] ml-auto px-2.5 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] font-bold">
                {t.status || t.validatedStatus || ''}
              </span>
              <span className="text-[11px] text-[var(--smc-muted)]">{t.time || t.timestamp || t.openedAt || ''}</span>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="bg-[var(--smc-surface)] border border-[var(--smc-border)] p-5 space-y-4 relative">
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-[var(--smc-accent)]" />
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-bold">
              {selected.symbol} {resolveSide(selected)} @ {selected.entry}{' '}
              <span className="text-[var(--smc-muted)] text-[13px] font-normal">
                — SL {selected.sl} · TP1 {selected.tp1} · TP2 {selected.tp2 || '—'}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => onAskAI?.(selected)}
              className="inline-flex items-center gap-2 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] px-3.5 py-2 text-[12px] font-bold transition"
            >
              <MessageCircle size={15} /> Discuss this trade with AI
            </button>
          </div>

          <div className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 space-y-3">
            <div>
              <h3 className="font-bold text-[14px]">Structure-confirmed break-even</h3>
              <p className="text-[11px] text-[var(--smc-muted)] mt-1">
                +1R arms review; a completed candle must confirm structural progression before BE is recommended.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-[var(--smc-muted)] font-semibold">
                CONFIRMATION TIMEFRAME
                <select
                  value={beTimeframe}
                  onChange={(e) => setBeTimeframe(e.target.value)}
                  className="w-full mt-1 border border-[var(--smc-border)] bg-[var(--smc-surface)] px-3 py-2.5 text-[13px] text-[var(--smc-text)]"
                >
                  <option value="30m">30 minutes</option>
                  <option value="1h">1 hour</option>
                  <option value="2h">2 hours</option>
                  <option value="3h">3 hours</option>
                  <option value="4h">4 hours</option>
                  <option value="1d">1 day</option>
                  <option value="1w">1 week</option>
                </select>
              </label>
              <label className="text-[11px] text-[var(--smc-muted)] font-semibold">
                CONFIRMATION MODE
                <select
                  value={beMode}
                  onChange={(e) => setBeMode(e.target.value)}
                  className="w-full mt-1 border border-[var(--smc-border)] bg-[var(--smc-surface)] px-3 py-2.5 text-[13px] text-[var(--smc-text)]"
                >
                  <option value="CLOSE">Candle close</option>
                  <option value="RETEST">Close + retest</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={reviewStructureBE}
              disabled={beLoading}
              className="w-full py-3 bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] text-[12px] font-bold uppercase tracking-wider disabled:opacity-50"
            >
              {beLoading ? 'Checking completed candles…' : 'Check BE conditions'}
            </button>

            {beReview && (
              <div className="bg-[var(--smc-surface)] border border-[var(--smc-border)] p-3 space-y-1 text-[12px]">
                <div className="font-bold text-[var(--smc-accent)]">
                  {beReview.state?.replaceAll('_', ' ') || 'BE REVIEW'}
                </div>
                {beReview.reason && <p>{beReview.reason}</p>}
                {beReview.currentClose != null && (
                  <p>
                    Last closed {beReview.timeframe} candle: <b>{beReview.currentClose}</b>
                  </p>
                )}
                {beReview.structuralLevel != null && (
                  <p>
                    Structural level: <b>{beReview.structuralLevel}</b>
                  </p>
                )}
                {beReview.profitR != null && (
                  <p>
                    Progress: <b>{beReview.profitR}R</b> · Proposed SL: <b>{beReview.recommendedSL}</b>
                  </p>
                )}
                {beReview.error && <p className="text-rose-700">{beReview.error}</p>}
                {beReview.applyError && <p className="text-rose-700">{beReview.applyError}</p>}
                {beReview.state === 'BE_READY' && (
                  <button
                    type="button"
                    disabled={beApplyLoading}
                    onClick={applyTrackerBE}
                    className="mt-2 w-full bg-[var(--smc-accent)] text-white py-2.5 text-xs font-bold uppercase tracking-wider"
                  >
                    {beApplyLoading ? 'Recording…' : 'Record BE in tracker'}
                  </button>
                )}
                {beReview.state === 'BE_RECORDED' && (
                  <p className="text-emerald-700 font-semibold">
                    Recorded in tracker; update broker stop order separately.
                  </p>
                )}
              </div>
            )}
          </div>

          <div
            ref={pasteRef}
            onPaste={handlePaste}
            tabIndex={0}
            onClick={() => pasteRef.current?.focus()}
            className="border border-dashed border-[var(--smc-border)] hover:border-[var(--smc-accent)] p-6 text-center cursor-pointer outline-none bg-[var(--smc-surface-raised)] transition"
          >
            {image ? (
              <img src={image} alt="trade screenshot" className="max-h-[320px] mx-auto border border-[var(--smc-border)]" />
            ) : (
              <div>
                <p className="text-[14px] font-medium">Click here then press Ctrl+V to paste broker screenshot</p>
                <p className="text-[12px] text-[var(--smc-muted)] mt-1">
                  Image showing current price and floating position (max 5 MB)
                </p>
              </div>
            )}
          </div>

          <div className="flex gap-2 flex-wrap">
            <label className="text-[12px] px-4 py-2.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] hover:border-[var(--smc-accent)] font-bold uppercase tracking-wider cursor-pointer transition">
              Or upload image
              <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
            </label>
            {image && (
              <button
                type="button"
                onClick={() => setImage(null)}
                className="text-[12px] px-4 py-2.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] font-bold uppercase tracking-wider"
              >
                Remove
              </button>
            )}
          </div>

          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            className="w-full bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] p-3.5 text-[13px] outline-none focus:border-[var(--smc-accent)] transition"
          />

          <button
            type="button"
            onClick={askGemini}
            disabled={!image || loading}
            className="w-full py-3.5 bg-[var(--smc-accent)] text-white border border-[var(--smc-accent)] text-xs font-bold uppercase tracking-wider disabled:opacity-50 transition"
          >
            {loading ? 'Analyzing screenshot…' : 'Ask Gemini — Should I move to BE?'}
          </button>

          {review && (
            <div className="border border-[var(--smc-border)] p-4 space-y-2 bg-[var(--smc-surface-raised)]">
              <span
                className={`inline-block px-3.5 py-1.5 font-bold text-[12px] uppercase tracking-wider border ${
                  verdictColor[review.verdict] || 'bg-[var(--smc-surface)] border-[var(--smc-border)]'
                }`}
              >
                {review.verdict === 'MOVE_TO_BE'
                  ? 'MOVE TO BE'
                  : review.verdict === 'HOLD_SL'
                  ? 'HOLD — DO NOT MOVE TO BE YET'
                  : review.verdict === 'CLOSE_PARTIAL_THEN_BE'
                  ? 'CLOSE PARTIAL, THEN BE'
                  : review.verdict === 'CLOSE_NOW'
                  ? 'CLOSE NOW'
                  : review.verdict}
              </span>
              <p className="text-[14px] leading-relaxed">{review.reason}</p>
              {review.currentPriceSeen && (
                <p className="text-[12px] text-[var(--smc-muted)]">
                  Price seen: {review.currentPriceSeen}{' '}
                  {review.distanceToTP1_pct != null && `· ${review.distanceToTP1_pct}% to TP1`}
                </p>
              )}
              {review.action && (
                <p className="text-[13px]">
                  <b>Action:</b> {review.action}
                </p>
              )}
              {review.riskNote && (
                <p className="text-[12px] text-amber-700 font-medium">{review.riskNote}</p>
              )}
              {review.confidence != null && (
                <p className="text-[11px] text-[var(--smc-muted)]">Confidence: {review.confidence}%</p>
              )}
              {review.error && (
                <p className="text-[12px] text-rose-700">
                  {review.error} — {review.detail || ''}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
