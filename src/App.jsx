import { useState, useEffect } from 'react';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import BacktestPage from './pages/BacktestPage';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import TradeTracker from './pages/TradeTracker';
import { useLiveAnalysis } from './hooks/useLiveAnalysis';
import { fetchScanner, fetchHistory, fetchSignals, connectLivePrices } from './lib/api';

const NAV = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'scanner', label: 'Market Scanner', icon: ScanSearch }, { id: 'live', label: 'Live Analysis', icon: CandlestickChart }, { id: 'signals', label: 'Trade Signals', icon: Zap }, { id: 'backtest', label: 'Strategy Backtesting', icon: History }, { id: 'history', label: 'Trade History', icon: History }, { id: 'tracker', label: 'Trade Tracker', icon: History }, { id: 'analytics', label: 'Performance Analytics', icon: BarChart3 }, { id: 'settings', label: 'Settings', icon: Settings }];

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}

function Badge({ children, tone }) {
  const c = { green: 'bg-[#5A7A5A]/10 text-[#5A7A5A] border-[#5A7A5A]/20', red: 'bg-[#8E3B3B]/10 text-[#8E3B3B] border-[#8E3B3B]/20', amber: 'bg-[#C6A664]/15 text-[#A98A4A] border-[#C6A664]/30', gray: 'bg-[#FAF7F2] text-[#6B655A] border-[#E8E0D3]' }[tone || 'gray'];
  return <span className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
}

function scoreLabel(d) {
  if (d?.score20 != null) return `${d.score20}/20`;
  if (d?.score?.total != null) return `${d.score.total}/20`;
  return '—';
}
function geminiStatus(r) { return r?.validatedStatus || r?.status || 'WAITING'; }

// NEW: Lifecycle — backend now sends this. Old data without it falls back to status.
function lifecycleOf(r) {
  if (r?.lifecycle) return r.lifecycle;
  if (r?._movedToInvalidated || r?.validatedStatus === 'INVALIDATED' || r?.status === 'INVALIDATED' || r?.status === 'EXPIRED' || r?.status === 'TP2_HIT') return 'PREVIOUSLY_INVALIDATED';
  if ((r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry) return 'PREVIOUSLY_CONFIRMED';
  return 'LIVE';
}

// SINGLE RULE FOR DIRECTION — fixes "everything shows SHORT"
function signalSide(s) {
  const v = String(s?.side || s?.direction || s?.finalDecision || s?.bias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long') || v.includes('up')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short') || v.includes('down')) return 'SHORT';
  return 'SHORT';
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState({ symbol: 'XAUUSD', price: 2648 });
  const [tf, setTf] = useState('30m');
  const [openSignal, setOpenSignal] = useState(null);
  const [signalsTab, setSignalsTab] = useState('PREVIOUSLY_CONFIRMED'); // NEW: LIVE | PREVIOUSLY_CONFIRMED | PREVIOUSLY_INVALIDATED
  const { data, loading, live } = useLiveAnalysis(selected.symbol, tf);

  const [scannerRows, setScannerRows] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyStats, setHistoryStats] = useState({});

  // ===== SINGLE SOURCE OF TRUTH — FIXED =====
  // BEFORE: signals = all CONFIRMED forever -> stale BTC 51810 / XAUUSD 3744 stuck.
  // NOW: signals split by lifecycle. CONFIRMED lives in PREVIOUSLY_CONFIRMED, NOT in LIVE.
  // LIVE = fresh TESTING / WAITING that could become CONFIRMED next scan.
  const printedSignals = scannerRows.filter(
    (r) => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry
  );
  const selectedConfirmed = data && data.status === 'CONFIRMED' && data.entry ? [data] : [];
  const allSignals = [
    ...printedSignals,
    ...selectedConfirmed.filter((s) => !printedSignals.find((p) => p.symbol === s.symbol)),
  ];
  // Attach lifecycle to every signal so tabs work even for old cached rows
  const allSignalsWithLifecycle = allSignals.map(s => ({ ...s, lifecycle: lifecycleOf(s) }));
  const signalsLive = allSignalsWithLifecycle.filter(s => s.lifecycle === 'LIVE');
  const signalsPrev = allSignalsWithLifecycle.filter(s => s.lifecycle === 'PREVIOUSLY_CONFIRMED');
  const signalsInv = allSignalsWithLifecycle.filter(s => s.lifecycle === 'PREVIOUSLY_INVALIDATED');
  // Default view: Previously Confirmed is where CONFIRMED actually lives now.
  // LIVE tab shows fresh candidates, NOT old CONFIRMED.
  const signals = signalsTab === 'LIVE' ? signalsLive : signalsTab === 'PREVIOUSLY_INVALIDATED' ? signalsInv : signalsPrev;
  // For cached-Gemini fallback, use any CONFIRMED for selected symbol regardless of tab
  const cachedForSelected = allSignalsWithLifecycle.find((s) => s.symbol === selected.symbol);

  // ===== CACHED-GEMINI FALLBACK FOR LIVE ANALYSIS =====
  const isEngineFallback =
    !!data &&
    !data.geminiMTF &&
    !data.geminiSR?.length &&
    !data.geminiSMC?.length;
  const liveData = (isEngineFallback && cachedForSelected)
    ? {
        ...data,
        geminiMTF: cachedForSelected.geminiMTF ?? cachedForSelected.mtf ?? data.geminiMTF,
        geminiSR: cachedForSelected.geminiSR ?? cachedForSelected.supportResistance ?? cachedForSelected.levels ?? data.geminiSR,
        geminiSMC: cachedForSelected.geminiSMC ?? cachedForSelected.smc ?? data.geminiSMC,
        score20: cachedForSelected.score20 ?? data.score20,
        score: cachedForSelected.score ?? data.score,
        scoreBreakdown: cachedForSelected.scoreBreakdown ?? data.scoreBreakdown,
        aiExplanation: cachedForSelected.aiExplanation ?? cachedForSelected.explanation ?? data.aiExplanation,
        reasoningFor: cachedForSelected.reasoningFor ?? data.reasoningFor,
        reasoningAgainst: cachedForSelected.reasoningAgainst ?? data.reasoningAgainst,
        finalDecision: cachedForSelected.finalDecision ?? data.finalDecision,
        entryModel: cachedForSelected.entryModel ?? data.entryModel,
        source: 'cached-gemini (live at quota)',
      }
    : data;

  const isLegit = liveData?.status === 'CONFIRMED' || liveData?.status === 'TESTING';
  const mtfData = liveData?.geminiMTF || liveData?.mtf || null;
  const isGeminiMTF = !!liveData?.geminiMTF;
  const srData = liveData?.geminiSR || null;
  const isGeminiSR = !!liveData?.geminiSR?.length;
  const smcData = liveData?.geminiSMC || null;
  const isGeminiSMC = !!liveData?.geminiSMC?.length;
  const isVision = liveData?.source === 'gemini-decider-vision' || liveData?.source === 'cached-gemini (live at quota)' || isGeminiMTF || isGeminiSR || isGeminiSMC;

  const hasSignal = signals.length > 0;
  const showTesting = liveData && (liveData.status === 'TESTING' || (liveData.status === 'WAITING' && (liveData.score20 ?? liveData.score?.total ?? 0) >= 12));

  useEffect(() => {
    const load = async () => {
      try { const res = await fetchScanner(); setScannerRows(Array.isArray(res) ? res : res?.data || []); } catch {}
      try {
        const printed = await fetchSignals();
        if (printed.length) {
          setScannerRows((prev) => {
            const merged = [...prev];
            for (const p of printed) {
              const i = merged.findIndex((r) => r.symbol === p.symbol);
              if (i >= 0) merged[i] = { ...merged[i], ...p };
              else merged.push(p);
            }
            return merged;
          });
        }
      } catch {}
      try {
        const h = await fetchHistory();
        const trades = Array.isArray(h) ? h : (h?.trades || h?.data || []);
        setHistory(trades);
        if (h?.stats) setHistoryStats(h.stats);
      } catch {}
    };
    load();
    const t = setInterval(load, 300000);
    return () => clearInterval(t);
  }, []);

  // ===== INTEGRATED: LIVE PRICE — WebSocket, NO Gemini, NO fetch =====
  // This is what makes scanner + selected price tick every second.
  // Before this, price only moved when fetchScanner (5 min) or chart reload happened.
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      setSelected(prev => prev.symbol === tick.symbol ? { ...prev, price: tick.price } : prev);
      setScannerRows(prev => prev.map(r => r.symbol === tick.symbol ? { ...r, price: tick.price, currentPrice: tick.price } : r));
    });
    return stop;
  }, []);

  const handleSelect = (m) => {
    setSelected(m);
    setPage('live');
  };

  const go = (id) => { setPage(id); setMenuOpen(false); };
  const activeCount = scannerRows.filter(r => geminiStatus(r) === 'TESTING' || geminiStatus(r) === 'CONFIRMED').length;
  const confirmedCount = scannerRows.filter(r => geminiStatus(r) === 'CONFIRMED').length;
  const wins = historyStats.wins ?? history.filter(t => t.result === 'WIN').length;
  const totalTrades = historyStats.closed ?? history.filter(t => ['WIN','LOSS'].includes(t.result)).length;
  const wrLabel = totalTrades > 0 ? `${((wins / totalTrades) * 100).toFixed(1)}% WR` : 'No live trades yet';
  const historyRRs = history.filter(t => typeof t.rr === 'number' && t.rr > 0).map(t => t.rr);
  const confirmedRRs = scannerRows.filter(r => geminiStatus(r) === 'CONFIRMED').map(r => Number(r.rr)).filter(v => Number.isFinite(v) && v > 0);
  const rrs = historyRRs.length ? historyRRs : confirmedRRs;
  const avgRR = rrs.length ? `${(rrs.reduce((a, b) => a + b, 0) / rrs.length).toFixed(2)}R` : '—';
  const avgRRSub = rrs.length ? (historyRRs.length ? 'Closed trades' : 'Confirmed signals') : 'No trades yet';

  const normalizeDir = (v) => {
    if (!v) return null;
    const s = String(v).toLowerCase();
    if (s === 'bullish' || s === 'buy' || s === 'long' || s === 'uptrend' || s === 'up') return 'Bullish';
    if (s === 'bearish' || s === 'sell' || s === 'short' || s === 'downtrend' || s === 'down') return 'Bearish';
    return null;
  };
  const geminiDir = (r) => normalizeDir(
    r.bias ||
    r.htfBias ||
    r.geminiMTF?.['4H']?.direction ||
    r.geminiMTF?.['1H']?.direction ||
    r['4hBias'] ||
    r.bias4h ||
    r.trend ||
    r.direction ||
    r.structure
  );
  const bullCount = scannerRows.filter(r => geminiDir(r) === 'Bullish').length;
  const bearCount = scannerRows.filter(r => geminiDir(r) === 'Bearish').length;
  const sentiment = bullCount > bearCount ? 'Bullish' : bearCount > bullCount ? 'Bearish' : 'Neutral';
  const stats = [
    ['Markets Monitored', String(scannerRows.length || 6), 'Free plan'],
    ['Active Setups', String(activeCount), activeCount ? 'Live' : 'No setup'],
    ['Confirmed Signals', String(confirmedCount), 'Live'],
    ['Winning Trades', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel],
    ['Avg Risk : Reward', avgRR, avgRRSub],
    ['Market Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`],
  ];

  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="w-10 h-10 bg-[#1A1815] rounded-[12px] flex items-center justify-center font-serif font-bold text-white text-[18px]">S</div>
        <div className="flex-1">
          <p className="font-serif font-semibold text-[17px] leading-none tracking-tight">SMC Intelligence</p>
          <p className="text-[12px] text-[#6B655A] mt-1">Institutional Terminal</p>
        </div>
        <button onClick={() => setMenuOpen(false)} className="lg:hidden p-2 rounded-full hover:bg-[#FAF7F2]"><X size={18} /></button>
      </div>
      <nav className="mt-8 space-y-1 flex-1">
        {NAV.map(n => { const Icon = n.icon; return <button key={n.id} onClick={() => go(n.id)} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium ${page === n.id ? 'bg-[#1A1815] text-white' : 'text-[#6B655A] hover:text-[#1A1815] hover:bg-[#FAF7F2]'}`}><Icon size={17} />{n.label}</button>; })}
      </nav>
      <div className="space-y-3 border-t border-[#E8E0D3] pt-4 text-[12px]">
        <div className="flex justify-between"><span className="text-[#6B655A]">API Connection</span><span className={`flex items-center gap-1.5 font-medium ${live ? 'text-[#1A1815]' : 'text-[#A98A4A]'}`}><CircleDot size={12} />{live ? 'Live' : 'Mock'}</span></div>
        <div className="flex justify-between"><span className="text-[#6B655A]">Gemini AI</span><span className="text-[#1A1815] font-medium">3.5 Flash Lite • Decider{isVision ? ' • Vision' : ''}</span></div>
        <div className="flex justify-between"><span className="text-[#6B655A]">Decision</span><span className="text-[#1A1815] font-medium">{liveData?.source === 'gemini-decider-vision' ? 'Gemini Vision' : liveData?.source === 'cached-gemini (live at quota)' ? 'Gemini (cached)' : liveData?.source === 'gemini-decider' ? 'Gemini' : liveData?.source === 'gemini-failed-hold' ? 'Hold — Gemini down' : liveData?.source || '—'}</span></div>
        {liveData?.alertType && liveData.alertType !== 'NO ALERT' && (
          <div className="flex justify-between"><span className="text-[#6B655A]">Zone Alert</span><span className="text-[#1A1815] font-medium text-right">{liveData.alertType}</span></div>
        )}
        <div className="flex items-center gap-2 pt-1">
          <div className="w-8 h-8 rounded-full bg-[#1A1815] flex items-center justify-center text-[12px] text-white font-semibold">V</div>
          <div><p className="leading-none font-medium">Victor Verde</p><p className="text-[11px] text-[#6B655A] mt-0.5">Analyst</p></div>
          <span className="ml-auto text-[#A8A094]">v1.0.0</span>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1A1815] flex font-sans">
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-white border-r border-[#E8E0D3] p-5 sticky top-0 h-screen">{sidebarContent}</aside>
      {menuOpen && (
        <>
          <div className="fixed inset-0 bg-black/40 z-40 lg:hidden" onClick={() => setMenuOpen(false)} />
          <aside className="fixed left-0 top-0 bottom-0 w-[280px] max-w-[85vw] bg-white z-50 p-5 flex flex-col lg:hidden shadow-2xl">{sidebarContent}</aside>
        </>
      )}
      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-30 bg-[#FAF7F2]/85 backdrop-blur-xl border-b border-[#E8E0D3] px-3 sm:px-4 lg:px-6 py-3 sm:py-4 flex items-center gap-2 sm:gap-3">
          <button onClick={() => setMenuOpen(true)} className="lg:hidden w-9 h-9 shrink-0 flex items-center justify-center rounded-full bg-white border border-[#E8E0D3]"><Menu size={18} /></button>
          <div className="flex items-center gap-2 bg-white border border-[#E8E0D3] rounded-full px-3 sm:px-4 py-2 sm:py-2.5 flex-1 max-w-[420px] min-w-0"><Search size={16} className="text-[#A8A094] shrink-0" /><input placeholder="Search markets..." className="bg-transparent outline-none text-[13px] w-full placeholder:text-[#A8A094]" /></div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3 py-1.5 bg-[#1A1815] text-white rounded-full font-semibold whitespace-nowrap">Session: London</span>
            <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-medium whitespace-nowrap ${live ? 'bg-white border-[#E8E0D3] text-[#1A1815]' : 'bg-[#C6A664]/10 border-[#C6A664]/30 text-[#A98A4A]'}`}><span className="w-2 h-2 bg-[#5A7A5A] rounded-full animate-pulse" />{live ? 'Live • OANDA + Binance' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto shrink-0"><AlertBell symbol={selected.symbol} /></div>
          <div className="w-9 h-9 shrink-0 rounded-full bg-[#1A1815] flex items-center justify-center text-white text-[13px] font-semibold">V</div>
        </header>
        <main className="p-3 sm:p-4 lg:p-6 max-w-[1500px] mx-auto space-y-4 sm:space-y-5">
          {page === 'tracker' && <TradeTracker />}
          {page === 'backtest' && <BacktestPage />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'analytics' && <Analytics />}
          {(page === 'overview' || page === 'scanner' || page === 'live' || page === 'signals') && (<>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              {stats.map(([l, v, s]) => (
                <div key={l} className="card p-4 sm:p-5 min-w-0 overflow-hidden"><p className="text-[11px] uppercase tracking-[0.12em] text-[#A8A094] font-semibold truncate">{l}</p><p className="font-serif text-[26px] sm:text-[28px] font-semibold tracking-tight mt-2 tabular whitespace-nowrap">{v}</p><p className="text-[12px] text-[#6B655A] mt-1 truncate">{s}</p></div>
              ))}
            </div>
            <Scanner onSelect={handleSelect} selected={selected} />
            <div className="grid lg:grid-cols-[1fr_320px] gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="font-serif font-semibold tracking-tight text-[17px] sm:text-[18px]">Live Analysis — {selected.symbol}</h2>
                  <div className="flex gap-1 bg-white border border-[#E8E0D3] rounded-full p-1 overflow-x-auto max-w-full">{['30m', '1H', '4H'].map(t => <button key={t} onClick={() => setTf(t)} className={`px-2.5 sm:px-3 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap ${t === tf ? 'bg-[#1A1815] text-white' : 'text-[#6B655A] hover:text-[#1A1815]'}`}>{t}</button>)}</div>
                </div>
                {!liveData && loading ? (
                  <div className="card h-[360px] sm:h-[460px] flex items-center justify-center text-[#6B655A] text-[13px] px-4 text-center">Loading live candles from {selected.symbol}...</div>
                ) : (
                  <ChartPanel symbol={selected.symbol} tf={tf} analysis={liveData} />
                )}
              </div>
              <div className="space-y-4">
                <div className="card p-5 h-fit"><h3 className="font-serif font-semibold tracking-tight text-[15px]">Multi-Timeframe Analysis {isGeminiMTF && <span className="text-[11px] text-violet-600 font-sans font-medium">• Gemini Vision</span>}</h3>
                  <div className="mt-4 space-y-3">{mtfData ? Object.entries(mtfData).map(([tfName, r]) => (
                    <div key={tfName} className="border border-[#E8E0D3] rounded-xl p-3.5 bg-[#FAF7F2]/60"><div className="flex justify-between items-center"><span className="font-serif font-semibold text-[13px]">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-[#6B655A] mt-1.5">{r.trend || '—'} • {r.structure || '—'}</p>{r.note ? <p className="text-[11px] text-[#6B655A] mt-1 leading-relaxed">{r.note}</p> : <p className="text-[11px] text-[#A8A094] mt-1 tabular">{isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}</p>}</div>
                  )) : <p className="text-[12px] text-[#6B655A] mt-3">Gemini is reading the chart...</p>}</div>
                </div>
                <div className="card p-5"><h3 className="font-serif font-semibold tracking-tight text-[15px]">Support / Resistance {isGeminiSR && <span className="text-[11px] text-violet-600 font-sans font-medium">• Gemini Vision</span>}</h3>
                  {isLegit && liveData?.htfSRBlocked && (<div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-xl text-[12px] text-red-700">⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}</div>)}
                  {isLegit && liveData?.srConfluence?.atSR && (<div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[12px] text-emerald-700">★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})</div>)}
                  {isLegit && liveData?.srRejection?.rejected && (<div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-xl text-[12px] text-blue-700">↩ {liveData.srRejection.reason}</div>)}
                  <div className="mt-4 space-y-2">
                    {isGeminiSR ? srData.map((z, i) => (<div key={`g-${i}`} className="flex justify-between text-[12px]"><span className={z.type === 'RESISTANCE' ? 'text-[#8E3B3B] font-medium' : 'text-[#5A7A5A] font-medium'}>Gemini {z.tf || ''} {z.type}</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || ''}</span></div>)) : (<>
                      {(liveData?.srWeekly || []).map((z, i) => (<div key={`w-${i}`} className="flex justify-between text-[12px]"><span className="text-purple-600 font-medium">Weekly {z.type} (engine)</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>))}
                      {(liveData?.srDaily || []).map((z, i) => (<div key={`d-${i}`} className="flex justify-between text-[12px]"><span className="text-orange-600 font-medium">Daily {z.type} (engine)</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>))}
                      {(liveData?.srZones || []).map((z, i) => (<div key={`m-${i}`} className="flex justify-between text-[12px]"><span className="text-zinc-600 font-medium">30m {z.type} (engine)</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>))}
                    </>)}
                    {!(isGeminiSR || liveData?.srZones?.length || liveData?.srDaily?.length || liveData?.srWeekly?.length) && <p className="text-[12px] text-[#6B655A]">Gemini found no SR that matters on this chart.</p>}
                  </div>
                </div>
              </div>
            </div>
            <div className="grid lg:grid-cols-[1fr_380px] gap-4">
              <div className="space-y-3 min-w-0">
                {liveData?.reactionZones?.length > 0 && (
                  <div className="card p-4 sm:p-5">
                    <div className="flex flex-wrap justify-between gap-2">
                      <h3 className="font-serif font-semibold tracking-tight text-[15px]">Reaction Zones — Live</h3>
                      {liveData?.alertType && liveData.alertType !== 'NO ALERT' && <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : liveData.alertType.includes('BEARISH') || liveData.alertType === 'SELL SIGNAL' ? 'red' : 'amber'}>{liveData.alertType}</Badge>}
                    </div>
                    {liveData?.alertReason && <p className="text-[12px] text-[#6B655A] mt-1">{liveData.alertReason}</p>}
                    <div className="mt-3 space-y-2">
                      {liveData.reactionZones.map((z) => (
                        <div key={z.id} className={`flex justify-between gap-3 border rounded-xl p-3 text-[12px] ${liveData.activeZone?.id === z.id ? 'border-[#1A1815] bg-[#FAF7F2]' : 'border-[#E8E0D3]'}`}>
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{z.name} <span className="text-[#A8A094] font-normal">• {z.timeframe}</span></p>
                            <p className="text-[#6B655A] mt-0.5 truncate">{z.whyItMatters}</p>
                            <p className="text-[11px] text-[#A8A094] mt-0.5">Touches: {z.touches} • {z.freshness} • Dist: {fmt(selected.symbol, z.distanceToPrice)}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge>
                            <p className="font-mono tabular mt-1">{fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}</p>
                            <p className="text-[11px] text-[#A8A094]">{z.quality} • Mid {fmt(selected.symbol, z.midpoint)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                    {liveData?.signalType && <p className="text-[11px] text-[#A8A094] mt-2">Signal type: {liveData.signalType} {liveData.activeZone ? `• Active zone: ${liveData.activeZone.name}` : ''}</p>}
                  </div>
                )}
                {/* ===== AI TRADE SIGNALS — NOW WITH LIFECYCLE TABS ===== */}
                <h2 className="font-serif font-semibold tracking-tight text-[17px] sm:text-[18px]">AI Trade Signals — Gemini 3.5 Flash Lite (Decider)</h2>
                <div className="flex gap-1 flex-wrap">
                  {[
                    { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` },
                    { key: 'LIVE', label: `Live • ${signalsLive.length}` },
                    { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` },
                  ].map(t => (
                    <button key={t.key} onClick={() => setSignalsTab(t.key)} className={`px-3 py-1.5 text-[12px] font-semibold rounded-full border whitespace-nowrap ${signalsTab === t.key ? 'bg-[#1A1815] text-white border-[#1A1815]' : 'bg-white text-[#6B655A] border-[#E8E0D3]'}`}>{t.label}</button>
                  ))}
                </div>
                <p className="text-[11px] text-[#A8A094]">
                  {signalsTab === 'PREVIOUSLY_CONFIRMED' && 'Old CONFIRMED signals being tracked for TP1 / TP2 / SL. They do NOT block Live scanner.'}
                  {signalsTab === 'LIVE' && 'Fresh setups that could become CONFIRMED next scan.'}
                  {signalsTab === 'PREVIOUSLY_INVALIDATED' && 'SL hit / TP2 hit / Expired. History only.'}
                </p>
                {!hasSignal && (
                  <div className="card p-6 sm:p-8 text-center">
                    <p className="font-serif font-semibold text-[16px]">
                      {signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'No Previously Confirmed right now.' : signalsTab === 'LIVE' ? 'No Live setups right now.' : 'No Previously Invalidated yet.'}
                    </p>
                    <p className="text-[12px] text-[#6B655A] mt-2">{liveData?.reason || 'Gemini scans the chart image + candles + your prompt every cycle. Engine is hints only — it cannot CONFIRM.'}</p>
                    {liveData?.alertReason && <p className="text-[12px] text-[#A98A4A] mt-1">{liveData.alertType}: {liveData.alertReason}</p>}
                    {liveData?.reasoningAgainst && <p className="text-[12px] text-[#8E3B3B] mt-2">Against: {liveData.reasoningAgainst}</p>}
                    {liveData?.missingConditions?.length > 0 && (
                      <div className="mt-3 text-left max-w-[420px] mx-auto"><p className="text-[11px] uppercase tracking-wider text-[#A8A094] font-semibold">Missing for CONFIRMED</p><ul className="mt-1.5 space-y-1 text-[12px] text-left">{liveData.missingConditions.map((m, i) => <li key={i}>• {m}</li>)}</ul></div>
                    )}
                    {liveData?.gates && (
                      <div className="mt-4 text-left max-w-[420px] mx-auto space-y-1.5 text-[12px]">
                        <div className="flex justify-between"><span>BOS / CHoCH (hint)</span><span>{liveData.gates.bos ? '✅ Pass' : '❌ Fail'}</span></div>
                        <div className="flex justify-between"><span>Price at HTF Zone (hint)</span><span>{liveData.gates.atZone ? '✅ Pass' : '❌ Fail — waiting for retracement'}</span></div>
                        <div className="flex justify-between"><span>Displacement (hint)</span><span>{liveData.gates.displacement ? '✅ Pass' : '❌ Fail'}</span></div>
                        <div className="flex justify-between"><span>Sweep + Reversal (hint)</span><span>{liveData.gates.sweepReversal ? '✅ Pass' : '❌ Fail'}</span></div>
                        <div className="flex justify-between"><span>HTF SR Blocks TP</span><span>{liveData.gates.htfSRBlocked ? '⛔ BLOCKED' : '✅ Clear'}</span></div>
                        <div className="flex justify-between"><span>Entry Model</span><span>{liveData.gates.entryModel || liveData.entryModel || '—'}</span></div>
                      </div>
                    )}
                    <p className="text-[11px] text-[#A8A094] mt-2 tabular">Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}</p>
                    {liveData?.geminiError && <p className="text-[11px] text-red-600 mt-1">Gemini error: {liveData.geminiError}</p>}
                  </div>
                )}
                {hasSignal && signals.map(s => (
                  <button key={`${s.symbol}-${s.entry}`} onClick={() => setOpenSignal(s)} className="card p-4 sm:p-5 !border-[#1A1815] border-2 text-left w-full block hover:shadow-md transition cursor-pointer">
                    <div className="flex flex-wrap gap-2 justify-between"><div className="flex items-center gap-2 flex-wrap"><span className="font-serif font-semibold">{s.symbol}</span><Badge tone={signalSide(s) === 'LONG' ? 'green' : 'red'}>{signalSide(s)}</Badge><Badge tone="green">{s.validatedStatus || s.status}</Badge>{s.srConfluence?.atSR && <Badge tone="amber">★ SR Confluence</Badge>}</div><span className="text-[11px] text-[#A8A094]">{s.source}</span></div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-[12px]"><div><p className="text-[#A8A094]">Entry</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.entry)}</p></div><div><p className="text-[#A8A094]">SL</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.sl)}</p></div><div><p className="text-[#A8A094]">TP1 / TP2</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.tp1)} / {fmt(s.symbol, s.tp2)}</p></div><div><p className="text-[#A8A094]">R:R • Score</p><p className="font-mono font-semibold tabular mt-0.5">{s.rr}R • {scoreLabel(s)}</p></div></div>
                    <p className="text-[13px] text-[#3A352E] mt-4 leading-relaxed line-clamp-2 break-words">{s.aiExplanation || s.explanation}</p>
                    <p className="text-[12px] text-[#A98A4A] mt-2">Tap for full analysis →</p>
                  </button>
                ))}
                {openSignal && (
                  <>
                    <div className="fixed inset-0 bg-black/40 z-50" onClick={() => setOpenSignal(null)} />
                    <div className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-white z-50 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
                      <div className="flex justify-between items-center p-4 border-b border-[#E8E0D3]">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-serif font-semibold text-[16px]">{openSignal.symbol}</span>
                          <Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : 'red'}>{signalSide(openSignal)}</Badge>
                          <Badge tone="green">{openSignal.validatedStatus || openSignal.status}</Badge>
                        </div>
                        <button onClick={() => setOpenSignal(null)} className="p-2 rounded-full hover:bg-[#FAF7F2]"><X size={18} /></button>
                      </div>
                      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 break-words">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                          <div><p className="text-[#A8A094]">Entry</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.entry)}</p></div>
                          <div><p className="text-[#A8A094]">SL</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.sl)}</p></div>
                          <div><p className="text-[#A8A094]">TP1 / TP2</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.tp1)} / {fmt(openSignal.symbol, openSignal.tp2)}</p></div>
                          <div><p className="text-[#A8A094]">R:R • Score</p><p className="font-mono font-semibold tabular">{openSignal.rr}R • {scoreLabel(openSignal)}</p></div>
                        </div>
                        <p className="text-[13px] text-[#3A352E] leading-relaxed whitespace-pre-wrap break-words">{openSignal.aiExplanation || openSignal.explanation}</p>
                        {openSignal.reasoningFor && <p className="text-[12px] text-[#5A7A5A]"><b>For:</b> {openSignal.reasoningFor}</p>}
                        {openSignal.reasoningAgainst && <p className="text-[12px] text-[#8E3B3B]"><b>Against:</b> {openSignal.reasoningAgainst}</p>}
                        {openSignal.invalidation && <p className="text-[12px] text-[#6B655A]"><b>Invalidation:</b> {openSignal.invalidation}</p>}
                        {openSignal.finalDecision && <p className="text-[12px] font-semibold">Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}</p>}
                        {openSignal.activeZone && <p className="text-[12px]"><b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}</p>}
                        {openSignal.scoreBreakdown && <p className="text-[11px] text-[#A8A094] tabular">Breakdown: {Object.entries(openSignal.scoreBreakdown).map(([k, v]) => `${k}:${v}`).join(' • ')}</p>}
                        <p className="text-[11px] text-[#A98A4A]">{openSignal.riskNote}</p>
                        <p className="text-[11px] text-[#A8A094]">Analysis only, not a recommendation.</p>
                      </div>
                    </div>
                  </>
                )}
              </div>
              <div className="space-y-4">
                {liveData && <QualityScore q={liveData?.score} score20={liveData?.score20} scoreBreakdown={liveData?.scoreBreakdown} />}
                <div className="card p-5"><h3 className="font-serif font-semibold tracking-tight text-[15px]">SMC Breakdown — {selected.symbol} {isGeminiSMC && <span className="text-[11px] text-violet-600 font-sans font-medium">• Gemini Vision</span>}</h3>
                  {isGeminiSMC ? smcData.map((group) => (
                    <div key={group.title} className="mt-5"><p className="text-[11px] uppercase tracking-wider text-[#A8A094] font-semibold">{group.title}</p><div className="mt-2.5 space-y-2">{(group.items || []).map(i => (<div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-[#1A1815]" /> : <X size={14} className="text-[#D8CFC0]" />}<span className={i.ok ? 'text-[#1A1815]' : 'text-[#A8A094]'}>{i.label}</span></div>))}</div></div>
                  )) : (<>
                    {[['Market Structure', [{ label: `${liveData?.structure?.type || '—'} ${liveData?.structure?.direction || ''}`, ok: !!liveData?.structure?.valid }, { label: `Trend: ${liveData?.trend || '—'}`, ok: liveData?.trend !== 'RANGE' }]], ['Liquidity', [{ label: `Swept: ${liveData?.liquidity?.swept || 'None'}`, ok: !!liveData?.liquidity?.swept }, { label: `Equal Highs: ${liveData?.liquidity?.equalHighs?.length || 0}`, ok: true }]], ['Institutional Zones', [{ label: `OB: ${liveData?.orderBlocks?.[0]?.type || 'None'}`, ok: !!liveData?.orderBlocks?.length }, { label: `FVG: ${liveData?.fvgs?.length || 0} active`, ok: !!liveData?.fvgs?.length }]], ['Support / Resistance', [{ label: isLegit && liveData?.srConfluence?.atSR ? `★ OB at ${liveData.srConfluence.type} ${fmt(selected.symbol, liveData.srConfluence.zone?.price)} (${liveData.srConfluence.touches}x)` : 'OB not at SR', ok: !!(isLegit && liveData?.srConfluence?.atSR) }, { label: isLegit && liveData?.srRejection?.rejected ? `↩ Rejected from SR: ${liveData.srRejection.reason}` : 'No SR rejection', ok: !!(isLegit && liveData?.srRejection?.rejected) }, { label: isLegit && liveData?.htfSRBlocked ? `⛔ HTF SR blocks TP: ${liveData.htfSRBlockingZone?.tf} ${fmt(selected.symbol, liveData.htfSRBlockingZone?.price)}` : 'HTF SR clear - TP not blocked', ok: !(isLegit && liveData?.htfSRBlocked) }]], ['Confirmation', [{ label: `Displacement: ${liveData?.displacement?.isDisplacement ? 'Yes' : 'No'}`, ok: !!liveData?.displacement?.isDisplacement }, { label: `Engulfing: ${liveData?.engulfing?.type || 'None'}`, ok: !!liveData?.engulfing?.type }, { label: `Rejection`, ok: !!(liveData?.rejection?.bullish || liveData?.rejection?.bearish || (isLegit && liveData?.srRejection?.rejected)) }]],].map(([title, arr]) => (
                      <div key={title} className="mt-5"><p className="text-[11px] uppercase tracking-wider text-[#A8A094] font-semibold">{title} (engine)</p><div className="mt-2.5 space-y-2">{arr.map(i => (<div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-[#1A1815]" /> : <X size={14} className="text-[#D8CFC0]" />}<span className={i.ok ? 'text-[#1A1815]' : 'text-[#A8A094]'}>{i.label}</span></div>))}</div></div>
                    ))}
                  </>)}
                  <div className="mt-5 flex gap-2 p-3 bg-[#FAF7F2] border border-[#E8E0D3] rounded-xl text-[11px] text-[#6B655A]"><AlertTriangle size={14} className="shrink-0" /> Gemini 3.5 Flash Lite is the decider — it sees the live chart image. Engine is hints only. Not a trade recommendation. Validate with risk management.</div>
                </div>
              </div>
            </div>
            <Analytics />
          </>)}
          <p className="text-center text-[11px] text-[#A8A094] pb-4">SMC Intelligence v1.0.0 • Gemini 3.5 Flash Lite (Decider + Vision) • OANDA + Binance • No Yahoo</p>
        </main>
      </div>
    </div>
  );
}