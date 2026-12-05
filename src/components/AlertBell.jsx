import { useEffect, useState, useRef } from 'react';
import { Bell } from 'lucide-react';
import { WS_URL, fetchTestSetup } from '../lib/api';

// INTEGRATED AlertBell — Allow ALL alerts: TESTING + CONFIRMED + INVALIDATED
// Own WS connection (not connectLivePrices) because connectLivePrices filters to CONFIRMED only.
// Backend alerts.js already gates by Settings: alertOnTesting / alertOnConfirmed / alertOnInvalidated.
// This bell NEVER filters by status. It only dedupes same zone + same alertType.
// Sample button uses SAME endpoint + SAME payload as Settings page: POST /api/settings/sample-setup with token + chatId.
function alertKey(a) {
  return `${a.symbol}-${a.alertType || a.status || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}`;
}
function statusOf(a) {
  return String(a.validatedStatus || a.status || '').toUpperCase();
}
function alertTone(alertType, status) {
  if (status === 'INVALIDATED') return 'text-[#8E3B3B]';
  if (status === 'CONFIRMED' || alertType === 'BUY SIGNAL' || alertType?.includes('BULLISH')) return 'text-[#5A7A5A]';
  if (alertType === 'SELL SIGNAL' || alertType?.includes('BEARISH')) return 'text-[#8E3B3B]';
  if (status === 'TESTING') return 'text-[#A98A4A]';
  if (alertType === 'ZONE APPROACHING' || alertType === 'ZONE TESTED') return 'text-[#A98A4A]';
  return 'text-zinc-500';
}
function statusBadge(status) {
  if (status === 'CONFIRMED') return { label: '✅ CONFIRMED — ENTER', cls: 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20' };
  if (status === 'TESTING') return { label: '👀 TESTING — DO NOT ENTER YET', cls: 'bg-[#C6A664]/15 text-[#A98A4A] border-[#C6A664]/30' };
  if (status === 'INVALIDATED') return { label: '⛔ INVALIDATED — DO NOT ENTER', cls: 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20' };
  return { label: status || 'ALERT', cls: 'bg-[#FAF7F2] text-[#6B655A] border-[#E8E0D3]' };
}
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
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
          // ALLOW ALL: TESTING / CONFIRMED / INVALIDATED all pass. No status filter.
          const key = alertKey(m);
          if (seenRef.current.has(key)) return;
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
      // SAME as Settings page: pass token + chatId from smc-settings-v1
      const local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}');
      const d = await fetchTestSetup(local.telegramBotToken, local.telegramChatId);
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
            <p className="p-4 text-[12px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes zone / status — TESTING → CONFIRMED → INVALIDATED. Controlled by Settings → Alerts.</p>
          ) : alerts.map((a, i) => {
            const status = statusOf(a);
            const badge = statusBadge(status);
            return (
              <div key={`${alertKey(a)}-${i}`} className="p-3 border-b border-[#FAF7F2]">
                <p className={`text-[12px] font-semibold ${alertTone(a.alertType, status)}`}>
                  {a.symbol} → {a.alertType || a.status}
                </p>
                <span className={`inline-block mt-1.5 px-2 py-0.5 text-[10px] font-semibold border rounded-full ${badge.cls}`}>{badge.label}</span>
                <p className="text-[11px] text-zinc-600 mt-1.5 whitespace-pre-wrap">{a.alertReason || a.message}</p>
                {a.activeZone && <p className="text-[11px] text-zinc-500 mt-0.5">Zone: {a.activeZone.name}{a.signalType ? ` • ${a.signalType}` : ''}</p>}
                {(a.entry != null || a.score20 != null || a.probability != null) && (
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {a.score20 != null ? `Score: ${a.score20}/20` : ''}{a.probability != null ? ` • Prob: ${a.probability}%` : ''}{a.rr != null ? ` • RR: ${a.rr}R` : ''}
                    {a.entry != null ? ` • Entry: ${fmt(a.symbol, a.entry)}` : ''}{a.sl != null ? ` • SL: ${fmt(a.symbol, a.sl)}` : ''}{a.tp1 != null ? ` • TP1: ${fmt(a.symbol, a.tp1)}` : ''}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 mt-1">{new Date(a.time).toLocaleString()}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
