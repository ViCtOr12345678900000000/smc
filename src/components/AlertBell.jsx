import { useState, useEffect, useRef, useMemo } from 'react';
import { Bell, X, ChevronRight, Sparkles } from 'lucide-react';
import { fetchTestSetup } from '../lib/api.js';

// FIXED: Badge was 0 because bell only counted CONFIRMED from WS.
// Now: TESTING + CONFIRMED + INVALIDATED from ALL 3 sources count for badge:
// 1) WS smc-global-alert (background, any symbol)
// 2) scannerRows change WAITING -> TESTING / CONFIRMED / INVALIDATED
// 3) /api/alerts/history on load + liveData TESTING on load
// NEW: PENDING_* (wick touched SL/TP, waiting for candle close) shows in list in AMBER,
// does NOT increase badge, does NOT overwrite lastStatus (CONFIRMED must survive).
const ALERT_STATUSES = [
  'TESTING',
  'CONFIRMED',
  'INVALIDATED',
  'EXPIRED',
  'TP2_HIT',
  'CONTEXTUAL',
  'WIN',
  'LOSS',
  'BE',
  'PENDING_INVALIDATION',
  'PENDING_TP1',
  'PENDING_TP2',
];

const isPendingStatus = (st) => String(st || '').toUpperCase().startsWith('PENDING_');
const buildAlertReason = (a) => {
  const primary = a.aiExplanation || a.reasoningFor || a.reason || a.alertReason || a.explanation;
  const missing = [...(Array.isArray(a.missingConditions) ? a.missingConditions : []), ...(Array.isArray(a.structuralFailures) ? a.structuralFailures : [])];
  const location = a.marketLocationAnalysis;
  const parts = [];
  if (primary && !/^Gemini status changed$/i.test(String(primary).trim())) parts.push(String(primary));
  if (location) parts.push(`Market location: ${location.type || 'Unclassified'} ${location.low ?? ''}${location.high != null ? `–${location.high}` : ''} · ${location.status || 'UNASSESSED'} · ${location.reason || ''}`.trim());
  if (missing.length) parts.push(`Still required / failed: ${[...new Set(missing)].join(' • ')}`);
  if (!parts.length) parts.push(`${a.side || a.direction || 'Direction not established'} setup is ${a.validatedStatus || a.status || 'being evaluated'}. Detailed evidence is shown below where available.`);
  return parts.join('\n\n');
};

const DYNAMIC_THEME_VARS = {
  '--smc-grad-hero': 'linear-gradient(135deg, #0b101b 0%, #152238 55%, #1f2e48 100%)',
  '--smc-grad-accent': 'linear-gradient(135deg, #b8922a 0%, #e0c15e 52%, #9d7919 100%)',
  '--smc-grad-surface': 'linear-gradient(180deg, rgba(255,255,255,0.97) 0%, rgba(249,246,239,0.93) 100%)',
};

export default function AlertBell({ symbol, scannerRows = [], liveData, onOpenSignal }) {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [expanded, setExpanded] = useState(new Set());
  const [sampleSending, setSampleSending] = useState(false);
  const [sampleFeedback, setSampleFeedback] = useState(null);
  const lastStatusRef = useRef(new Map());

  const pushAlert = (a) => {
    if (!a?.symbol) return;
    const isZoneTouch = a.type === 'zone-touch' || a.alertKind === 'ZONE_TOUCH';
    const st = isZoneTouch ? 'ZONE_TOUCH' : String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
    if (!isZoneTouch && !ALERT_STATUSES.includes(st)) return;
    if (a.isGeminiPending || a.geminiError) return;

    const isPending = isPendingStatus(st) || !!a.isPending;
    const idPrefix = `${a.symbol}-${st}-${a.entry ?? ''}`;
    const now = Date.now();

    const alertObj = {
      id: a.id || `${idPrefix}-${now}-${Math.random().toString(36).slice(2, 6)}`,
      isZoneTouch, system: a.system, category: a.category, zoneType: a.zoneType, low: a.low, high: a.high, telegramDelivery: a.telegramDelivery,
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
      hybridSetupScore: a.hybridDecision?.scoring?.hybridValidation?.total ?? a.hybridValidationScore ?? a.hybridDecision?.scoring?.finalHybrid?.total ?? a.hybridSetupScore ?? null,
      reason: a.message || (isZoneTouch ? `${a.system} ${a.category} ${a.zoneType || ''} touched · ${a.low ?? '—'}–${a.high ?? '—'}${a.timeframe ? ` (${a.timeframe})` : ''} · Live price ${a.livePrice ?? '—'} · Telegram ${a.telegramDelivery || 'PENDING'}` : buildAlertReason(a)),
      hybridScoring: a.hybridDecision?.scoring || a.hybridScoring || {},
      missingConditions: a.missingConditions || [],
      structuralFailures: a.structuralFailures || [],
      independentEvidence: a.independentEvidence || a.priceActionEvidence || [],
      priceActionEvidence: a.priceActionEvidence || [],
      marketLocationAnalysis: a.marketLocationAnalysis || null,
      activeZone: a.activeZone || null,
      setupCandidates: a.setupCandidates || [],
      time: a.time || new Date().toISOString(),
      livePrice: a.livePrice ?? a.currentPrice ?? a.price ?? null,
      isPending,
      timeframe: a.timeframe || a.tf || a.entryTf || null,
      isContextual: a.isContextual || st === 'CONTEXTUAL' || a.signalOrigin === 'CONTEXTUAL',
      signalId: a.id || a.signalId || null,
    };

    setAlerts((prev) => [alertObj, ...prev].slice(0, 50));
    if (!isPending) setUnread((u) => u + 1);
  };

  // 1) Load history on mount so badge survives refresh
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const base = (import.meta.env.VITE_API_URL || 'http://localhost:3001').replace(/\/$/, '');
        const [alertsResponse, historyResponse, zoneResponse] = await Promise.all([
          fetch(`${base}/api/alerts/history`),
          fetch(`${base}/api/history`),
          fetch(`${base}/api/alerts/zone-touches`),
        ]);
        if (!active) return;
        const alertPayload = alertsResponse.ok ? await alertsResponse.json() : {};
        const historyPayload = historyResponse.ok ? await historyResponse.json() : {};
        const zonePayload = zoneResponse.ok ? await zoneResponse.json() : {};
        const zoneRows = Array.isArray(zonePayload?.data) ? zonePayload.data : [];
        const alertRows = Array.isArray(alertPayload) ? alertPayload : (alertPayload?.data || []);
        const historyRows = Array.isArray(historyPayload) ? historyPayload : (historyPayload?.trades || historyPayload?.data || []);
        const contextualRows = historyRows.filter((t) => String(t.signalOrigin || t.system || '').toUpperCase() === 'CONTEXTUAL');
        const list = [
          ...contextualRows.map((t) => ({ ...t, id: t.id, isContextual: true, signalOrigin: 'CONTEXTUAL', status: t.result && t.result !== 'OPEN' ? t.result : 'CONTEXTUAL', validatedStatus: t.result && t.result !== 'OPEN' ? t.result : 'CONTEXTUAL', newStatus: t.result && t.result !== 'OPEN' ? t.result : 'CONTEXTUAL', time: t.createdAt || t.detectedAt, reason: `CONTEXTUAL SETUP — ${t.result || 'OPEN'} · ${t.reason || 'Tracked in trade history.'}` })),
          ...alertRows,
          ...zoneRows,
        ].sort((a, b) => new Date(b.time || b.createdAt || 0) - new Date(a.time || a.createdAt || 0));
        if (!list.length || !active) return;

        const mapped = list.slice(0, 30).map((a) => {
          const isZoneTouch = a.type === 'zone-touch' || a.alertKind === 'ZONE_TOUCH' || String(a.status || '').toUpperCase() === 'ZONE_TOUCH';
          const _st = isZoneTouch ? 'ZONE_TOUCH' : String(a.newStatus || a.validatedStatus || a.status || '').toUpperCase();
          return {
            isZoneTouch, system: a.system, category: a.category, zoneType: a.zoneType, low: a.low, high: a.high, telegramDelivery: a.telegramDelivery,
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
            hybridSetupScore: a.hybridSetupScore ?? null,
            reason: a.message || (isZoneTouch ? `${a.system} ${a.category} ${a.zoneType || ''} touched · ${a.low ?? '—'}–${a.high ?? '—'}${a.timeframe ? ` (${a.timeframe})` : ''} · Live price ${a.livePrice ?? '—'} · Telegram ${a.telegramDelivery || 'PENDING'}` : buildAlertReason(a)),
            hybridScoring: a.hybridDecision?.scoring || a.hybridScoring || {},
            missingConditions: a.missingConditions || [], structuralFailures: a.structuralFailures || [],
            independentEvidence: a.independentEvidence || a.priceActionEvidence || [], priceActionEvidence: a.priceActionEvidence || [],
            marketLocationAnalysis: a.marketLocationAnalysis || null, activeZone: a.activeZone || null, setupCandidates: a.setupCandidates || [],
            time: a.time || new Date().toISOString(),
            livePrice: a.livePrice ?? a.currentPrice ?? null,
            isPending: isPendingStatus(_st) || !!a.isPending,
            timeframe: a.timeframe || a.tf || a.entryTf || null,
            isContextual: a.isContextual || _st === 'CONTEXTUAL' || a.signalOrigin === 'CONTEXTUAL',
            signalId: a.id || a.signalId || null,
          };
        });

        setAlerts(mapped);
        setUnread(0);
        for (const m of mapped) {
          if (!m.isPending) {
            lastStatusRef.current.set(m.symbol, String(m.validatedStatus || '').toUpperCase());
          }
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, []);

  // 2) Live zone-touch events from the backend monitor.
  useEffect(() => {
    const onTouch = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      const existing = alerts.some(item => item.id === a.id);
      if (existing) {
        setAlerts(prev => prev.map(item => item.id === a.id ? { ...item, telegramDelivery: a.telegramDelivery, reason: `${a.system} ${a.category} ${a.zoneType || ''} touched · ${a.low}–${a.high}${a.timeframe ? ` (${a.timeframe})` : ''} · Live price ${a.livePrice ?? '—'} · Telegram ${a.telegramDelivery || 'PENDING'}` } : item));
      } else pushAlert(a);
    };
    window.addEventListener('smc-zone-touch', onTouch);
    return () => window.removeEventListener('smc-zone-touch', onTouch);
  }, [alerts]);

  // 3) WS background alerts — ANY symbol, TESTING + CONFIRMED + INVALIDATED + PENDING
  useEffect(() => {
    const h = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      const st = String(a.validatedStatus || a.newStatus || a.status || '').toUpperCase();
      if (a.isContextual || a.signalOrigin === 'CONTEXTUAL' || st === 'CONTEXTUAL' || a.alertType === 'CONTEXTUAL_RESULT') {
        pushAlert(a);
        return;
      }
      if (isPendingStatus(st) || a.isPending) {
        pushAlert(a);
        return;
      }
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
      if (isPendingStatus(st) || r.isPending) {
        pushAlert({ ...r, prevStatus: lastStatusRef.current.get(r.symbol) || 'FIRST_SEEN' });
        continue;
      }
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
    if (!['TESTING', 'CONFIRMED', 'INVALIDATED'].includes(st)) return;
    if (liveData.isGeminiPending || liveData.geminiError) return;
    const prev = lastStatusRef.current.get(liveData.symbol);
    if (prev === st) return;
    lastStatusRef.current.set(liveData.symbol, st);
    pushAlert({ ...liveData, prevStatus: prev || 'FIRST_SEEN' });
  }, [liveData?.symbol, liveData?.validatedStatus, liveData?.status]);

  const badgeCount = unread;

  const handleOpen = () => {
    setOpen((v) => !v);
    if (!open) setUnread(0);
  };

  const filtered = useMemo(() => alerts, [alerts]);

  return (
    <div
      style={DYNAMIC_THEME_VARS}
      className="smc-alert-center smc-alert-bell smc-component-alerts relative font-sans antialiased"
    >
      <button
        type="button"
        onClick={handleOpen}
        aria-label="Toggle institutional alerts"
        style={{ backgroundImage: 'var(--smc-grad-surface)' }}
        className="relative w-9 h-9 flex items-center justify-center rounded-full border border-[#DFD6C5] hover:border-[#C9A227] transition shadow-[0_4px_14px_rgba(11,16,27,0.08)]"
      >
        <Bell size={16} className="text-[#12161F]" />
        {badgeCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-br from-rose-500 to-rose-700 text-white text-[10px] font-mono font-bold tabular-nums flex items-center justify-center border-2 border-white shadow">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-slate-950/15 backdrop-blur-[1px]" onClick={() => setOpen(false)} />
          <div
            style={{ backgroundImage: 'var(--smc-grad-surface)' }}
            className="absolute right-0 top-11 w-[352px] max-w-[90vw] border border-[#E4DCCB] rounded-[22px] shadow-[0_24px_60px_rgba(11,16,27,0.22)] z-50 overflow-hidden"
          >
            <div
              style={{ backgroundImage: 'var(--smc-grad-hero)' }}
              className="flex justify-between items-center px-4 py-3.5 text-white border-b border-white/10"
            >
              <div className="flex items-center gap-2">
                <span className="font-serif font-semibold tracking-tight text-[15px]">Institutional Alerts</span>
                <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-violet-400/20 to-amber-300/20 border border-white/15 text-amber-200 text-[10px] font-mono font-bold">
                  GEMINI • ALL
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-slate-300 hover:text-white transition"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-3 border-b border-[#EFE8D8]/80">
              <button
                type="button"
                disabled={sampleSending}
                onClick={async () => {
                  if (sampleSending) return;
                  setSampleSending(true);
                  setSampleFeedback(null);
                  try {
                    const result = await fetchTestSetup();
                    if (!result || result.ok !== true) {
                      throw new Error(result?.error || result?.message || 'The server did not confirm that the sample was sent.');
                    }
                    setSampleFeedback({ type: 'success', text: 'Sample setup sent successfully.' });
                  } catch (error) {
                    setSampleFeedback({ type: 'error', text: error?.message || 'Could not send sample setup. Check the API and Telegram settings.' });
                  } finally {
                    setSampleSending(false);
                  }
                }}
                aria-busy={sampleSending}
                style={{ backgroundImage: 'var(--smc-grad-accent)' }}
                className="w-full py-2.5 px-3 rounded-xl text-[#111318] text-[12px] font-bold tracking-tight shadow-[0_8px_20px_rgba(184,146,42,0.25)] hover:brightness-105 transition flex items-center justify-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Sparkles size={13} />
                <span>{sampleSending ? 'Sending sample…' : 'Send Sample Setup'}</span>
              </button>
              {sampleFeedback && (
                <p role="status" aria-live="polite" className={`mt-2 text-[11px] leading-relaxed break-words ${sampleFeedback.type === 'success' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {sampleFeedback.text}
                </p>
              )}
              <div className="flex items-center justify-between gap-1.5 mt-3">
                <span className="px-3 py-1 rounded-full bg-gradient-to-r from-[#111622] to-[#233044] text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                  ALL STREAM
                </span>
                {symbol && (
                  <span className="text-[10px] font-mono text-zinc-500 truncate">
                    Active: {symbol}
                  </span>
                )}
              </div>
            </div>

            <div className="max-h-[380px] overflow-y-auto px-3 py-3 space-y-2.5">
              {filtered.length === 0 ? (
                <div className="px-2 py-4 text-center">
                  <p className="text-[12px] text-zinc-600 leading-relaxed">
                    No alerts yet. Alerts appear when the Gemini trader decision changes status or a tracked price level is reached.
                  </p>
                  <div className="mt-3 bg-white/95 border border-[#E7DEC8] rounded-2xl p-3.5 text-left shadow-xs">
                    <p className="font-serif font-semibold text-[13px] text-[#14171F]">Live — still scanning</p>
                    <p className="text-[12px] text-zinc-600 mt-1 leading-relaxed">
                      {liveData?.reason || 'Executing institutional Liquidity Sweep Reversal utilizing 30m OB mitigation and 1H setup context...'}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-zinc-500 mt-2.5">
                      Status: {liveData?.validatedStatus || liveData?.status || 'TESTING'} • Gemini score: {liveData?.authorityScore ?? liveData?.geminiTraderScore?.total ?? '—'}/100 • {liveData?.finalDecision || 'WAIT FOR CONFIRMATION'}
                    </p>
                  </div>
                </div>
              ) : (
                filtered.map((a) => {
                  const st = String(a.validatedStatus || a.status || '').toUpperCase();
                  const isZoneTouch = !!a.isZoneTouch || st === 'ZONE_TOUCH';
                  const isLifecycle = a.type === 'hybrid-lifecycle' || /^(ENTRY_ZONE_TOUCHED|ENTRY_LEVEL_REACHED|TP[123]_REACHED|SL_LEVEL_REACHED)$/.test(st);
                  const isContextual = a.isContextual || st === 'CONTEXTUAL';
                  const isConf = st === 'CONFIRMED';
                  const isTest = st === 'TESTING';
                  const isPending = isPendingStatus(st) || !!a.isPending;
                  const fullMsg = a.reason || 'Hybrid system update';
                  const isOpen = expanded.has(a.id);
                  const isLong = fullMsg.length > 160;

                  const isWaiting = !isContextual && !isConf && !isPending && !isTest && ['WAITING', ''].includes(st);
                  // Opaque emerald status pills remain readable on every card/theme background.
                  const pillClass = isZoneTouch
                    ? 'bg-sky-800 text-white border border-sky-950'
                    : isLifecycle
                    ? 'bg-sky-800 text-white border border-sky-950'
                    : isContextual
                    ? 'bg-violet-800 text-white border border-violet-950'
                    : isConf
                    ? 'bg-emerald-900 text-white border border-emerald-950'
                    : isPending
                    ? 'bg-amber-900 text-white border border-amber-950'
                    : isTest
                    ? 'bg-emerald-700 text-white border border-emerald-900'
                    : isWaiting
                    ? 'bg-emerald-600 text-white border border-emerald-900'
                    : 'bg-rose-800 text-white border border-rose-950';

                  return (
                    <button
                      type="button"
                      key={a.id}
                      onClick={() => {
                        onOpenSignal?.(a);
                        setOpen(false);
                        setUnread(0);
                      }}
                      className={`w-full text-left bg-white/95 border rounded-2xl p-3.5 hover:border-[#C9A227]/60 hover:shadow-sm transition ${
                        isPending
                          ? 'border-amber-300 border-l-4 border-l-amber-500'
                          : isZoneTouch ? 'border-sky-300 border-l-4 border-l-sky-500' : 'border-[#E7DFCE]'
                      }`}
                    >
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-mono font-bold text-[13px] tracking-tight text-[#12161F]" style={{ color: '#12161F' }}>
                          {a.symbol}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${pillClass}`} style={{ color: '#FFFFFF' }}>
                          {isZoneTouch
                            ? `🔔 ${a.system || 'SYSTEM'} ZONE TOUCH`
                            : isContextual
                            ? `◇ CONTEXTUAL${['WIN', 'LOSS', 'BE'].includes(st) ? ` · ${st}` : ''}`
                            : isConf
                            ? '✅ CONFIRMED'
                            : isPending
                            ? `⏳ ${st.replace('PENDING_', 'PENDING ')}`
                            : isTest
                            ? '👀 TESTING'
                            : isWaiting
                            ? '◷ WAITING'
                            : isLifecycle
                            ? '🔔 LEVEL UPDATE'
                            : '⛔ INVALIDATED'}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#17251E] mt-1.5 leading-relaxed whitespace-pre-wrap break-words" style={{ color: '#17251E' }}>
                        {fullMsg}
                      </p>
                      {(Object.keys(a.hybridScoring || {}).length > 0 || a.marketLocationAnalysis || a.missingConditions?.length || a.structuralFailures?.length || a.independentEvidence?.length || a.activeZone) && (
                        <div className="mt-2.5 rounded-xl border border-[#E7DFCE] bg-[#FAF8F2] p-2.5 space-y-2">
                          {Object.keys(a.hybridScoring || {}).length > 0 && (
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-wide text-[#6B604C]">Gemini trader scoring</p>
                              <div className="grid grid-cols-1 gap-y-1 mt-1">
                                <div className="flex justify-between gap-2 text-[10px] text-[#30352F]"><span>Gemini Trader Quality</span><strong>{a.geminiTraderScore?.total ?? a.authorityScore ?? '—'}/100</strong></div>
                                <div className="flex justify-between gap-2 text-[10px] text-[#30352F]"><span>Gemini PA Confirmation</span><strong>{a.hybridScoring.geminiConfirmation?.total ?? '—'}/100</strong></div>
                                <div className="flex justify-between gap-2 text-[10px] text-[#30352F]"><span>Gemini PA Evidence</span><strong>{a.hybridScoring.geminiConfirmation?.total ?? a.geminiPaEvidenceScore ?? '—'}/100</strong></div>
                              </div>
                            </div>
                          )}
                          {a.marketLocationAnalysis && (
                            <div className="text-[10px] text-[#30352F]"><strong>Selected trading location:</strong> {a.marketLocationAnalysis.type || '—'} {a.marketLocationAnalysis.low ?? '—'}–{a.marketLocationAnalysis.high ?? '—'} · {a.marketLocationAnalysis.status || 'UNASSESSED'}<div className="mt-0.5 text-[#6B604C]">{a.marketLocationAnalysis.reason || ''}</div></div>
                          )}
                          {a.activeZone && <div className="text-[10px] text-[#30352F]"><strong>Active zone:</strong> {a.activeZone.type || a.activeZone.name || 'Location'} {a.activeZone.low ?? '—'}–{a.activeZone.high ?? '—'} · {a.activeZone.status || 'MAPPED'}</div>}
                          {a.independentEvidence?.length > 0 && <div className="text-[10px] text-[#30352F]"><strong>Observed evidence:</strong> {a.independentEvidence.join(' · ')}</div>}
                          {a.missingConditions?.length > 0 && <div className="text-[10px] text-[#8A5A12]"><strong>Missing conditions:</strong> {a.missingConditions.join(' · ')}</div>}
                          {a.structuralFailures?.length > 0 && <div className="text-[10px] text-[#9B3030]"><strong>Gate failures:</strong> {a.structuralFailures.join(' · ')}</div>}
                        </div>
                      )}
                      {isLong && (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpanded((prev) => {
                              const next = new Set(prev);
                              if (next.has(a.id)) next.delete(a.id);
                              else next.add(a.id);
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                          }}
                          className="inline-block text-[11px] font-semibold text-sky-700 hover:text-sky-900 mt-1.5 cursor-pointer"
                        >
                          {isOpen ? 'Show less ↑' : 'Read full message ↓'}
                        </span>
                      )}
                      <p className="text-[11px] font-mono tabular-nums text-[#475569] mt-2 flex items-center gap-1" style={{ color: '#475569' }}>
                        {a.timeframe ? `${a.timeframe} • ` : ''}{a.entry != null ? `Entry ${a.entry} • ` : ''}
                        {new Date(a.time).toLocaleTimeString()} <ChevronRight size={12} />
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
