import { useEffect, useState, useRef } from 'react';
import { fetchHistory } from '../lib/api';

const API = import.meta.env.VITE_API_URL || '';

export default function TradeTracker() {
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [image, setImage] = useState(null);
  const [question, setQuestion] = useState('Should I set this trade to BE or not?');
  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(false);
  const pasteRef = useRef(null);

  useEffect(() => {
    const load = async () => {
      try {
        const h = await fetchHistory();
        const trades = Array.isArray(h) ? h : (h?.trades || h?.data || h?.history || []);
        setHistory(trades);
      } catch {
        try {
          const r = await fetch(`${API}/api/history`);
          const h = await r.json();
          setHistory(Array.isArray(h) ? h : (h?.trades || h?.data || h?.history || []));
        } catch {}
      }
    };
    load();
  }, []);

  const handlePaste = (e) => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };

  const askGemini = async () => {
    if (!selected || !image) return;
    setLoading(true); setReview(null);
    try {
      const res = await fetch(`${API}/api/trade-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade: selected, imageBase64: image, question }),
      });
      const j = await res.json();
      setReview(j);
    } catch { setReview({ verdict: 'ERROR', reason: 'Backend failed. Check Render logs.' }); }
    setLoading(false);
  };

  const verdictColor = {
    MOVE_TO_BE: 'bg-emerald-500 text-white',
    HOLD_SL: 'bg-amber-500 text-black',
    CLOSE_PARTIAL_THEN_BE: 'bg-blue-500 text-white',
    CLOSE_NOW: 'bg-rose-500 text-white',
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif font-semibold tracking-tight text-[20px]">📋 Trade Tracker</h1>
        <p className="text-[13px] text-[#6B655A] mt-1">Click a trade → paste your broker screenshot (Ctrl+V) → ask Gemini if you should move to BE.</p>
      </div>

      <div className="grid gap-2">
        {history.length === 0 && <p className="text-[#6B655A] text-[13px] card p-4">No trades in history yet. CONFIRMED trades will appear here.</p>}
        {history.map((t, i) => {
          const key = t.id || `${t.symbol}-${t.entry}-${i}`;
          const active = selected && (selected.id === t.id || (selected.symbol === t.symbol && String(selected.entry) === String(t.entry)));
          return (
            <button key={key} onClick={() => { setSelected(t); setReview(null); setImage(null); }}
              className={`text-left p-3 rounded-xl border flex flex-wrap gap-3 items-center ${active ? 'border-[#1A1815] bg-white border-2' : 'border-[#E8E0D3] bg-white'}`}>
              <span className="font-bold">{t.symbol}</span>
              <span className={`text-[12px] px-2 py-0.5 rounded-full ${String(t.direction).toLowerCase().includes('sell') || t.direction === 'Bearish' ? 'bg-[#8E3B3B]/10 text-[#8E3B3B]' : 'bg-[#5A7A5A]/10 text-[#5A7A5A]'}`}>{t.direction}</span>
              <span className="text-[12px] text-[#6B655A]">Entry {t.entry}</span>
              <span className="text-[12px] text-[#6B655A]">SL {t.sl}</span>
              <span className="text-[12px] text-[#6B655A]">TP1 {t.tp1}</span>
              <span className="text-[12px] ml-auto">{t.status || t.validatedStatus || ''}</span>
              <span className="text-[11px] text-[#A8A094]">{t.time || t.timestamp || t.openedAt || ''}</span>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="card p-4 sm:p-5 space-y-3">
          <h2 className="font-bold">{selected.symbol} {selected.direction} @ {selected.entry} <span className="text-[#6B655A] text-[13px] font-normal">— SL {selected.sl} • TP1 {selected.tp1} • TP2 {selected.tp2}</span></h2>

          <div
            ref={pasteRef}
            onPaste={handlePaste}
            tabIndex={0}
            onClick={() => pasteRef.current?.focus()}
            className="border-2 border-dashed border-[#E8E0D3] rounded-xl p-6 text-center cursor-pointer outline-none focus:border-[#1A1815]"
          >
            {image
              ? <img src={image} alt="trade screenshot" className="max-h-[320px] mx-auto rounded" />
              : <div><p className="text-[14px]">📸 Click here then press <b>Ctrl+V</b> to paste your broker screenshot</p><p className="text-[12px] text-[#6B655A] mt-1">Screenshot from Binance / MT5 / TradingView — showing price + floating P/L</p></div>}
          </div>
          <div className="flex gap-2">
            <label className="text-[12px] px-3 py-2 rounded-full bg-[#FAF7F2] border border-[#E8E0D3] cursor-pointer">Or upload image<input type="file" accept="image/*" onChange={handleFile} className="hidden" /></label>
            {image && <button onClick={() => setImage(null)} className="text-[12px] px-3 py-2 rounded-full bg-[#FAF7F2] border border-[#E8E0D3]">Remove</button>}
          </div>

          <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={2}
            className="w-full bg-white border border-[#E8E0D3] rounded-xl p-3 text-[13px] outline-none" />

          <button onClick={askGemini} disabled={!image || loading}
            className="w-full py-3 rounded-full bg-[#1A1815] text-white font-bold disabled:opacity-50">
            {loading ? 'Gemini is looking at your screenshot…' : '👁 Ask Gemini — Should I move to BE?'}
          </button>

          {review && (
            <div className="rounded-xl border border-[#E8E0D3] p-4 space-y-2 bg-[#FAF7F2]/60">
              <span className={`inline-block px-3 py-1 rounded-full font-bold text-[13px] ${verdictColor[review.verdict] || 'bg-[#1A1815] text-white'}`}>
                {review.verdict === 'MOVE_TO_BE' ? '✅ MOVE TO BE' : review.verdict === 'HOLD_SL' ? '⏳ HOLD — DON’T MOVE TO BE YET' : review.verdict === 'CLOSE_PARTIAL_THEN_BE' ? '✂️ CLOSE PARTIAL, THEN BE' : review.verdict === 'CLOSE_NOW' ? '🚨 CLOSE NOW' : review.verdict}
              </span>
              <p className="text-[14px]">{review.reason}</p>
              {review.currentPriceSeen && <p className="text-[12px] text-[#6B655A]">Price Gemini saw: {review.currentPriceSeen} {review.distanceToTP1_pct != null && `• ${review.distanceToTP1_pct}% to TP1`}</p>}
              {review.action && <p className="text-[13px]"><b>Do this:</b> {review.action}</p>}
              {review.riskNote && <p className="text-[12px] text-[#A98A4A]">⚠️ {review.riskNote}</p>}
              {review.confidence != null && <p className="text-[11px] text-[#A8A094]">Confidence: {review.confidence}%</p>}
              {review.error && <p className="text-[12px] text-red-600">{review.error} — {review.detail || ''}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
