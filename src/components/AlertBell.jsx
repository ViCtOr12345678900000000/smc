import { useState, useEffect, useRef, useMemo } from 'react';
import { Bell, X, ChevronRight } from 'lucide-react';
import { fetchTestSetup } from '../lib/api';
import { selectSystemScore, identifyScoreSystem } from '../lib/scoreSelection';

// FIXED: Badge was 0 because bell only counted CONFIRMED from WS.
// Now: TESTING + CONFIRMED + INVALIDATED from ALL 3 sources count for badge:
// 1) WS smc-global-alert (background, any symbol)
// 2) scannerRows change WAITING -> TESTING / CONFIRMED / INVALIDATED
// 3) /api/alerts/history on load + liveData TESTING on load
// NEW: PENDING_* (wick touched SL/TP, waiting for candle close) shows in list in YELLOW,
// does NOT increase badge, does NOT overwrite lastStatus (CONFIRMED must survive).
const ALERT_STATUSES = ['TESTING', 'WATCHING', 'CONFIRMED', 'INVALIDATED', 'EXPIRED', 'TP2_HIT', 'PENDING_INVALIDATION', 'PENDING_TP1', 'PENDING_TP2'];
const isPendingStatus = (st) => String(st || '').toUpperCase().startsWith('PENDING_');
export default function AlertBell({ symbol, scannerRows = [], liveData, onOpenSignal }) {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [expanded, setExpanded] = useState(new Set());
  const [sampleSending, setSampleSending] = useState(false);
  const [sampleFeedback, setSampleFeedback] = useState(null);
  const lastStatusRef = useRef(new Map());
  const seenIdsRef = useRef(new Set());

  const pushAlert = (a) => {
    if (!a?.symbol) return;
    const st = String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
    if (!ALERT_STATUSES.includes(st)) return;
    if (a.isGeminiPending || a.geminiError) return;
    const isPending = isPendingStatus(st) || !!a.isPending;
    const id = `${a.symbol}-${st}-${a.entry ?? ''}`;
    const now = Date.now();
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
      score20: (() => { const system = identifyScoreSystem(a); return system ? selectSystemScore(a, system) : null; })(),
      reason: a.aiExplanation || a.reasoningFor || a.reason || a.alertReason || a.explanation || '',
      time: a.time || new Date().toISOString(),
      livePrice: a.livePrice ?? a.currentPrice ?? a.price ?? null,
      isPending,
    };
    setAlerts(prev => [alertObj, ...prev].slice(0, 50));
    // PENDING never increases badge — it's a wick warning, not a new signal
    if (!isPending) setUnread(u => u + 1);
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
        const mapped = list.slice(0, 20).map(a => {
          const _st = String(a.newStatus || a.validatedStatus || a.status || '').toUpperCase();
          return {
            id: a.id || `${a.symbol}-${a.newStatus || a.validatedStatus}-${a.time}`,
            symbol: a.symbol,
            validatedStatus: _st,
            status: _st,
            newStatus: _st,
            prevStatus: a.prevStatus || '—',
            entry: a.entry ?? null,
            sl: a.sl ?? null,
            tp1: a.tp1 ?? null,
            tp2: a.tp2 ?? null,
            side: a.side || a.direction || '',
            score20: (() => { const system = identifyScoreSystem(a); return system ? selectSystemScore(a, system) : null; })(),
            reason: a.reasoningFor || a.reason || a.aiExplanation || a.alertReason || '',
            time: a.time || new Date().toISOString(),
            livePrice: a.livePrice ?? a.currentPrice ?? null,
            isPending: isPendingStatus(_st) || !!a.isPending,
          };
        });
        setAlerts(mapped);
        setUnread(0);
        // Don't seed lastStatus with PENDING — CONFIRMED must survive a wick
        for (const m of mapped) if (!m.isPending) lastStatusRef.current.set(m.symbol, String(m.validatedStatus || '').toUpperCase());
      } catch {}
    })();
  }, []);

  // 2) WS background alerts — ANY symbol, TESTING + CONFIRMED + INVALIDATED + PENDING
  useEffect(() => {
    const h = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      const st = String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
      // PENDING never overwrites lastStatus — next real INVALIDATED must still fire
      if (isPendingStatus(st) || a.isPending) { pushAlert(a); return; }
      if (lastStatusRef.current.get(a.symbol) === st) return;
      lastStatusRef.current.set(a.symbol, st);
      pushAlert(a);
    };
    window.addEventListener('smc-global-alert', h);
    return () => window.removeEventListener('smc-global-alert', h);
  }, []);

  // 3) scannerRows background change
  useEffect(() => {
    if (!scannerRows?.length) return;
    for (const r of scannerRows) {
      if (!r?.symbol) continue;
      const st = String(r.validatedStatus || r.status || '').toUpperCase();
      if (!ALERT_STATUSES.includes(st)) continue;
      if (r.isGeminiPending || r.geminiError) continue;
      if (isPendingStatus(st) || r.isPending) { pushAlert({ ...r, prevStatus: lastStatusRef.current.get(r.symbol) || 'FIRST_SEEN' }); continue; }
      const prev = lastStatusRef.current.get(r.symbol);
      if (prev === st) continue;
      lastStatusRef.current.set(r.symbol, st);
      pushAlert({ ...r, prevStatus: prev || 'FIRST_SEEN' });
    }
  }, [scannerRows]);

  // 4) liveData TESTING on Live page
  useEffect(() => {
    if (!liveData?.symbol) return;
    const st = String(liveData.validatedStatus || liveData.status || '').toUpperCase();
    if (!['TESTING', 'WATCHING', 'CONFIRMED', 'INVALIDATED'].includes(st)) return;
    if (liveData.isGeminiPending || liveData.geminiError) return;
    const prev = lastStatusRef.current.get(liveData.symbol);
    if (prev === st) return;
    lastStatusRef.current.set(liveData.symbol, st);
    pushAlert({ ...liveData, prevStatus: prev || 'FIRST_SEEN' });
  }, [liveData?.symbol, liveData?.validatedStatus, liveData?.status]);

  const badgeCount = unread;

  const handleOpen = () => {
    setOpen(v => !v);
    if (!open) setUnread(0);
  };

  const filtered = useMemo(() => alerts, [alerts]);

  return (
    <div className="relative">
      <button onClick={handleOpen} className="relative w-9 h-9 flex items-center justify-center rounded-full bg-[var(--smc-surface)] border border-[var(--smc-border)] hover:border-[var(--smc-accent)]/50 transition shadow-sm">
        <Bell size={17} className="text-[var(--smc-text)]" />
        {badgeCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 w-[340px] max-w-[88vw] bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-[20px] shadow-2xl z-50 overflow-hidden">
            <div className="flex justify-between items-center px-4 py-3 border-b border-[var(--smc-border)]">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[14px]">Alerts</span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-violet-700 text-[10px] font-bold">GEMINI • ALL</span>
              </div>
              <button onClick={() => setOpen(false)} className="p-1 rounded-full hover:bg-[var(--smc-surface)] text-zinc-400"><X size={16} /></button>
            </div>

            <div className="p-3">
              <button
                type="button"
                disabled={sampleSending}
                onClick={async () => {
                  setSampleSending(true); setSampleFeedback(null);
                  try {
                    const result = await fetchTestSetup();
                    setSampleFeedback({ ok: true, text: `Telegram accepted sample for ${result.sample?.symbol || 'your instrument'}.` });
                  } catch (error) {
                    setSampleFeedback({ ok: false, text: error.message || 'Telegram sample delivery failed.' });
                  } finally { setSampleSending(false); }
                }}
                className="w-full py-2.5 rounded-full bg-gradient-to-r from-[var(--smc-accent)] to-[var(--smc-accent)] text-white text-[12px] font-bold shadow disabled:opacity-60"
              >
                {sampleSending ? 'Sending sample…' : '✨ Send Sample Setup'}
              </button>
              {sampleFeedback && <p role="status" className={`mt-2 rounded-xl px-3 py-2 text-[11px] font-semibold ${sampleFeedback.ok ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] border border-emerald-200' : 'bg-[var(--smc-subtle)] text-rose-700 border border-rose-200'}`}>{sampleFeedback.text}</p>}
              <div className="flex gap-1.5 mt-3">
                <span className="px-3 py-1.5 rounded-full bg-[var(--smc-ink)] text-white text-[11px] font-bold">ALL</span>
              </div>
            </div>

            <div className="max-h-[380px] overflow-y-auto px-3 pb-3 space-y-2">
              {filtered.length === 0 ? (
                <div className="px-2 py-4 text-center">
                  <p className="text-[13px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes status — TESTING → CONFIRMED → INVALIDATED — on ANY instrument.</p>
                  <div className="mt-3 bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-2xl p-3 text-left">
                    <p className="font-bold text-[13px]">Live — still scanning</p>
                    <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed">
                      {liveData?.reason || 'Executing institutional Liquidity Sweep Reversal utilizing 30m OB mitigation and 1H setup context...'}
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-2 tabular">
                      Status: {liveData?.validatedStatus || liveData?.status || 'TESTING'} • Score: {(() => { const owner = identifyScoreSystem(liveData); return owner ? (selectSystemScore(liveData, owner) ?? '—') : '—'; })()}/20 • {liveData?.finalDecision || 'WAIT FOR CONFIRMATION'}
                    </p>
                  </div>
                </div>
              ) : filtered.map(a => {
                const st = String(a.validatedStatus || a.status || '').toUpperCase();
                const isConf = st === 'CONFIRMED';
                const isTest = st === 'TESTING';
                const isWatch = st === 'WATCHING';
                const isPending = isPendingStatus(st) || !!a.isPending;
                const fullMsg = a.reason || 'Gemini status changed';
                const isOpen = expanded.has(a.id);
                const isLong = fullMsg.length > 160;
                return (
                  <button
                    key={a.id}
                    onClick={() => { onOpenSignal?.(a); setOpen(false); setUnread(0); }}
                    className={`w-full text-left bg-[var(--smc-surface)] border rounded-2xl p-3 hover:border-[var(--smc-accent)]/40 transition ${isPending ? 'border-amber-300 border-l-4 border-l-amber-400' : 'border-[var(--smc-border)]'}`}
                  >
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-[13px]">{a.symbol}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isConf ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : isPending ? 'bg-[var(--smc-subtle)] text-amber-800 border border-amber-300' : isWatch ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] border border-sky-200' : isTest ? 'bg-[var(--smc-surface)] text-[var(--smc-accent-text)] border border-[var(--smc-accent)]' : 'bg-[var(--smc-subtle)] text-rose-700'}`}>
                        {isConf ? '✅ CONFIRMED' : isPending ? `⏳ ${st.replace('PENDING_', 'PENDING ')}` : isWatch ? '🔭 WATCHING (not a trade)' : isTest ? '👀 TESTING' : '⛔ INVALIDATED'}
                      </span>
                    </div>
                    {/* INTEGRATED ONLY — full text, no ... — matches new Scanner + integrated server.js. No other change. */}
                    <p className="text-[12px] text-zinc-500 mt-1 leading-relaxed whitespace-pre-wrap break-words">{fullMsg}</p>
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
                        className="inline-block text-[11px] font-bold text-[var(--smc-accent-text)] hover:text-[var(--smc-accent-text)] mt-1 cursor-pointer"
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
