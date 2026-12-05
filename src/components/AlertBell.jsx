import { useEffect, useState, useRef } from 'react';
import { Bell, X, CheckCheck } from 'lucide-react';
import { WS_URL, fetchTestSetup } from '../lib/api';

// INTEGRATED AlertBell — GLOBAL: ALL instruments, ALL statuses
// Kept: own WS, dedupe by alertKey, alertTone/statusBadge, Send Sample Setup via fetchTestSetup(token, chatId)
// Fixed: no symbol filter, no wipe on instrument switch, toast for other instruments, click -> jump, prev->new status
function alertKey(a) {
  return `${a.symbol}-${a.alertType || a.status || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}-${a.newStatus || ''}`;
}
function statusOf(a) {
  return String(a.newStatus || a.validatedStatus || a.status || '').toUpperCase();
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
function timeAgo(t) {
  if (!t) return '';
  const d = Date.now() - new Date(t).getTime();
  if (d < 60000) return 'just now';
  if (d < 3600000) return `${Math.floor(d/60000)}m ago`;
  if (d < 86400000) return `${Math.floor(d/3600000)}h ago`;
  return `${Math.floor(d/86400000)}d ago`;
}

export default function AlertBell({ symbol, onOpenSignal }) {
  const [alerts, setAlerts] = useState([]);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState('ALL');
  const [toast, setToast] = useState(null);
  const seenRef = useRef(new Set());
  const toastTimer = useRef(null);

  const showToast = (a) => {
    setToast(a);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 8000);
    if (statusOf(a) === 'CONFIRMED' || statusOf(a) === 'INVALIDATED') {
      try { new Audio('/alert.mp3').play().catch(() => {}); } catch {}
    }
  };

  const addAlert = (m) => {
    // ALLOW ALL: TESTING / CONFIRMED / INVALIDATED all pass. No status filter.
    // GLOBAL: no symbol filter — you get BTCUSD alerts even if you're on EURUSD
    const key = alertKey(m);
    if (seenRef.current.has(key)) return;
    seenRef.current.add(key);
    if (seenRef.current.size > 200) seenRef.current.delete([...seenRef.current][0]);
    const item = { ...m, time: m.time || Date.now(), id: m.id || key + '-' + Date.now() };
    setAlerts(prev => [item, ...prev].slice(0, 50));
    setUnread(u => u + 1);
    showToast(item);
  };

  // Load history once — so bell isn't empty after refresh
  useEffect(() => {
    fetch('/api/alerts/history').then(r => r.json()).then(j => {
      const list = Array.isArray(j) ? j : (j?.data || []);
      list.forEach(a => seenRef.current.add(alertKey(a)));
      setAlerts(list.slice(0, 50));
    }).catch(() => {});
  }, []);

  // Listen for alerts dispatched from App.jsx (connectLivePrices) too
  useEffect(() => {
    const h = (e) => { if (e.detail) addAlert(e.detail); };
    window.addEventListener('smc-global-alert', h);
    return () => window.removeEventListener('smc-global-alert', h);
  }, []);

  // Own WS — run ONCE, not on symbol change. That's the wipe bug fix.
  useEffect(() => {
    let ws;
    let retry;
    const connect = () => {
      try {
        ws = new WebSocket(`${WS_URL}/ws`);
        ws.onopen = () => {
          // Subscribe to ALL — backend now broadcasts alerts globally anyway
          ws.send(JSON.stringify({ type: 'subscribe', symbol: symbol || 'XAUUSD' }));
        };
        ws.onmessage = (e) => {
          let m;
          try { m = JSON.parse(e.data); } catch { return; }
          if (m.type !== 'alert') return;
          // REMOVED: if (m.symbol !== symbol) return; — global now
          addAlert(m);
        };
        ws.onclose = () => { retry = setTimeout(connect, 5000); };
        ws.onerror = () => { try { ws.close(); } catch {} };
      } catch {}
    };
    connect();
    return () => { clearTimeout(retry); try { ws?.close(); } catch {} };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendSample = async () => {
    setSending(true);
    try {
      // SAME as Settings page: pass token + chatId from smc-settings-v1
      const local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}');
      const d = await fetchTestSetup(local.telegramBotToken, local.telegramChatId);
      alert(d.ok ? 'Sample sent! Check Telegram' : 'Failed: ' + (d.message || d.error || 'unknown'));
      // Also show sample in bell + toast so you can test the link
      if (d?.alert || d?.data) addAlert({ ...(d.alert || d.data), prevStatus: 'TESTING', newStatus: 'CONFIRMED', isSample: true });
    } catch (e) { alert('Failed: ' + e.message); }
    finally { setSending(false); }
  };

  const openAlert = (a) => {
    setOpen(false);
    setUnread(0);
    setToast(null);
    if (onOpenSignal) onOpenSignal(a);
    else window.dispatchEvent(new CustomEvent('smc-open-signal', { detail: a }));
  };

  const filtered = filter === 'ALL' ? alerts : alerts.filter(a => a.symbol === filter);
  const symbols = ['ALL', ...new Set(alerts.map(a => a.symbol).filter(Boolean))];

  return (
    <>
      <div className="relative">
        <button onClick={() => { setOpen(!open); if (!open) setUnread(0); }} className="relative p-1" aria-label="Alerts">
          <Bell size={18} className="text-zinc-400" />
          {unread > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-rose-500 text-white text-[10px] rounded-full flex items-center justify-center">{unread > 9 ? '9+' : unread}</span>}
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="absolute right-0 top-8 w-[360px] max-w-[92vw] bg-white border border-[#E8E0D3] rounded-xl shadow-xl z-50 max-h-[480px] overflow-auto">
              <div className="p-3 border-b border-[#E8E0D3] flex items-center justify-between">
                <p className="text-[12px] font-semibold">Alerts — Gemini • All instruments</p>
                {alerts.length > 0 && <button onClick={() => { setAlerts([]); seenRef.current.clear(); setUnread(0); }} className="text-[11px] text-[#A8A094] font-semibold flex items-center gap-1"><CheckCheck size={12} /> Clear</button>}
              </div>
              <button onClick={sendSample} disabled={sending} className="w-full px-3 py-2 bg-[#1A1815] hover:bg-black disabled:opacity-50 text-white text-[12px] font-medium">
                {sending ? 'Sending...' : 'Send Sample Setup'}
              </button>
              {/* Filter by instrument INSIDE bell — default is ALL */}
              <div className="flex gap-1 flex-wrap p-2 border-b border-[#E8E0D3]">
                {symbols.map(s => (
                  <button key={s} onClick={() => setFilter(s)} className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${filter === s ? 'bg-[#1A1815] text-white' : 'bg-[#FAF7F2] text-[#6B655A]'}`}>{s}</button>
                ))}
              </div>
              {filtered.length === 0 ? (
                <p className="p-4 text-[12px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes zone / status — TESTING → CONFIRMED → INVALIDATED — on ANY instrument. Controlled by Settings → Alerts.</p>
              ) : filtered.map((a, i) => {
                const status = statusOf(a);
                const badge = statusBadge(status);
                return (
                  <button key={`${alertKey(a)}-${i}`} onClick={() => openAlert(a)} className="w-full text-left p-3 border-b border-[#FAF7F2] hover:bg-[#FAF7F2] block">
                    <p className={`text-[12px] font-semibold ${alertTone(a.alertType, status)}`}>
                      {a.symbol} → {a.alertType || a.status}
                      {a.prevStatus && a.newStatus && <span className="text-zinc-500 font-normal"> • {a.prevStatus} → {a.newStatus}</span>}
                    </p>
                    <span className={`inline-block mt-1.5 px-2 py-0.5 text-[10px] font-semibold border rounded-full ${badge.cls}`}>{badge.label}</span>
                    <p className="text-[11px] text-zinc-600 mt-1.5 whitespace-pre-wrap">{a.alertReason || a.aiExplanation || a.reason || a.message}</p>
                    {a.activeZone && <p className="text-[11px] text-zinc-500 mt-0.5">Zone: {a.activeZone.name}{a.signalType ? ` • ${a.signalType}` : ''}</p>}
                    {(a.entry != null || a.score20 != null || a.probability != null) && (
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        {a.score20 != null ? `Score: ${a.score20}/20` : ''}{a.probability != null ? ` • Prob: ${a.probability}%` : ''}{a.rr != null ? ` • RR: ${a.rr}R` : ''}
                        {a.entry != null ? ` • Entry: ${fmt(a.symbol, a.entry)}` : ''}{a.sl != null ? ` • SL: ${fmt(a.symbol, a.sl)}` : ''}{a.tp1 != null ? ` • TP1: ${fmt(a.symbol, a.tp1)}` : ''}
                      </p>
                    )}
                    <p className="text-[10px] text-zinc-400 mt-1">{timeAgo(a.time)} • {new Date(a.time).toLocaleString()} • Tap to view →</p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* TOAST — shows even if you're on another instrument */}
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 right-3 sm:right-6 z-[60] w-[330px] max-w-[92vw] bg-[#1A1815] text-white rounded-2xl shadow-2xl p-4">
          <div className="flex justify-between gap-2">
            <p className="font-serif font-semibold text-[14px]">{toast.symbol} is now {statusOf(toast)}{toast.prevStatus ? ` (${toast.prevStatus} → ${statusOf(toast)})` : ''}</p>
            <button onClick={() => setToast(null)} className="text-white/70"><X size={16} /></button>
          </div>
          <p className="text-[12px] text-white/80 mt-1">{toast.side || toast.direction || ''} • {toast.score20 ? `${toast.score20}/20` : ''} {toast.alertType || ''}</p>
          <p className="text-[12px] text-white/70 mt-1 line-clamp-2">{toast.alertReason || toast.aiExplanation || toast.reason || ''}</p>
          <div className="flex gap-2 mt-3">
            <button onClick={() => { const t = toast; setToast(null); openAlert(t); }} className="flex-1 py-2 rounded-full bg-white text-[#1A1815] text-[12px] font-semibold">View</button>
            <button onClick={() => setToast(null)} className="flex-1 py-2 rounded-full border border-white/30 text-[12px] font-semibold">Dismiss</button>
          </div>
        </div>
      )}
    </>
  );
}