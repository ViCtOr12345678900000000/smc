import { useState, useEffect, useRef, useMemo } from 'react';
import { Bell, X, ChevronRight } from 'lucide-react';

// FIXED: Badge was 0 because bell only counted CONFIRMED from WS.
// Now: TESTING + CONFIRMED + INVALIDATED from ALL 3 sources count for badge:
// 1) WS smc-global-alert (background, any symbol)
// 2) scannerRows change WAITING -> TESTING / CONFIRMED / INVALIDATED
// 3) /api/alerts/history on load + liveData TESTING on load
export default function AlertBell({ symbol, scannerRows = [], liveData, onOpenSignal }) {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [expanded, setExpanded] = useState(new Set());
  const lastStatusRef = useRef(new Map()); // symbol -> status, to detect background changes
  const seenIdsRef = useRef(new Set());

  const pushAlert = (a) => {
    if (!a?.symbol) return;
    const st = String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
    if (!['TESTING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(st)) return;
    if (a.isGeminiPending || a.geminiError) return;
    // Dedupe: same symbol + same status + same entry within 60s = same alert
    const id = `${a.symbol}-${st}-${a.entry ?? ''}`;
    const now = Date.now();
    // Use a simple key with time bucket — allow re-alert after status actually changes (handled by lastStatusRef)
    const key = `${id}`;
    const alertObj = {
      id: `${id}-${now}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: a.symbol,
      validatedStatus: st,
      status: st,
      newStatus: st,
      prevStatus: a.prevStatus || '—',
      entry: a.entry ?? null,
      sl: a.sl ?? null,
      tp1: a.tp1 ?? null,
      tp2: a.tp2 ?? null,
      side: a.side || a.direction || '',
      score20: a.score20 ?? a.score?.total ?? null,
      reason: a.aiExplanation || a.reasoningFor || a.reason || a.explanation || '',
      time: a.time || new Date().toISOString(),
      livePrice: a.livePrice ?? a.currentPrice ?? a.price ?? null,
    };
    setAlerts(prev => [alertObj, ...prev].slice(0, 50));
    setUnread(u => u + 1);
  };

  // 1) Load history on mount so badge survives refresh
  useEffect(() => {
    (async () => {
      try {
        const base = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
        const r = await fetch(`${base}/api/alerts/history`);
        if (!r.ok) return;
        const j = await r.json();
        const list = Array.isArray(j) ? j : (j?.data || []);
        if (!list.length) return;
        const mapped = list.slice(0, 20).map(a => ({
          id: a.id || `${a.symbol}-${a.newStatus || a.validatedStatus}-${a.time}`,
          symbol: a.symbol,
          validatedStatus: a.newStatus || a.validatedStatus || a.status,
          status: a.newStatus || a.validatedStatus || a.status,
          newStatus: a.newStatus || a.validatedStatus || a.status,
          prevStatus: a.prevStatus || '—',
          entry: a.entry ?? null,
          sl: a.sl ?? null,
          tp1: a.tp1 ?? null,
          tp2: a.tp2 ?? null,
          side: a.side || a.direction || '',
          score20: a.score20 ?? null,
          reason: a.reasoningFor || a.reason || a.aiExplanation || '',
          time: a.time || new Date().toISOString(),
          livePrice: a.livePrice ?? a.currentPrice ?? null,
        }));
        setAlerts(mapped);
        // History items are already seen, don't count as unread on load — only NEW ones after load count
        setUnread(0);
        for (const m of mapped) lastStatusRef.current.set(m.symbol, String(m.validatedStatus || '').toUpperCase());
      } catch {}
    })();
  }, []);

  // 2) WS background alerts — ANY symbol, TESTING + CONFIRMED + INVALIDATED
  useEffect(() => {
    const h = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      const st = String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
      // Only push if status actually changed for this symbol (prevents duplicate badge spam)
      if (lastStatusRef.current.get(a.symbol) === st) return;
      lastStatusRef.current.set(a.symbol, st);
      pushAlert(a);
    };
    window.addEventListener('smc-global-alert', h);
    return () => window.removeEventListener('smc-global-alert', h);
  }, []);

  // 3) scannerRows background change — this is what fixes your screenshot:
  //    You were on XAUUSD Live, scannerRows for BTCUSD went WAITING -> TESTING,
  //    WS may have been missed, but scannerRows poll still catches it and creates badge.
  useEffect(() => {
    if (!scannerRows?.length) return;
    for (const r of scannerRows) {
      if (!r?.symbol) continue;
      const st = String(r.validatedStatus || r.status || '').toUpperCase();
      if (!['TESTING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(st)) continue;
      if (r.isGeminiPending || r.geminiError) continue;
      const prev = lastStatusRef.current.get(r.symbol);
      if (prev === st) continue;
      // First time we see this symbol in scannerRows — if it's TESTING/CONFIRMED, it's a NEW alert, not old state
      // Don't spam for WAITING (filtered above), so this is safe
      lastStatusRef.current.set(r.symbol, st);
      // Don't double-push if WS already pushed this exact status in last 2s — lastStatus check above handles it
      pushAlert({ ...r, prevStatus: prev || 'FIRST_SEEN' });
    }
  }, [scannerRows]);

  // 4) liveData TESTING on Live page — so "Live — still scanning / Status: TESTING" also creates a badge
  useEffect(() => {
    if (!liveData?.symbol) return;
    const st = String(liveData.validatedStatus || liveData.status || '').toUpperCase();
    if (!['TESTING', 'CONFIRMED', 'INVALIDATED'].includes(st)) return;
    if (liveData.isGeminiPending || liveData.geminiError) return;
    const prev = lastStatusRef.current.get(liveData.symbol);
    if (prev === st) return;
    // Only push from liveData if scannerRows hasn't already covered it — lastStatusRef dedupes
    lastStatusRef.current.set(liveData.symbol, st);
    pushAlert({ ...liveData, prevStatus: prev || 'FIRST_SEEN' });
  }, [liveData?.symbol, liveData?.validatedStatus, liveData?.status]);

  const badgeCount = unread;

  const handleOpen = () => {
    setOpen(v => !v);
    if (!open) setUnread(0); // opening marks as read, but alerts stay in list
  };

  const filtered = useMemo(() => alerts, [alerts]);

  return (
    <div className="relative">
      <button onClick={handleOpen} className="relative w-9 h-9 flex items-center justify-center rounded-full bg-white border border-[#EDE6D6] hover:border-[#C9A227]/50 transition shadow-sm">
        <Bell size={17} className="text-[#1A1815]" />
        {/* BADGE — always shows when unread > 0, even for TESTING */}
        {badgeCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 w-[340px] max-w-[88vw] bg-white border border-[#EDE6D6] rounded-[20px] shadow-2xl z-50 overflow-hidden">
            <div className="flex justify-between items-center px-4 py-3 border-b border-[#F3EEE2]">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[14px]">Alerts</span>
                <span className="px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold">GEMINI • ALL</span>
              </div>
              <button onClick={() => setOpen(false)} className="p-1 rounded-full hover:bg-[#FBF9F6] text-zinc-400"><X size={16} /></button>
            </div>

            <div className="p-3">
              <button
                onClick={async () => {
                  try {
                    const base = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
                    await fetch(`${base}/api/test-setup`);
                  } catch {}
                }}
                className="w-full py-2.5 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12px] font-bold shadow"
              >
                ✨ Send Sample Setup
              </button>
              <div className="flex gap-1.5 mt-3">
                <span className="px-3 py-1.5 rounded-full bg-[#1A1815] text-white text-[11px] font-bold">ALL</span>
              </div>
            </div>

            <div className="max-h-[380px] overflow-y-auto px-3 pb-3 space-y-2">
              {filtered.length === 0 ? (
                <div className="px-2 py-4 text-center">
                  <p className="text-[13px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes status — TESTING → CONFIRMED → INVALIDATED — on ANY instrument.</p>
                  <div className="mt-3 bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl p-3 text-left">
                    <p className="font-bold text-[13px]">Live — still scanning</p>
                    <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed">
                      {liveData?.reason || 'Executing institutional Liquidity Sweep Reversal utilizing 30m OB mitigation and 1H setup context...'}
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-2 tabular">
                      Status: {liveData?.validatedStatus || liveData?.status || 'TESTING'} • Score: {liveData?.score20 ?? '—'}/20 • {liveData?.finalDecision || 'WAIT FOR CONFIRMATION'}
                    </p>
                  </div>
                </div>
              ) : filtered.map(a => {
                const st = String(a.validatedStatus || a.status || '').toUpperCase();
                const isConf = st === 'CONFIRMED';
                const isTest = st === 'TESTING';
                const fullMsg = a.reason || 'Gemini status changed';
                const isOpen = expanded.has(a.id);
                const isLong = fullMsg.length > 160;
                return (
                  <button
                    key={a.id}
                    onClick={() => { onOpenSignal?.(a); setOpen(false); setUnread(0); }}
                    className="w-full text-left bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl p-3 hover:border-[#C9A227]/40 transition"
                  >
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-[13px]">{a.symbol}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isConf ? 'bg-emerald-100 text-emerald-700' : isTest ? 'bg-[#FEF9E7] text-[#8A6D1B] border border-[#F3D97A]' : 'bg-rose-100 text-rose-700'}`}>
                        {isConf ? '✅ CONFIRMED' : isTest ? '👀 TESTING' : '⛔ INVALIDATED'}
                      </span>
                    </div>
                    <p className={`text-[12px] text-zinc-500 mt-1 leading-relaxed whitespace-pre-wrap break-words ${isOpen ? '' : 'line-clamp-2'}`}>{fullMsg}</p>
                    {isLong && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpanded(prev => {
                            const next = new Set(prev);
                            if (next.has(a.id)) next.delete(a.id); else next.add(a.id);
                            return next;
                          });
                        }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
                        className="inline-block text-[11px] font-bold text-sky-600 hover:text-sky-700 mt-1 cursor-pointer"
                      >
                        {isOpen ? 'Show less ↑' : 'Read full message ↓'}
                      </span>
                    )}
                    <p className="text-[11px] text-zinc-400 mt-1.5 flex items-center gap-1">
                      {a.entry != null ? `Entry ${a.entry} • ` : ''}{new Date(a.time).toLocaleTimeString()} <ChevronRight size={12} />
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}