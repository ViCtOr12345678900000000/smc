import { useEffect, useState, useRef } from 'react';
import { Bell } from 'lucide-react';
import { WS_URL, fetchTestSetup } from '../lib/api';

// INTEGRATED: Gemini-first bell.
// Expects from backend: { type:'alert', symbol, validatedStatus, alertType, alertReason, activeZone, signalType, score20, time }
// Never uses engine status. Same zone + same alertType = same alert, deduped.
function alertKey(a) {
  return `${a.symbol}-${a.alertType || a.status || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}`;
}
function alertTone(alertType) {
  if (alertType === 'BUY SIGNAL' || alertType?.includes('BULLISH')) return 'text-[#5A7A5A]';
  if (alertType === 'SELL SIGNAL' || alertType?.includes('BEARISH')) return 'text-[#8E3B3B]';
  if (alertType === 'ZONE INVALIDATED') return 'text-[#8E3B3B]';
  if (alertType === 'ZONE APPROACHING' || alertType === 'ZONE TESTED') return 'text-[#A98A4A]';
  return 'text-zinc-500';
}

export default function AlertBell({ symbol }) {
  const [alerts, setAlerts] = useState([]);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const seenRef = useRef(new Set());

  useEffect(() => {
    seenRef.current = new Set();
    setAlerts([]);
    let ws;
    let retry;
    const connect = () => {
      try {
        ws = new WebSocket(`${WS_URL}/ws`);
        ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe', symbol }));
        ws.onmessage = (e) => {
          let m;
          try { m = JSON.parse(e.data); } catch { return; }
          if (m.type !== 'alert') return;
          if (m.symbol && m.symbol !== symbol) return;
          const key = alertKey(m);
          if (seenRef.current.has(key)) return; // no repeat spam for same zone event
          seenRef.current.add(key);
          if (seenRef.current.size > 100) seenRef.current.delete([...seenRef.current][0]);
          setAlerts(prev => [{ ...m, time: m.time || Date.now() }, ...prev].slice(0, 20));
        };
        ws.onclose = () => { retry = setTimeout(connect, 5000); };
        ws.onerror = () => { try { ws.close(); } catch {} };
      } catch {}
    };
    connect();
    return () => { clearTimeout(retry); try { ws?.close(); } catch {} };
  }, [symbol]);

  const sendSample = async () => {
    setSending(true);
    try {
      const d = await fetchTestSetup();
      alert(d.ok ? 'Sample sent! Check Telegram' : 'Failed: ' + (d.message || d.error || 'unknown'));
    } catch (e) { alert('Failed: ' + e.message); }
    finally { setSending(false); }
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="relative p-1" aria-label="Alerts">
        <Bell size={18} className="text-zinc-400" />
        {alerts.length > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-rose-500 text-white text-[10px] rounded-full flex items-center justify-center">{alerts.length > 9 ? '9+' : alerts.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-8 w-[340px] bg-white border border-[#E8E0D3] rounded-xl shadow-xl z-50 max-h-[400px] overflow-auto">
          <div className="p-3 border-b border-[#E8E0D3] flex items-center justify-between">
            <p className="text-[12px] font-semibold">Alerts — Gemini • {symbol}</p>
            {alerts.length > 0 && <button onClick={() => { setAlerts([]); seenRef.current.clear(); }} className="text-[11px] text-[#A8A094] font-semibold">Clear</button>}
          </div>
          <button onClick={sendSample} disabled={sending} className="w-full px-3 py-2 bg-[#1A1815] hover:bg-black disabled:opacity-50 text-white text-[12px] font-medium">
            {sending ? 'Sending...' : 'Send Sample Setup'}
          </button>
          {alerts.length === 0 ? (
            <p className="p-4 text-[12px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes zone / status — e.g. ZONE APPROACHING → ZONE TESTED → BULLISH REJECTION → BUY SIGNAL.</p>
          ) : alerts.map((a, i) => (
            <div key={`${alertKey(a)}-${i}`} className="p-3 border-b border-[#FAF7F2]">
              <p className={`text-[12px] font-semibold ${alertTone(a.alertType)}`}>
                {a.symbol} → {a.alertType || a.status}
                {a.validatedStatus && a.alertType !== a.validatedStatus ? <span className="text-zinc-500 font-normal"> • {a.validatedStatus}</span> : ''}
              </p>
              <p className="text-[11px] text-zinc-600 mt-1 whitespace-pre-wrap">{a.alertReason || a.message}</p>
              {a.activeZone && <p className="text-[11px] text-zinc-500 mt-0.5">Zone: {a.activeZone.name}{a.signalType ? ` • ${a.signalType}` : ''}</p>}
              {a.score20 != null && <p className="text-[11px] text-zinc-500">Score: {a.score20}/20</p>}
              <p className="text-[10px] text-zinc-400 mt-1">{new Date(a.time).toLocaleString()}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}