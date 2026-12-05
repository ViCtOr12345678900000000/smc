import { useEffect, useState, useRef, useMemo } from 'react';
import { Bell, X, CheckCheck } from 'lucide-react';
import { WS_URL, fetchTestSetup } from '../lib/api';

function alertKey(a) {
  return `${a.symbol}-${a.alertType || a.status || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}-${a.newStatus || ''}`;
}
function statusOf(a) { return String(a.newStatus || a.validatedStatus || a.status || '').toUpperCase(); }
function alertTone(alertType, status) {
  if (status === 'INVALIDATED') return 'text-rose-600';
  if (status === 'CONFIRMED' || alertType === 'BUY SIGNAL' || alertType?.includes('BULLISH')) return 'text-emerald-600';
  if (alertType === 'SELL SIGNAL' || alertType?.includes('BEARISH')) return 'text-rose-600';
  if (status === 'TESTING') return 'text-[#A68A2E]';
  if (alertType === 'ZONE APPROACHING' || alertType === 'ZONE TESTED') return 'text-[#A68A2E]';
  return 'text-zinc-500';
}
function statusBadge(status) {
  if (status === 'CONFIRMED') return { label: '✅ CONFIRMED — ENTER', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  if (status === 'TESTING') return { label: '👀 TESTING — DO NOT ENTER YET', cls: 'bg-[#FEF9E7] text-[#8A6D1B] border-[#F3D97A]/60' };
  if (status === 'INVALIDATED') return { label: '⛔ INVALIDATED — DO NOT ENTER', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  return { label: status || 'ALERT', cls: 'bg-violet-50 text-violet-700 border-violet-200' };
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
// Live = what Bell shows. Engine proposals never alert.
function isRealGemini(r) {
  return !r?.isGeminiPending && r?.source !== 'engine-hybrid + gemini-pending' && r?.zoneSource !== 'ENGINE-PROPOSAL';
}

export default function AlertBell({ symbol, scannerRows = [], liveData = null, onOpenSignal }) {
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
    const key = alertKey(m);
    if (seenRef.current.has(key)) return;
    seenRef.current.add(key);
    if (seenRef.current.size > 200) seenRef.current.delete([...seenRef.current][0]);
    const item = { ...m, time: m.time || Date.now(), id: m.id || key + '-' + Date.now() };
    setAlerts(prev => [item, ...prev].slice(0, 50));
    setUnread(u => u + 1);
    showToast(item);
  };
  useEffect(() => {
    fetch('/api/alerts/history').then(r => r.json()).then(j => {
      const list = Array.isArray(j) ? j : (j?.data || []);
      list.forEach(a => seenRef.current.add(alertKey(a)));
      setAlerts(list.slice(0, 50));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    const h = (e) => { if (e.detail) addAlert(e.detail); };
    window.addEventListener('smc-global-alert', h);
    return () => window.removeEventListener('smc-global-alert', h);
  }, []);
  // NEW: Live background scan -> Bell. This is the fix for "TESTING/CONFIRMED happening in background but not coming in site alert".
  // scannerRows is updated by App.jsx every 5 mins for ALL 6 instruments, not just the open one.
  // We convert each TESTING / CONFIRMED row into the SAME alert shape the WebSocket uses, so dedupe + toast + badges all work.
  // We track prev status per symbol so we only alert on CHANGE (WAITING -> TESTING -> CONFIRMED -> INVALIDATED), not every poll.
  const prevLiveStatus = useRef({});
  useEffect(() => {
    if (!scannerRows?.length) return;
    for (const r of scannerRows) {
      if (!r?.symbol || !isRealGemini(r)) continue;
      const st = String(r.validatedStatus || r.status || '').toUpperCase();
      if (!['TESTING', 'CONFIRMED', 'INVALIDATED'].includes(st)) continue;
      // Only alert when status actually changed for this symbol
      if (prevLiveStatus.current[r.symbol] === st) continue;
      const prev = prevLiveStatus.current[r.symbol];
      prevLiveStatus.current[r.symbol] = st;
      if (!prev) {
        // First time we see this symbol in this session — don't spam old rows, only alert if it's CONFIRMED
        if (st !== 'CONFIRMED') continue;
      }
      addAlert({
        symbol: r.symbol,
        alertType: st === 'CONFIRMED' ? 'BUY SIGNAL' : st === 'INVALIDATED' ? 'INVALIDATED' : 'ZONE TESTED',
        status: st,
        validatedStatus: st,
        prevStatus: prev || 'WAITING',
        newStatus: st,
        alertReason: r.aiExplanation || r.explanation || r.reasoningFor || r.reason || '',
        aiExplanation: r.aiExplanation || r.explanation || '',
        reason: r.reason || r.aiExplanation || '',
        side: r.side || r.direction,
        direction: r.direction || r.side,
        entry: r.entry, sl: r.sl, tp1: r.tp1, tp2: r.tp2, rr: r.rr,
        score20: r.score20 ?? r.score?.total ?? null,
        activeZone: r.activeZone || null,
        signalType: r.signalType || null,
        time: Date.now(),
        source: 'live-scanner',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerRows]);
  useEffect(() => {
    let ws; let retry;
    const connect = () => {
      try {
        ws = new WebSocket(`${WS_URL}/ws`);
        ws.onopen = () => { ws.send(JSON.stringify({ type: 'subscribe', symbol: symbol || 'XAUUSD' })); };
        ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.type !== 'alert') return; addAlert(m); };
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
      const local = JSON.parse(localStorage.getItem('smc-settings-v1') || '{}');
      const d = await fetchTestSetup(local.telegramBotToken, local.telegramChatId);
      alert(d.ok ? 'Sample sent! Check Telegram' : 'Failed: ' + (d.message || d.error || 'unknown'));
      if (d?.alert || d?.data) addAlert({ ...(d.alert || d.data), prevStatus: 'TESTING', newStatus: 'CONFIRMED', isSample: true });
    } catch (e) { alert('Failed: ' + e.message); }
    finally { setSending(false); }
  };
  const openAlert = (a) => {
    setOpen(false); setUnread(0); setToast(null);
    if (onOpenSignal) onOpenSignal(a);
    else window.dispatchEvent(new CustomEvent('smc-open-signal', { detail: a }));
  };
  const filtered = filter === 'ALL' ? alerts : alerts.filter(a => a.symbol === filter);
  const symbols = ['ALL', ...new Set(alerts.map(a => a.symbol).filter(Boolean))];

  return (
    <>
      <div className="relative">
        <button onClick={() => { setOpen(!open); if (!open) setUnread(0); }} className="relative w-10 h-10 flex items-center justify-center rounded-full bg-white border border-[#EDE6D6] shadow-[0_2px_10px_rgba(201,162,39,0.12)] hover:border-[#C9A227]/40 transition" aria-label="Alerts">
          <Bell size={18} className="text-[#1A1815]" />
          {unread > 0 && <span className="absolute -top-0.5 -right-0.5 w-[18px] h-[18px] bg-gradient-to-br from-[#C9A227] to-[#E7C95C] text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow">{unread > 9 ? '9+' : unread}</span>}
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="absolute right-0 top-11 w-[370px] max-w-[92vw] bg-white border border-[#EDE6D6] rounded-[20px] shadow-[0_20px_60px_rgba(0,0,0,0.14)] z-50 max-h-[500px] overflow-auto">
              <div className="p-4 border-b border-[#F3EEE2] flex items-center justify-between sticky top-0 bg-white z-10">
                <p className="text-[13px] font-bold tracking-tight">Alerts <span className="ml-1 px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold">GEMINI • ALL</span></p>
                {alerts.length > 0 && <button onClick={() => { setAlerts([]); seenRef.current.clear(); setUnread(0); }} className="text-[11px] text-zinc-400 font-semibold flex items-center gap-1 hover:text-zinc-700"><CheckCheck size={13} /> Clear</button>}
              </div>
              <div className="p-3">
                <button onClick={sendSample} disabled={sending} className="w-full px-3 py-2.5 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] hover:brightness-[1.03] disabled:opacity-50 text-white text-[12px] font-bold shadow-[0_4px_16px_rgba(201,162,39,0.35)] transition">
                  {sending ? 'Sending...' : '✨ Send Sample Setup'}
                </button>
              </div>
              <div className="flex gap-1.5 flex-wrap px-3 pb-2">
                {symbols.map(s => (
                  <button key={s} onClick={() => setFilter(s)} className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition ${filter === s ? 'bg-[#1A1815] text-white shadow' : 'bg-[#FBF9F6] text-zinc-500 border border-[#EDE6D6] hover:text-black'}`}>{s}</button>
                ))}
              </div>
              {filtered.length === 0 ? (
                <div className="p-4">
                  <p className="text-[12px] text-zinc-500 leading-relaxed">No alerts yet. Alerts appear when Gemini changes status — TESTING → CONFIRMED → INVALIDATED — on ANY instrument.</p>
                  {liveData && (
                    <div className="mt-3 p-3 bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl">
                      <p className="text-[12px] font-bold text-[#1A1815]">Live — still scanning</p>
                      <p className="text-[11.5px] text-zinc-600 mt-1 leading-relaxed">{liveData.reason || liveData.aiExplanation || 'Gemini scans the chart image + candles every cycle. Engine is hints only — it cannot CONFIRM.'}</p>
                      {liveData?.missingConditions?.length > 0 && <p className="text-[11px] text-zinc-400 mt-1.5">Missing: {liveData.missingConditions.slice(0, 2).join(' • ')}</p>}
                      <p className="text-[11px] text-zinc-400 mt-1.5 tabular">Status: {liveData.status || '—'} • Score: {liveData.score20 ?? liveData.score?.total ?? '—'}/20 • {liveData.finalDecision || ''}</p>
                    </div>
                  )}
                </div>
              ) : filtered.map((a, i) => {
                const status = statusOf(a);
                const badge = statusBadge(status);
                return (
                  <button key={`${alertKey(a)}-${i}`} onClick={() => openAlert(a)} className="w-full text-left p-3.5 mx-2 mb-1.5 w-[calc(100%-16px)] rounded-2xl border border-transparent hover:bg-[#FBF9F6] hover:border-[#EDE6D6] block transition">
                    <p className={`text-[12.5px] font-bold ${alertTone(a.alertType, status)}`}>
                      {a.symbol} → {a.alertType || a.status}
                      {a.prevStatus && a.newStatus && <span className="text-zinc-400 font-medium"> • {a.prevStatus} → {a.newStatus}</span>}
                    </p>
                    <span className={`inline-block mt-2 px-2.5 py-1 text-[10px] font-bold border rounded-full ${badge.cls}`}>{badge.label}</span>
                    <p className="text-[11.5px] text-zinc-600 mt-2 leading-relaxed whitespace-pre-wrap line-clamp-2">{a.alertReason || a.aiExplanation || a.reason || a.message}</p>
                    {a.activeZone && <p className="text-[11px] text-sky-600 mt-1 font-medium">Zone: {a.activeZone.name}{a.signalType ? ` • ${a.signalType}` : ''}</p>}
                    {(a.entry != null || a.score20 != null || a.probability != null) && (
                      <p className="text-[11px] text-zinc-500 mt-1">
                        {a.score20 != null ? `Score: ${a.score20}/20` : ''}{a.probability != null ? ` • Prob: ${a.probability}%` : ''}{a.rr != null ? ` • RR: ${a.rr}R` : ''}
                        {a.entry != null ? ` • Entry: ${fmt(a.symbol, a.entry)}` : ''}{a.sl != null ? ` • SL: ${fmt(a.symbol, a.sl)}` : ''}{a.tp1 != null ? ` • TP1: ${fmt(a.symbol, a.tp1)}` : ''}
                      </p>
                    )}
                    <p className="text-[10px] text-zinc-400 mt-1.5">{timeAgo(a.time)} • {new Date(a.time).toLocaleString()} • Tap to view →</p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 right-3 sm:right-6 z-[60] w-[340px] max-w-[92vw] bg-white border border-[#EDE6D6] rounded-[20px] shadow-[0_20px_50px_rgba(0,0,0,0.18)] p-4 overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
          <div className="flex justify-between gap-2">
            <p className="font-bold text-[14px] text-[#1A1815]">{toast.symbol} is now {statusOf(toast)}{toast.prevStatus ? ` (${toast.prevStatus} → ${statusOf(toast)})` : ''}</p>
            <button onClick={() => setToast(null)} className="text-zinc-400 hover:text-black"><X size={16} /></button>
          </div>
          <p className="text-[12px] text-zinc-500 mt-1">{toast.side || toast.direction || ''} • {toast.score20 ? `${toast.score20}/20` : ''} {toast.alertType || ''}</p>
          <p className="text-[12px] text-zinc-600 mt-1.5 line-clamp-2 leading-relaxed">{toast.alertReason || toast.aiExplanation || toast.reason || ''}</p>
          <div className="flex gap-2 mt-3">
            <button onClick={() => { const t = toast; setToast(null); openAlert(t); }} className="flex-1 py-2.5 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12px] font-bold shadow">View</button>
            <button onClick={() => setToast(null)} className="flex-1 py-2.5 rounded-full border border-[#EDE6D6] text-[12px] font-bold">Dismiss</button>
          </div>
        </div>
      )}
    </>
  );
}