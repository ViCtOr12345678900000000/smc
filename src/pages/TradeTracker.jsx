import { useEffect, useState, useRef } from 'react';

const API = import.meta.env.VITE_API_URL || '';

export default function TradeTracker() {
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [image, setImage] = useState(null); // base64
  const [question, setQuestion] = useState('Should I set this trade to BE or not?');
  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(false);
  const pasteRef = useRef(null);

  useEffect(() => {
    fetch(`${API}/api/history`).then(r => r.json()).then(d => setHistory(Array.isArray(d) ? d : d.history || [])).catch(() => {});
  }, []);

  const handlePaste = (e) => {
    const item = [...e.clipboardData.items].find(i => i.type.startsWith('image/'));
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
      setReview(await res.json());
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
    <div className="max-w-6xl mx-auto p-4 space-y-4">
      <h1 className="text-[20px] font-bold">📋 Trade Tracker</h1>
      <p className="text-[13px] text-zinc-400">Click a trade → paste your broker screenshot (Ctrl+V) → ask Gemini if you should move to BE.</p>

      {/* HISTORY LIST */}
      <div className="grid gap-2">
        {history.length === 0 && <p className="text-zinc-500 text-[13px]">No trades in history yet. CONFIRMED trades will appear here.</p>}
        {history.map((t, i) => (
          <button key={t.id || i} onClick={() => { setSelected(t); setReview(null); setImage(null); }}
            className={`text-left p-3 rounded-lg border flex flex-wrap gap-3 items-center ${selected?.id === t.id ? 'border-amber-400 bg-amber-400/10' : 'border-[#1E2228] bg-[#0E1114]'}`}>
            <span className="font-bold">{t.symbol}</span>
            <span className={`text-[12px] px-2 py-0.5 rounded ${t.direction === 'SELL' ? 'bg-rose-500/20 text-rose-400' : 'bg-emerald-500/20 text-emerald-400'}`}>{t.direction}</span>
            <span className="text-[12px] text-zinc-400">Entry {t.entry}</span>
            <span className="text-[12px] text-zinc-400">SL {t.sl}</span>
            <span className="text-[12px] text-zinc-400">TP1 {t.tp1}</span>
            <span className="text-[12px] ml-auto">{t.status || ''}</span>
            <span className="text-[11px] text-zinc-500">{t.time || t.openedAt || ''}</span>
          </button>
        ))}
      </div>

      {/* DETAIL + PASTE */}
      {selected && (
        <div className="border border-[#1E2228] bg-[#0E1114] rounded-lg p-4 space-y-3">
          <h2 className="font-bold">{selected.symbol} {selected.direction} @ {selected.entry} <span className="text-zinc-500 text-[13px] font-normal">— SL {selected.sl} • TP1 {selected.tp1} • TP2 {selected.tp2}</span></h2>

          <div
            ref={pasteRef}
            onPaste={handlePaste}
            tabIndex={0}
            onClick={() => pasteRef.current?.focus()}
            className="border-2 border-dashed border-zinc-700 rounded-lg p-6 text-center cursor-pointer outline-none focus:border-amber-400"
          >
            {image
              ? <img src={image} alt="trade screenshot" className="max-h-[320px] mx-auto rounded" />
              : <div><p className="text-[14px]">📸 Click here then press <b>Ctrl+V</b> to paste your broker screenshot</p><p className="text-[12px] text-zinc-500 mt-1">Screenshot from Binance / MT5 / TradingView — showing price + floating P/L</p></div>}
          </div>
          <div className="flex gap-2">
            <label className="text-[12px] px-3 py-2 rounded bg-zinc-800 cursor-pointer">Or upload image<input type="file" accept="image/*" onChange={handleFile} className="hidden" /></label>
            {image && <button onClick={() => setImage(null)} className="text-[12px] px-3 py-2 rounded bg-zinc-800">Remove</button>}
          </div>

          <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={2}
            className="w-full bg-[#0B0D10] border border-[#23262D] rounded p-3 text-[13px]" />

          <button onClick={askGemini} disabled={!image || loading}
            className="w-full py-3 rounded bg-amber-400 text-black font-bold disabled:opacity-50">
            {loading ? 'Gemini is looking at your screenshot…' : '👁 Ask Gemini — Should I move to BE?'}
          </button>

          {review && (
            <div className="rounded-lg border border-[#23262D] p-4 space-y-2">
              <span className={`inline-block px-3 py-1 rounded font-bold text-[13px] ${verdictColor[review.verdict] || 'bg-zinc-700'}`}>
                {review.verdict === 'MOVE_TO_BE' ? '✅ MOVE TO BE' : review.verdict === 'HOLD_SL' ? '⏳ HOLD — DON’T MOVE TO BE YET' : review.verdict === 'CLOSE_PARTIAL_THEN_BE' ? '✂️ CLOSE PARTIAL, THEN BE' : review.verdict === 'CLOSE_NOW' ? '🚨 CLOSE NOW' : review.verdict}
              </span>
              <p className="text-[14px]">{review.reason}</p>
              {review.currentPriceSeen && <p className="text-[12px] text-zinc-400">Price Gemini saw: {review.currentPriceSeen} {review.distanceToTP1_pct != null && `• ${review.distanceToTP1_pct}% to TP1`}</p>}
              {review.action && <p className="text-[13px]"><b>Do this:</b> {review.action}</p>}
              {review.riskNote && <p className="text-[12px] text-amber-300/90">⚠️ {review.riskNote}</p>}
              {review.confidence != null && <p className="text-[11px] text-zinc-500">Confidence: {review.confidence}%</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
