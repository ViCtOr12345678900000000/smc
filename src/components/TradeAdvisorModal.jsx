import { useState } from 'react';
import { askTradeAdvisor } from '../lib/api';

// Shrinks a screenshot before upload so phone photos stay small.
async function imageToBase64(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const max = 1400;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split('base64,')[1];
  } finally { URL.revokeObjectURL(url); }
}

export default function TradeAdvisorModal({ trade, onClose }) {
  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [thread, setThread] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async () => {
    const question = message.trim();
    if (busy || (!question && !files.length)) return;
    setBusy(true); setError('');
    try {
      const images = await Promise.all(files.map(imageToBase64));
      const history = thread.map(m => ({ role: m.role, text: m.text }));
      const answer = await askTradeAdvisor({ trade, images, message: question, history, currentPrice: currentPrice || null });
      setThread(t => [...t, { role: 'user', text: question || '(screenshot only)' }, { role: 'model', text: answer }]);
      setMessage('');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-[var(--smc-surface)] shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div><p className="text-[13px] font-extrabold text-slate-900">Ask Gemini: {trade.symbol} {trade.side || trade.direction}</p><p className="text-[11px] text-slate-500">Entry {trade.entry} · SL {trade.sl} · TP1 {trade.tp1}</p></div>
          <button type="button" onClick={onClose} className="text-[18px] text-slate-500">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto space-y-3 p-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Screenshots (up to 2)</p>
            <input type="file" accept="image/*" multiple onChange={e => setFiles(Array.from(e.target.files || []).slice(0, 2))} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12px] font-semibold text-slate-900 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-[12px] file:font-bold file:text-slate-700" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Current price (optional)</p>
            <input value={currentPrice} onChange={e => setCurrentPrice(e.target.value)} inputMode="decimal" placeholder="e.g. 3120.50" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] font-semibold text-slate-900 placeholder:font-medium placeholder:text-slate-400 outline-none focus:border-blue-500" />
          </div>
          {thread.map((m, i) => (
            <div key={i} className={`rounded-xl px-3 py-2 text-[13px] whitespace-pre-wrap ${m.role === 'user' ? 'bg-slate-900 text-white ml-8' : 'bg-[var(--smc-subtle)] text-slate-800 mr-8'}`}>{m.text}</div>
          ))}
          {busy && <p className="text-[12px] text-slate-500">Gemini is reading your trade…</p>}
          {error && <p className="text-[12px] text-rose-700">{error}</p>}
        </div>
        <div className="border-t border-slate-100 p-3 flex gap-2">
          <input value={message} onChange={e => setMessage(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') send(); }} placeholder="Ask Gemini anything about this trade" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] font-semibold text-slate-900 placeholder:font-medium placeholder:text-slate-400 outline-none focus:border-blue-500" />
          <button type="button" onClick={send} disabled={busy} className="smc-btn-blue rounded-lg bg-blue-600 px-4 text-[12px] font-extrabold text-white disabled:opacity-50">Send</button>
        </div>
      </div>
    </div>
  );
}
