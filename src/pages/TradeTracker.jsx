import { useEffect, useState, useRef } from 'react';
import { fetchHistory } from '../lib/api';
const API = import.meta.env.VITE_API_URL || '';
const LS_KEY = 'smc-tracker-manual-trades';

// SINGLE RULE FOR DIRECTION — same rule as App.jsx / Scanner.jsx / HistoryPage.jsx / backend
// Backend now sends side: BUY/SELL, but old trades / Gemini may still send Bullish/Bearish/BUY/SELL.
// Normalise ALL of them to LONG/SHORT. Never checks direction === 'Bearish' alone.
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
  const [manual, setManual] = useState({ symbol: 'BTCUSD', side: 'SELL', direction: 'SELL', entry: '56170', sl: '57150', tp1: '53500', tp2: '', status: 'CONFIRMED' });
  const pasteRef = useRef(null);

  const loadHistory = async () => {
    let backendTrades = [];
    try {
      const h = await fetchHistory();
      backendTrades = Array.isArray(h) ? h : (h?.trades || h?.data || h?.history || []);
    } catch {}
    // INTEGRATED: Merge backend + localStorage — so redeploy wiping Render disk doesn't wipe Tracker
    let local = [];
    try { local = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch {}
    const seen = new Set();
    const merged = [...backendTrades, ...local].filter(t => {
      const k = `${t.symbol}-${t.entry}-${t.sl}`;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    setHistory(merged);
  };

  useEffect(() => { loadHistory(); }, []);

  const saveManual = async () => {
    const side = signalSide(manual) === 'LONG' ? 'BUY' : 'SELL';
    const trade = { ...manual, side, direction: side, entry: Number(manual.entry), sl: Number(manual.sl), tp1: Number(manual.tp1), tp2: manual.tp2 ? Number(manual.tp2) : null, id: `${manual.symbol}-${manual.entry}-${Date.now()}`, timestamp: new Date().toISOString(), source: 'manual-telegram-restore' };
    // 1. Save to phone browser — survives Render redeploy
    const local = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    localStorage.setItem(LS_KEY, JSON.stringify([trade, ...local]));
    // 2. Try save to backend too (will be wiped on next redeploy, but try anyway)
    try { await fetch(`${API}/api/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(trade) }); } catch {}
    setShowManual(false);
    setSelected(trade);
    loadHistory();
  };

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
      const res = await fetch(`${API}/api/trade-review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trade: selected, imageBase64: image, question }) });
      setReview(await res.json());
    } catch { setReview({ verdict: 'ERROR', reason: 'Backend failed. Check Render logs.' }); }
    setLoading(false);
  };
  const verdictColor = { MOVE_TO_BE: 'bg-emerald-500 text-white', HOLD_SL: 'bg-amber-500 text-black', CLOSE_PARTIAL_THEN_BE: 'bg-blue-500 text-white', CLOSE_NOW: 'bg-rose-500 text-white' };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div>
          <h1 className="font-serif font-semibold tracking-tight text-[20px]">📋 Trade Tracker</h1>
          <p className="text-[13px] text-[#6B655A] mt-1">Click a trade → paste screenshot → ask Gemini if you should move to BE.</p>
        </div>
        <button onClick={() => setShowManual(!showManual)} className="px-4 py-2 rounded-full bg-[#1A1815] text-white text-[13px] font-semibold">+ Add Telegram Trade Manually</button>
      </div>

      {showManual && (
        <div className="card p-4 space-y-3">
          <p className="text-[13px] font-semibold">Restore a trade Telegram sent but History lost (after redeploy)</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {['symbol', 'direction', 'entry', 'sl', 'tp1', 'tp2'].map(k => (
              <label key={k} className="text-[12px] text-[#6B655A]">{k.toUpperCase()}
                <input value={manual[k]} onChange={e => setManual({ ...manual, [k]: e.target.value, side: e.target.value })} className="w-full mt-1 bg-white border border-[#E8E0D3] rounded-lg px-3 py-2 text-[13px] text-black outline-none" />
              </label>
            ))}
          </div>
          <button onClick={saveManual} className="w-full py-2.5 rounded-full bg-emerald-600 text-white font-bold text-[13px]">Save BTC Trade → Tracker</button>
          <p className="text-[11px] text-[#A8A094]">Prefilled with your BTC trade: SELL 56170 / SL 57150 / TP1 53500. Edit if needed, then Save.</p>
        </div>
      )}

      <div className="grid gap-2">
        {history.length === 0 && <p className="text-[#6B655A] text-[13px] card p-4">No trades yet. Tap “+ Add Telegram Trade Manually” to restore the BTC one.</p>}
        {history.map((t, i) => {
          const key = t.id || `${t.symbol}-${t.entry}-${i}`;
          const active = selected && (selected.id === t.id || (selected.symbol === t.symbol && String(selected.entry) === String(t.entry)));
          return (
            <button key={key} onClick={() => { setSelected(t); setReview(null); setImage(null); }} className={`text-left p-3 rounded-xl border flex flex-wrap gap-3 items-center ${active ? 'border-[#1A1815] bg-white border-2' : 'border-[#E8E0D3] bg-white'}`}>
              <span className="font-bold">{t.symbol}</span>
              <span className={`text-[12px] px-2 py-0.5 rounded-full ${signalSide(t) === 'SHORT' ? 'bg-[#8E3B3B]/10 text-[#8E3B3B]' : 'bg-[#5A7A5A]/10 text-[#5A7A5A]'}`}>{signalSide(t)}</span>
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
          <h2 className="font-bold">{selected.symbol} {signalSide(selected)} @ {selected.entry} <span className="text-[#6B655A] text-[13px] font-normal">— SL {selected.sl} • TP1 {selected.tp1} • TP2 {selected.tp2}</span></h2>
          <div ref={pasteRef} onPaste={handlePaste} tabIndex={0} onClick={() => pasteRef.current?.focus()} className="border-2 border-dashed border-[#E8E0D3] rounded-xl p-6 text-center cursor-pointer outline-none focus:border-[#1A1815]">
            {image ? <img src={image} alt="trade screenshot" className="max-h-[320px] mx-auto rounded" /> : <div><p className="text-[14px]">📸 Click here then press <b>Ctrl+V</b> to paste your broker screenshot</p><p className="text-[12px] text-[#6B655A] mt-1">Screenshot from Binance — showing price + floating P/L</p></div>}
          </div>
          <div className="flex gap-2">
            <label className="text-[12px] px-3 py-2 rounded-full bg-[#FAF7F2] border border-[#E8E0D3] cursor-pointer">Or upload image<input type="file" accept="image/*" onChange={handleFile} className="hidden" /></label>
            {image && <button onClick={() => setImage(null)} className="text-[12px] px-3 py-2 rounded-full bg-[#FAF7F2] border border-[#E8E0D3]">Remove</button>}
          </div>
          <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={2} className="w-full bg-white border border-[#E8E0D3] rounded-xl p-3 text-[13px] outline-none" />
          <button onClick={askGemini} disabled={!image || loading} className="w-full py-3 rounded-full bg-[#1A1815] text-white font-bold disabled:opacity-50">{loading ? 'Gemini is looking at your screenshot…' : '👁 Ask Gemini — Should I move to BE?'}</button>
          {review && (
            <div className="rounded-xl border border-[#E8E0D3] p-4 space-y-2 bg-[#FAF7F2]/60">
              <span className={`inline-block px-3 py-1 rounded-full font-bold text-[13px] ${verdictColor[review.verdict] || 'bg-[#1A1815] text-white'}`}>{review.verdict === 'MOVE_TO_BE' ? '✅ MOVE TO BE' : review.verdict === 'HOLD_SL' ? '⏳ HOLD — DON’T MOVE TO BE YET' : review.verdict === 'CLOSE_PARTIAL_THEN_BE' ? '✂️ CLOSE PARTIAL, THEN BE' : review.verdict === 'CLOSE_NOW' ? '🚨 CLOSE NOW' : review.verdict}</span>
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
