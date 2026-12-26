import { useEffect, useState, useRef } from 'react';
import { fetchHistory, closeHistoryTrade, cancelHistoryTrade } from '../lib/api';
const API = import.meta.env.VITE_API_URL || '';
const LS_KEY = 'smc-tracker-manual-trades';
function signalSide(t) {
  const v = String(t?.side || t?.direction || t?.finalDecision || t?.bias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short')) return 'SHORT';
  return 'SHORT';
}

export default function TradeTracker() {
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [image, setImage] = useState(null);
  const [question, setQuestion] = useState('Should I set this trade to BE or not?');
  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [formError, setFormError] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [manual, setManual] = useState({ symbol: 'BTCUSD', side: 'SELL', direction: 'SELL', entry: '56170', sl: '57150', tp1: '53500', tp2: '', status: 'CONFIRMED', signalOrigin: 'GEMINI' });
  const pasteRef = useRef(null);
  const [syncedIds, setSyncedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const loadHistory = async () => {
    let backendTrades = [];
    try { const h = await fetchHistory(); backendTrades = Array.isArray(h) ? h : (h?.trades || h?.data || h?.history || []); } catch {}
    let local = [];
    try { const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); local = Array.isArray(parsed) ? parsed : []; } catch {}
    if (!Array.isArray(backendTrades)) backendTrades = [];
    const ids = new Set(backendTrades.map(t => t.id));
    setSyncedIds(ids);
    local = local.filter(t => !ids.has(t.id));
    const seen = new Set();
    const merged = [...backendTrades, ...local].filter(t => { const k = `${String(t.signalOrigin || 'GEMINI').toUpperCase()}-${t.symbol}-${t.entry}-${t.sl}`; if (seen.has(k)) return false; seen.add(k); return true; });
    setHistory(merged);
    setSelected(cur => (cur && merged.find(t => t.id === cur.id)) || cur);
  };
  useEffect(() => { loadHistory(); }, []);
  const saveManual = async () => {
    setFormError('');
    const entry = Number(manual.entry), sl = Number(manual.sl), tp1 = Number(manual.tp1);
    const tp2 = manual.tp2 === '' ? null : Number(manual.tp2);
    if (!manual.symbol || !Number.isFinite(entry) || entry <= 0 || !Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp1) || tp1 <= 0 || (tp2 != null && (!Number.isFinite(tp2) || tp2 <= 0))) {
      setFormError('Enter a valid symbol, positive entry, stop loss and TP1. TP2 is optional.');
      return;
    }
    const isLong = signalSide(manual) === 'LONG';
    if ((isLong && !(sl < entry && tp1 > entry)) || (!isLong && !(sl > entry && tp1 < entry))) {
      setFormError('Price levels do not match the trade direction. Long: SL < Entry < TP1. Short: SL > Entry > TP1.');
      return;
    }
    const side = isLong ? 'BUY' : 'SELL';
    const trade = { ...manual, side, direction: side, system:manual.signalOrigin, signalOrigin:manual.signalOrigin, entry, sl, tp1, tp2, id: `${manual.symbol}-${entry}-${Date.now()}`, timestamp: new Date().toISOString(), source: 'manual-telegram-restore' };
    setSavingManual(true);
    try {
      let local = [];
      try { const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); local = Array.isArray(parsed) ? parsed : []; } catch {}
      localStorage.setItem(LS_KEY, JSON.stringify([trade, ...local]));
      try {
        const response = await fetch(`${API}/api/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(trade) });
        if (!response.ok) setFormError(`Trade saved locally, but backend sync failed (${response.status}).`);
      } catch { setFormError('Trade saved locally, but backend sync failed.'); }
      setShowManual(false);
      setSelected(trade);
      await loadHistory();
    } catch (err) {
      setFormError(err.message || 'Could not save this trade locally.');
    } finally {
      setSavingManual(false);
    }
  };
  const markTrade = async (outcome) => {
    const t = selected;
    if (outcome === 'CANCEL') {
      if (!window.confirm('Cancel this trade? It will not count as a win or loss.')) return;
    } else {
      const status = String(t.validatedStatus || t.status || '').toUpperCase();
      if ((status.startsWith('PENDING_') || t.isPending) && !window.confirm(`This trade is ${status}. The candle has not closed, so the outcome is not confirmed. Close it anyway?`)) return;
      if (!window.confirm(`Mark this trade as a ${outcome === 'WIN' ? 'profit' : 'loss'}?`)) return;
    }
    setBusy(true); setFormError('');
    try {
      let result;
      if (outcome === 'CANCEL') result = await cancelHistoryTrade(t.id);
      else {
        const entry = Number(t.entry), sl = Number(t.sl);
        const exitPrice = Number(outcome === 'WIN' ? t.tp1 : t.sl);
        const risk = Math.abs(entry - sl);
        // A stop already moved to breakeven has no risk distance: a loss there is 0R.
        const pnlR = outcome === 'WIN' ? (risk > 0 ? Number((Math.abs(exitPrice - entry) / risk).toFixed(2)) : Number(t.rr) || 1) : (risk > 0 ? -1 : 0);
        result = await closeHistoryTrade(t.id, { exitPrice, pnlR });
      }
      if (result?.error) throw new Error(result.error);
      await loadHistory();
    } catch (e) { setFormError(e.message || 'The trade action failed.'); }
    finally { setBusy(false); }
  };
  const handlePaste = (e) => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setFormError('Screenshot must be 5 MB or smaller.'); return; }
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };
  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setFormError('Screenshot must be 5 MB or smaller.'); return; }
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };
  const askGemini = async () => {
    if (!selected || !image) return;
    setLoading(true); setReview(null);
    try {
      const res = await fetch(`${API}/api/trade-review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trade: selected, imageBase64: image, question }) });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Trade review failed (${res.status})`);
      setReview(payload);
    } catch (err) { setReview({ verdict: 'ERROR', reason: err.message || 'Backend failed. Check the backend logs.' }); }
    finally { setLoading(false); }
  };
  const verdictColor = { MOVE_TO_BE: 'bg-emerald-500 text-white border-emerald-500', WAIT_FOR_CONFIRMATION: 'bg-amber-500 text-white border-amber-500', INSUFFICIENT_EVIDENCE: 'bg-zinc-500 text-white border-zinc-500', HOLD_SL: 'bg-sky-500 text-white border-sky-500', CLOSE_PARTIAL_THEN_BE: 'bg-violet-500 text-white border-violet-500', CLOSE_NOW: 'bg-rose-500 text-white border-rose-500' };
  const verdictLabel = { MOVE_TO_BE: '✅ STRUCTURE CONFIRMED — BE READY', WAIT_FOR_CONFIRMATION: '⏳ WAIT FOR CANDLE CLOSE', INSUFFICIENT_EVIDENCE: '⚠️ INSUFFICIENT CHART EVIDENCE', HOLD_SL: '⏳ HOLD ORIGINAL SL', CLOSE_PARTIAL_THEN_BE: '✂️ CONSIDER PARTIAL, THEN BE', CLOSE_NOW: '🚨 CLOSE / INVALIDATION' };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="font-bold tracking-tight text-[22px] text-[#1A1815]">📋 Trade Tracker</h1>
          <p className="text-[13px] text-zinc-500 mt-1">Select a trade → upload its chart/broker screenshot → Gemini identifies the structural level and the candle close needed for BE.</p>
        </div>
        <button onClick={() => setShowManual(!showManual)} className="px-5 py-2.5 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[13px] font-bold shadow-[0_4px_16px_rgba(201,162,39,0.35)] hover:brightness-[1.03] transition">+ Restore a Signal</button>
      </div>
      {formError && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700">{formError}</div>}
      {showManual && (
        <div className="bg-white border border-[#EDE6D6] rounded-[22px] p-5 space-y-3 shadow-[0_4px_20px_rgba(0,0,0,0.04)] overflow-hidden relative">
          <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
          <p className="text-[13.5px] font-bold text-[#1A1815]">Restore a confirmed signal into its correct system ledger</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <label className="text-[12px] text-zinc-500 font-medium">SYSTEM ORIGIN<select value={manual.signalOrigin} onChange={e=>setManual({...manual,signalOrigin:e.target.value})} className="w-full mt-1.5 bg-[#FBF9F6] border border-[#EDE6D6] rounded-xl px-3.5 py-2.5 text-[13px] text-black"><option value="ENGINE">SMC Engine</option><option value="GEMINI">Gemini</option></select></label>
            {['symbol', 'direction', 'entry', 'sl', 'tp1', 'tp2'].map(k => (
              <label key={k} className="text-[12px] text-zinc-500 font-medium">{k.toUpperCase()}
                <input value={manual[k]} onChange={e => setManual({ ...manual, [k]: e.target.value, ...(k === 'direction' ? { side: e.target.value } : {}) })} className="w-full mt-1.5 bg-[#FBF9F6] border border-[#EDE6D6] rounded-xl px-3.5 py-2.5 text-[13px] text-black outline-none focus:border-[#C9A227] focus:bg-white transition" />
              </label>
            ))}
          </div>
          <button onClick={saveManual} disabled={savingManual} className="w-full py-3 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 text-white font-bold text-[13px] shadow hover:brightness-[1.03] transition">{savingManual ? 'Saving…' : 'Save Trade → Tracker'}</button>
          <p className="text-[11px] text-zinc-400">Enter the trade details exactly as sent. The tracker checks that entry, stop and target are on the correct sides before saving.</p>
        </div>
      )}
      <div className="grid gap-2.5">
        {history.length === 0 && <p className="text-zinc-500 text-[13px] bg-white border border-[#EDE6D6] rounded-[20px] p-5">No trades yet. Tap “+ Restore a Signal” to restore the BTC one.</p>}
        {history.map((t, i) => {
          const key = t.id || `${t.symbol}-${t.entry}-${i}`;
          const active = selected && (selected.id === t.id || (selected.symbol === t.symbol && String(selected.entry) === String(t.entry)));
          return (
            <button key={key} onClick={() => { setSelected(t); setReview(null); setImage(null); }} className={`text-left p-4 rounded-[18px] border flex flex-wrap gap-3 items-center transition ${active ? 'border-[#C9A227] bg-white shadow-[0_4px_20px_rgba(201,162,39,0.15)] ring-1 ring-[#C9A227]/20' : 'border-[#EDE6D6] bg-white hover:border-[#C9A227]/30 hover:shadow-sm'}`}>
              <span className="font-bold text-[#1A1815]">{t.symbol}</span><span className={`text-[10px] px-2 py-1 rounded-full font-bold ${String(t.signalOrigin||'GEMINI').toUpperCase()==='ENGINE'?'bg-violet-50 text-violet-700':'bg-amber-50 text-amber-800'}`}>{String(t.signalOrigin||'GEMINI').toUpperCase()==='ENGINE'?'SMC ENGINE':String(t.signalOrigin||'').toUpperCase()==='MANUAL'?'MANUAL':'GEMINI'}</span>
              <span className={`text-[12px] px-2.5 py-1 rounded-full font-bold border ${signalSide(t) === 'SHORT' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>{signalSide(t)}</span>
              <span className="text-[12px] text-zinc-500">Entry <span className="text-black font-semibold">{t.entry}</span></span>
              <span className="text-[12px] text-zinc-500">SL <span className="text-black font-semibold">{t.sl}</span></span>
              <span className="text-[12px] text-zinc-500">TP1 <span className="text-black font-semibold">{t.tp1}</span></span>
              <span className="text-[12px] ml-auto px-2.5 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200 font-bold">{t.status || t.validatedStatus || ''}</span>
              <span className="text-[11px] text-zinc-400">{t.time || t.timestamp || t.openedAt || ''}</span>
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="bg-white border border-[#EDE6D6] rounded-[22px] p-5 space-y-4 shadow-[0_4px_24px_rgba(0,0,0,0.04)] overflow-hidden relative">
          <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
          <h2 className="font-bold text-[#1A1815]">{selected.symbol} {signalSide(selected)} @ {selected.entry} <span className="text-zinc-500 text-[13px] font-normal">— SL {selected.sl} • TP1 {selected.tp1} • TP2 {selected.tp2}</span></h2>
          <div className="flex flex-wrap items-center gap-2">
            {!syncedIds.has(selected.id) ? <p className="text-[12px] text-amber-800">This trade is not on the server, so it cannot be marked yet.</p>
              : selected.result && selected.result !== 'OPEN' ? <p className="text-[13px] font-bold text-[#1A1815]">Result: {selected.result}</p>
              : <>
                <button type="button" disabled={busy} onClick={() => markTrade('WIN')} className="px-4 py-2.5 rounded-full bg-emerald-600 text-white text-[12px] font-bold disabled:opacity-50">Mark profit</button>
                <button type="button" disabled={busy} onClick={() => markTrade('LOSS')} className="px-4 py-2.5 rounded-full bg-rose-600 text-white text-[12px] font-bold disabled:opacity-50">Mark loss</button>
                <button type="button" disabled={busy} onClick={() => markTrade('CANCEL')} className="px-4 py-2.5 rounded-full bg-white border border-[#EDE6D6] text-[12px] font-bold disabled:opacity-50">Cancel trade</button>
              </>}
          </div>
          <div ref={pasteRef} onPaste={handlePaste} tabIndex={0} onClick={() => pasteRef.current?.focus()} className="border-2 border-dashed border-[#EDE6D6] hover:border-sky-400 rounded-[18px] p-6 text-center cursor-pointer outline-none focus:border-[#C9A227] bg-[#FBF9F6] transition">
            {image ? <img src={image} alt="trade screenshot" className="max-h-[320px] mx-auto rounded-xl shadow" /> : <div><p className="text-[14px] font-medium text-[#1A1815]">📸 Click here then press <b>Ctrl+V</b> to paste your broker screenshot</p><p className="text-[12px] text-zinc-500 mt-1">Include readable candles, timeframe, price scale and broker price/P&amp;L if available (max 5 MB).</p></div>}
          </div>
          <div className="flex gap-2 flex-wrap">
            <label className="text-[12px] px-4 py-2.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 font-bold cursor-pointer hover:bg-sky-100 transition">Or upload image<input type="file" accept="image/*" onChange={handleFile} className="hidden" /></label>
            {image && <button onClick={() => setImage(null)} className="text-[12px] px-4 py-2.5 rounded-full bg-[#FBF9F6] border border-[#EDE6D6] font-bold">Remove</button>}
          </div>
          <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={2} className="w-full bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl p-3.5 text-[13px] outline-none focus:border-[#C9A227] focus:bg-white transition" />
          <button onClick={askGemini} disabled={!image || loading} className="w-full py-3.5 rounded-full bg-gradient-to-r from-violet-500 to-violet-400 text-white font-bold disabled:opacity-50 shadow-[0_4px_16px_rgba(167,139,250,0.4)] hover:brightness-[1.03] transition">{loading ? 'Gemini is looking at your screenshot…' : '👁 Ask Gemini — Should I move to BE?'}</button>
          {review && (
            <div className="rounded-[18px] border border-[#EDE6D6] p-4 space-y-2 bg-gradient-to-br from-[#FBF9F6] to-violet-50/50">
              <span className={`inline-block px-3.5 py-1.5 rounded-full font-bold text-[13px] border ${verdictColor[review.verdict] || 'bg-[#1A1815] text-white border-[#1A1815]'}`}>{verdictLabel[review.verdict] || review.verdict}</span>
              <p className="text-[14px] text-[#1A1815] leading-relaxed">{review.reason}</p>
              {review.currentPriceSeen && <p className="text-[12px] text-zinc-500">Price Gemini saw: {review.currentPriceSeen} {review.distanceToTP1_pct != null && `• ${review.distanceToTP1_pct}% to TP1`}</p>}
              {review.beDecision && <p className="text-[12px] font-semibold text-zinc-700">BE decision: {review.beDecision.replaceAll('_',' ')}</p>}
              {review.structuralLevel != null && <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1 text-[12px]"><p><b>Structural level:</b> {review.structuralLevel}</p>{review.structuralBasis && <p><b>Why this level:</b> {review.structuralBasis}</p>}{review.confirmationTimeframe && <p><b>Timeframe:</b> {review.confirmationTimeframe}</p>}{review.confirmationDirection && <p><b>Required close:</b> {review.confirmationDirection} {review.structuralLevel}</p>}{review.confirmationEvidence && <p><b>Evidence:</b> {review.confirmationEvidence}</p>}{review.waitInstruction && <p className="font-bold text-amber-900">{review.waitInstruction}</p>}</div>}
              {review.recommendedStopLoss != null && <p className="text-[12px]"><b>Proposed manual SL:</b> {review.recommendedStopLoss} {review.costAdjustmentIncluded ? '(cost-adjusted)' : '(entry reference; trading costs not included)'}</p>}
              {review.costAdjustmentNote && <p className="text-[11px] text-zinc-500">{review.costAdjustmentNote}</p>}
              {review.action && <p className="text-[13px]"><b>Do this:</b> {review.action}</p>}
              {review.riskNote && <p className="text-[12px] text-[#A68A2E] font-medium">⚠️ {review.riskNote}</p>}
              {review.confidence != null && <p className="text-[11px] text-zinc-400">Confidence: {review.confidence}%</p>}
              {review.error && <p className="text-[12px] text-rose-600">{review.error} — {review.detail || ''}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
