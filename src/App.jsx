import { useState, useEffect, useMemo } from 'react';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu, ChevronRight, ArrowUpRight } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore, { QualityScoreList } from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import TradeTracker from './pages/TradeTracker';
import { useLiveAnalysis } from './hooks/useLiveAnalysis';
import { fetchScanner, fetchHistory, fetchSignals, connectLivePrices } from './lib/api';

const NAV = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'scanner', label: 'Scanner', icon: ScanSearch },
  { id: 'live', label: 'Live Analysis', icon: CandlestickChart },
  { id: 'signals', label: 'Signals', icon: Zap },
  { id: 'history', label: 'History', icon: History },
  { id: 'tracker', label: 'Tracker', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const FALLBACK_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];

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
function lifecycleOf(r) {
  if (r?.lifecycle) return r.lifecycle;
  if (r?._movedToInvalidated || r?.validatedStatus === 'INVALIDATED' || r?.status === 'INVALIDATED' || r?.status === 'EXPIRED' || r?.status === 'TP2_HIT') return 'PREVIOUSLY_INVALIDATED';
  if ((r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry) return 'PREVIOUSLY_CONFIRMED';
  return 'LIVE';
}
function signalSide(s) {
  const v = String(s?.side || s?.direction || s?.finalDecision || s?.bias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long') || v.includes('up')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short') || v.includes('down')) return 'SHORT';
  return 'SHORT';
}

// ===== PASSED + MISSING — shared by Signals empty state, SignalCard, Live, and Modal =====
function PassedMissing({ d, compact = false }) {
  const passed = d?.passedConditions || [];
  const missing = d?.missingConditions || [];
  if (!passed.length && !missing.length) return null;
  return (
    <div className={`grid sm:grid-cols-2 gap-3 text-left ${compact ? 'mt-3' : 'mt-4'}`}>
      <div className="bg-[#5A7A5A]/5 border border-[#5A7A5A]/20 rounded-xl p-3">
        <p className="text-[11px] uppercase tracking-wider text-[#5A7A5A] font-semibold">✅ Passed for CONFIRMED ({passed.length})</p>
        {passed.length ? (
          <ul className="mt-1.5 space-y-1 text-[12px]">{passed.map((m, i) => <li key={i} className="flex gap-1.5"><span className="text-[#5A7A5A]">✓</span><span>{m}</span></li>)}</ul>
        ) : <p className="text-[12px] text-[#A8A094] mt-1.5">Nothing passed yet.</p>}
      </div>
      <div className="bg-[#8E3B3B]/5 border border-[#8E3B3B]/20 rounded-xl p-3">
        <p className="text-[11px] uppercase tracking-wider text-[#8E3B3B] font-semibold">❌ Missing for CONFIRMED ({missing.length})</p>
        {missing.length ? (
          <ul className="mt-1.5 space-y-1 text-[12px]">{missing.map((m, i) => <li key={i} className="flex gap-1.5"><span className="text-[#8E3B3B]">✕</span><span>{m}</span></li>)}</ul>
        ) : <p className="text-[12px] text-[#5A7A5A] mt-1.5 font-medium">All checks passed — should be CONFIRMED next scan.</p>}
      </div>
    </div>
  );
}
function SignalCard({ s, onOpen }) {
  return (
    <button onClick={() => onOpen(s)} className="card p-4 text-left w-full block hover:shadow-md transition cursor-pointer group">
      <div className="flex flex-wrap gap-2 justify-between">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-serif font-semibold">{s.symbol}</span>
          <Badge tone={signalSide(s) === 'LONG' ? 'green' : 'red'}>{signalSide(s)}</Badge>
          <Badge tone="green">{s.validatedStatus || s.status}</Badge>
          {s.srConfluence?.atSR && <Badge tone="amber">★ SR Confluence</Badge>}
          {(s.passedConditions?.length || 0) > 0 && <Badge tone="green">✓ {s.passedConditions.length} passed</Badge>}
          {(s.missingConditions?.length || 0) > 0 && <Badge tone="amber">✕ {s.missingConditions.length} missing</Badge>}
        </div>
        <span className="flex items-center gap-1 text-[11px] text-[#A8A094]">Details <ChevronRight size={12} className="group-hover:translate-x-0.5 transition" /></span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-[12px]">
        <div><p className="text-[#A8A094]">Entry</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.entry)}</p></div>
        <div><p className="text-[#A8A094]">SL</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.sl)}</p></div>
        <div><p className="text-[#A8A094]">TP1 / TP2</p><p className="font-mono font-semibold tabular mt-0.5">{fmt(s.symbol, s.tp1)} / {fmt(s.symbol, s.tp2)}</p></div>
        <div><p className="text-[#A8A094]">R:R • Score</p><p className="font-mono font-semibold tabular mt-0.5">{s.rr}R • {scoreLabel(s)}</p></div>
      </div>
      <p className="text-[13px] text-[#3A352E] mt-3 leading-relaxed line-clamp-2 break-words">{s.aiExplanation || s.explanation}</p>
      {/* Inline passed/missing on card — stops click propagation issues by rendering as div inside button is okay, keep compact */}
      {(s.passedConditions?.length || s.missingConditions?.length) ? (
        <div onClick={(e) => e.stopPropagation()} className="cursor-default">
          <PassedMissing d={s} compact />
        </div>
      ) : null}
    </button>
  );
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState({ symbol: 'XAUUSD', price: 2648 });
  const [tf, setTf] = useState('30m');
  const [openSignal, setOpenSignal] = useState(null);
  const [signalsTab, setSignalsTab] = useState('PREVIOUSLY_CONFIRMED');
  const [search, setSearch] = useState('');
  const shouldLoadLive = page === 'live';
  const { data, loading, live } = useLiveAnalysis(shouldLoadLive ? selected.symbol : null, tf);

  const [scannerRows, setScannerRows] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyStats, setHistoryStats] = useState({});

  const displayRows = useMemo(() => {
    const bySym = new Map();
    for (const sym of FALLBACK_SYMBOLS) {
      bySym.set(sym, { symbol: sym, price: 0, currentPrice: 0, score20: 0, status: 'WAITING', validatedStatus: 'WAITING' });
    }
    for (const r of scannerRows) {
      if (!r?.symbol) continue;
      bySym.set(r.symbol, { ...bySym.get(r.symbol), ...r });
    }
    if (bySym.has(selected.symbol)) {
      const cur = bySym.get(selected.symbol);
      bySym.set(selected.symbol, { ...cur, price: selected.price, currentPrice: selected.price });
    }
    return [...bySym.values()];
  }, [scannerRows, selected.symbol, selected.price]);

  const { allSignals, signalsLive, signalsPrev, signalsInv } = useMemo(() => {
    const printed = scannerRows.filter(r => (r?.validatedStatus || r?.status) === 'CONFIRMED' && r?.entry);
    const selConfirmed = data && data.status === 'CONFIRMED' && data.entry ? [data] : [];
    const all = [...printed, ...selConfirmed.filter(s => !printed.find(p => p.symbol === s.symbol))].map(s => ({ ...s, lifecycle: lifecycleOf(s) }));
    return { allSignals: all, signalsLive: all.filter(s => s.lifecycle === 'LIVE'), signalsPrev: all.filter(s => s.lifecycle === 'PREVIOUSLY_CONFIRMED'), signalsInv: all.filter(s => s.lifecycle === 'PREVIOUSLY_INVALIDATED') };
  }, [scannerRows, data]);

  const signals = signalsTab === 'LIVE' ? signalsLive : signalsTab === 'PREVIOUSLY_INVALIDATED' ? signalsInv : signalsPrev;
  const cachedForSelected = allSignals.find(s => s.symbol === selected.symbol);

  const isEngineFallback = !!data && !data.geminiMTF && !data.geminiSR?.length && !data.geminiSMC?.length;
  const liveData = (isEngineFallback && cachedForSelected) ? {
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
    passedConditions: cachedForSelected.passedConditions ?? data.passedConditions,
    missingConditions: cachedForSelected.missingConditions ?? data.missingConditions,
    source: 'cached-gemini (live at quota)',
  } : data;

  const isLegit = liveData?.status === 'CONFIRMED' || liveData?.status === 'TESTING';
  const mtfData = liveData?.geminiMTF || liveData?.mtf || null;
  const isGeminiMTF = !!liveData?.geminiMTF;
  const srData = liveData?.geminiSR || null;
  const isGeminiSR = !!liveData?.geminiSR?.length;
  const smcData = liveData?.geminiSMC || null;
  const isGeminiSMC = !!liveData?.geminiSMC?.length;
  const isVision = liveData?.source === 'gemini-decider-vision' || liveData?.source === 'cached-gemini (live at quota)' || isGeminiMTF || isGeminiSR || isGeminiSMC;
  const showTesting = liveData && (liveData.status === 'TESTING' || (liveData.status === 'WAITING' && (liveData.score20 ?? liveData.score?.total ?? 0) >= 12));

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetchScanner();
        const rows = Array.isArray(res) ? res : res?.data || [];
        if (rows.length) setScannerRows(rows);
      } catch {}
      try {
        const printed = await fetchSignals();
        if (printed.length) setScannerRows(prev => {
          const merged = [...prev];
          for (const p of printed) { const i = merged.findIndex(r => r.symbol === p.symbol); if (i >= 0) merged[i] = { ...merged[i], ...p }; else merged.push(p); }
          return merged;
        });
      } catch {}
      try { const h = await fetchHistory(); const trades = Array.isArray(h) ? h : (h?.trades || h?.data || []); setHistory(trades); if (h?.stats) setHistoryStats(h.stats); } catch {}
    };
    load();
    const t = setInterval(load, 300000);
    return () => clearInterval(t);
  }, []);

  // GLOBAL ALERTS: don't drop alerts, dispatch to AlertBell
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'alert') {
        window.dispatchEvent(new CustomEvent('smc-global-alert', { detail: tick }));
        return;
      }
      if (tick?.type && tick.type !== 'price') return;
      setSelected(prev => prev.symbol === tick.symbol ? { ...prev, price: tick.price } : prev);
      setScannerRows(prev => prev.map(r => r.symbol === tick.symbol ? { ...r, price: tick.price, currentPrice: tick.price } : r));
    });
    return stop;
  }, []);

  // GLOBAL ALERTS: clicking bell/toast jumps to that instrument
  useEffect(() => {
    const h = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      setSelected({ symbol: a.symbol, price: a.entry || a.price || 0 });
      setOpenSignal(null);
      setPage('live');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('smc-open-signal', h);
    return () => window.removeEventListener('smc-open-signal', h);
  }, []);

  const handleSelect = (m) => {
    const price = Number(m?.price) > 0 ? Number(m.price) : (selected.price || 0);
    setSelected({ symbol: m.symbol, price });
    setPage('live');
  };
  const go = (id) => { setPage(id); setMenuOpen(false); window.scrollTo({ top: 0 }); };

  const activeCount = scannerRows.filter(r => geminiStatus(r) === 'TESTING' || geminiStatus(r) === 'CONFIRMED').length;
  const confirmedCount = scannerRows.filter(r => geminiStatus(r) === 'CONFIRMED').length;
  const wins = historyStats.wins ?? history.filter(t => t.result === 'WIN').length;
  const totalTrades = historyStats.closed ?? history.filter(t => ['WIN','LOSS'].includes(t.result)).length;
  const wrLabel = totalTrades > 0 ? `${((wins / totalTrades) * 100).toFixed(1)}% WR` : 'No live trades yet';
  const historyRRs = history.filter(t => typeof t.rr === 'number' && t.rr > 0).map(t => t.rr);
  const confirmedRRs = scannerRows.filter(r => geminiStatus(r) === 'CONFIRMED').map(r => Number(r.rr)).filter(v => Number.isFinite(v) && v > 0);
  const rrs = historyRRs.length ? historyRRs : confirmedRRs;
  const avgRR = rrs.length ? `${(rrs.reduce((a,b) => a+b,0)/rrs.length).toFixed(2)}R` : '—';
  const avgRRSub = rrs.length ? (historyRRs.length ? 'Closed trades' : 'Confirmed signals') : 'No trades yet';
  const normalizeDir = (v) => { if (!v) return null; const s = String(v).toLowerCase(); if (['bullish','buy','long','uptrend','up'].includes(s)) return 'Bullish'; if (['bearish','sell','short','downtrend','down'].includes(s)) return 'Bearish'; return null; };
  const geminiDir = (r) => normalizeDir(r.bias || r.htfBias || r.geminiMTF?.['4H']?.direction || r.geminiMTF?.['1H']?.direction || r['4hBias'] || r.bias4h || r.trend || r.direction || r.structure);
  const bullCount = scannerRows.filter(r => geminiDir(r) === 'Bullish').length;
  const bearCount = scannerRows.filter(r => geminiDir(r) === 'Bearish').length;
  const sentiment = bullCount > bearCount ? 'Bullish' : bearCount > bullCount ? 'Bearish' : 'Neutral';
  const stats = [
    ['Markets Monitored', String(displayRows.length || 6), 'Free plan', 'scanner'],
    ['Active Setups', String(activeCount), activeCount ? 'Live' : 'No setup', 'scanner'],
    ['Confirmed Signals', String(confirmedCount), 'Live', 'signals'],
    ['Winning Trades', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel, 'history'],
    ['Avg Risk : Reward', avgRR, avgRRSub, 'analytics'],
    ['Market Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`, 'scanner'],
  ];
  const filteredScanner = search ? displayRows.filter(r => r.symbol.includes(search.toUpperCase())) : displayRows;
  const topScanner = [...filteredScanner].sort((a,b) => (b.score20 ?? b.score?.total ?? 0) - (a.score20 ?? a.score?.total ?? 0)).slice(0, 3);
  const topSignal = signalsPrev[0] || signalsLive[0] || null;

  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="w-10 h-10 bg-[#1A1815] rounded-[12px] flex items-center justify-center font-serif font-bold text-white text-[18px]">S</div>
        <div className="flex-1"><p className="font-serif font-semibold text-[17px] leading-none tracking-tight">SMC Intelligence</p><p className="text-[12px] text-[#6B655A] mt-1">Institutional Terminal</p></div>
        <button onClick={() => setMenuOpen(false)} className="lg:hidden p-2 rounded-full hover:bg-[#FAF7F2]"><X size={18} /></button>
      </div>
      <nav className="mt-8 space-y-1 flex-1">
        {NAV.map(n => { const Icon = n.icon; const badge = n.id === 'signals' ? signalsPrev.length : n.id === 'scanner' ? activeCount : null; return (
          <button key={n.id} onClick={() => go(n.id)} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium ${page === n.id ? 'bg-[#1A1815] text-white' : 'text-[#6B655A] hover:text-[#1A1815] hover:bg-[#FAF7F2]'}`}>
            <Icon size={17} />{n.label}
            {badge ? <span className={`ml-auto text-[11px] font-bold px-2 py-0.5 rounded-full ${page === n.id ? 'bg-white text-[#1A1815]' : 'bg-[#1A1815] text-white'}`}>{badge}</span> : null}
          </button>
        ); })}
      </nav>
      <div className="space-y-3 border-t border-[#E8E0D3] pt-4 text-[12px]">
        <div className="flex justify-between"><span className="text-[#6B655A]">API Connection</span><span className={`flex items-center gap-1.5 font-medium ${live ? 'text-[#1A1815]' : 'text-[#A98A4A]'}`}><CircleDot size={12} />{live ? 'Live' : 'Mock'}</span></div>
        <div className="flex justify-between"><span className="text-[#6B655A]">Gemini AI</span><span className="text-[#1A1815] font-medium">3.5 Flash Lite • Decider{isVision ? ' • Vision' : ''}</span></div>
        <div className="flex justify-between"><span className="text-[#6B655A]">Decision</span><span className="text-[#1A1815] font-medium text-right truncate max-w-[110px]">{liveData?.source || '—'}</span></div>
        <div className="flex items-center gap-2 pt-1">
          <div className="w-8 h-8 rounded-full bg-[#1A1815] flex items-center justify-center text-[12px] text-white font-semibold">V</div>
          <div><p className="leading-none font-medium">Victor Verde</p><p className="text-[11px] text-[#6B655A] mt-0.5">Analyst</p></div>
          <span className="ml-auto text-[#A8A094]">v1.0.0</span>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1A1815] flex font-sans pb-20 lg:pb-0">
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-white border-r border-[#E8E0D3] p-5 sticky top-0 h-screen">{sidebarContent}</aside>
      {menuOpen && (<><div className="fixed inset-0 bg-black/40 z-40 lg:hidden" onClick={() => setMenuOpen(false)} /><aside className="fixed left-0 top-0 bottom-0 w-[280px] max-w-[85vw] bg-white z-50 p-5 flex flex-col lg:hidden shadow-2xl">{sidebarContent}</aside></>)}

      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-30 bg-[#FAF7F2]/85 backdrop-blur-xl border-b border-[#E8E0D3] px-3 sm:px-4 lg:px-6 py-3 sm:py-4 flex items-center gap-2 sm:gap-3">
          <button onClick={() => setMenuOpen(true)} className="lg:hidden w-9 h-9 shrink-0 flex items-center justify-center rounded-full bg-white border border-[#E8E0D3]"><Menu size={18} /></button>
          <div className="flex items-center gap-2 bg-white border border-[#E8E0D3] rounded-full px-3 sm:px-4 py-2 sm:py-2.5 flex-1 max-w-[420px] min-w-0">
            <Search size={16} className="text-[#A8A094] shrink-0" />
            <input value={search} onChange={e => { setSearch(e.target.value); if (e.target.value && page !== 'scanner') setPage('scanner'); }} placeholder="Search markets... (jumps to Scanner)" className="bg-transparent outline-none text-[13px] w-full placeholder:text-[#A8A094]" />
          </div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3 py-1.5 bg-[#1A1815] text-white rounded-full font-semibold whitespace-nowrap">Session: London</span>
            <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-medium whitespace-nowrap ${live ? 'bg-white border-[#E8E0D3] text-[#1A1815]' : 'bg-[#C6A664]/10 border-[#C6A664]/30 text-[#A98A4A]'}`}><span className="w-2 h-2 bg-[#5A7A5A] rounded-full animate-pulse" />{live ? 'Live • OANDA + Binance' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto shrink-0"><AlertBell symbol={selected.symbol} onOpenSignal={(a) => { setSelected({ symbol: a.symbol, price: a.entry || a.price || selected.price }); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); }} /></div>
          <div className="w-9 h-9 shrink-0 rounded-full bg-[#1A1815] flex items-center justify-center text-white text-[13px] font-semibold">V</div>
        </header>

        <main className="p-3 sm:p-4 lg:p-6 max-w-[1500px] mx-auto space-y-4 sm:space-y-5">
          {page === 'overview' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {stats.map(([l, v, s, target]) => (
                  <button key={l} onClick={() => go(target)} className="card p-4 sm:p-5 min-w-0 overflow-hidden text-left hover:shadow-md transition cursor-pointer group">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-[#A8A094] font-semibold truncate">{l}</p>
                    <p className="font-serif text-[26px] sm:text-[28px] font-semibold tracking-tight mt-2 tabular whitespace-nowrap">{v}</p>
                    <p className="text-[12px] text-[#6B655A] mt-1 truncate flex items-center gap-1">{s} <ArrowUpRight size={12} className="opacity-0 group-hover:opacity-100 transition" /></p>
                  </button>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <section className="card p-5">
                  <div className="flex justify-between items-center"><h2 className="font-serif font-semibold text-[17px]">Top Signal</h2><button onClick={() => go('signals')} className="text-[12px] font-semibold underline">All signals →</button></div>
                  {topSignal ? <div className="mt-4"><SignalCard s={topSignal} onOpen={setOpenSignal} /></div> : <p className="text-[13px] text-[#6B655A] mt-4">No CONFIRMED yet. Scanner is watching for the next setup.</p>}
                </section>

                <section className="card p-5">
                  <div className="flex justify-between items-center"><h2 className="font-serif font-semibold text-[17px]">Top Scanner</h2><button onClick={() => go('scanner')} className="text-[12px] font-semibold underline">Full scanner →</button></div>
                  <div className="mt-4 space-y-2">
                    {topScanner.map(r => (
                      <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className="w-full flex items-center justify-between gap-2 border border-[#E8E0D3] rounded-xl px-3 py-2.5 text-left hover:bg-[#FAF7F2] transition">
                        <span className="flex items-center gap-2 min-w-0"><span className="font-serif font-semibold text-[13px]">{r.symbol}</span><Badge tone={geminiStatus(r) === 'CONFIRMED' ? 'green' : geminiStatus(r) === 'TESTING' ? 'amber' : 'gray'}>{geminiStatus(r)}</Badge></span>
                        <span className="flex items-center gap-2 shrink-0"><span className="font-mono tabular text-[12px]">{fmt(r.symbol, r.price ?? r.currentPrice)}</span><span className="font-mono tabular text-[12px] font-semibold">{scoreLabel(r)}</span><ChevronRight size={14} className="text-[#A8A094]" /></span>
                      </button>
                    ))}
                  </div>
                  <button onClick={() => handleSelect(selected)} className="mt-4 w-full py-2.5 rounded-full bg-[#1A1815] text-white text-[12px] font-semibold">Open Live Analysis — {selected.symbol} →</button>
                </section>
              </div>

              <section className="card p-5">
                <h2 className="font-serif font-semibold text-[17px]">Quick Pick</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {displayRows.map(r => (
                    <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className={`px-4 py-2 rounded-full border text-[12px] font-semibold ${selected.symbol === r.symbol ? 'bg-[#1A1815] text-white border-[#1A1815]' : 'bg-white border-[#E8E0D3] hover:bg-[#FAF7F2]'}`}>{r.symbol} • {fmt(r.symbol, r.price ?? r.currentPrice)}</button>
                  ))}
                </div>
                {!scannerRows.length && <p className="text-[11px] text-[#A98A4A] mt-2">Scanner offline — showing all 6 instruments. Tap one to open Live anyway.</p>}
              </section>
            </>
          )}

          {page === 'scanner' && (
            <>
              <div className="flex items-center justify-between"><h1 className="font-serif font-semibold text-[20px]">Market Scanner</h1><p className="text-[12px] text-[#6B655A] hidden sm:block">Tap a row → Live Analysis</p></div>
              <Scanner onSelect={handleSelect} selected={selected} />
            </>
          )}

          {page === 'live' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-serif font-semibold text-[20px]">Live Analysis — {selected.symbol} <span className="font-mono text-[14px] text-[#6B655A]">{fmt(selected.symbol, selected.price)}</span></h1>
                <div className="flex gap-1 bg-white border border-[#E8E0D3] rounded-full p-1">{['30m','1H','4H'].map(t => <button key={t} onClick={() => setTf(t)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full ${t === tf ? 'bg-[#1A1815] text-white' : 'text-[#6B655A]'}`}>{t}</button>)}</div>
              </div>

              <div className="grid lg:grid-cols-[1fr_320px] gap-4">
                <div className="min-w-0">
                  {!liveData && loading ? <div className="card h-[360px] sm:h-[460px] flex items-center justify-center text-[#6B655A] text-[13px] px-4 text-center">Loading live candles from {selected.symbol}...</div> : <ChartPanel symbol={selected.symbol} tf={tf} analysis={liveData} />}
                  {liveData?.reactionZones?.length > 0 && (
                    <details className="card p-5 mt-4 group" open>
                      <summary className="flex justify-between items-center cursor-pointer list-none"><span className="font-serif font-semibold text-[15px]">Reaction Zones — Live</span>{liveData?.alertType && liveData.alertType !== 'NO ALERT' && <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : 'amber'}>{liveData.alertType}</Badge>}</summary>
                      {liveData?.alertReason && <p className="text-[12px] text-[#6B655A] mt-2">{liveData.alertReason}</p>}
                      <div className="mt-3 space-y-2">{liveData.reactionZones.map(z => (
                        <div key={z.id} className={`flex justify-between gap-3 border rounded-xl p-3 text-[12px] ${liveData.activeZone?.id === z.id ? 'border-[#1A1815] bg-[#FAF7F2]' : 'border-[#E8E0D3]'}`}>
                          <div className="min-w-0"><p className="font-semibold truncate">{z.name} <span className="text-[#A8A094] font-normal">• {z.timeframe}</span></p><p className="text-[#6B655A] mt-0.5 truncate">{z.whyItMatters}</p><p className="text-[11px] text-[#A8A094] mt-0.5">Touches: {z.touches} • {z.freshness} • Dist: {fmt(selected.symbol, z.distanceToPrice)}</p></div>
                          <div className="text-right shrink-0"><Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge><p className="font-mono tabular mt-1">{fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}</p><p className="text-[11px] text-[#A8A094]">{z.quality} • Mid {fmt(selected.symbol, z.midpoint)}</p></div>
                        </div>
                      ))}</div>
                    </details>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="card p-5"><h3 className="font-serif font-semibold text-[15px]">Multi-Timeframe {isGeminiMTF && <span className="text-[11px] text-violet-600 font-medium">• Gemini Vision</span>}</h3>
                    <div className="mt-4 space-y-3">{mtfData ? Object.entries(mtfData).map(([tfName, r]) => (
                      <div key={tfName} className="border border-[#E8E0D3] rounded-xl p-3.5 bg-[#FAF7F2]/60"><div className="flex justify-between items-center"><span className="font-serif font-semibold text-[13px]">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-[#6B655A] mt-1.5">{r.trend || '—'} • {r.structure || '—'}</p>{r.note ? <p className="text-[11px] text-[#6B655A] mt-1 leading-relaxed">{r.note}</p> : <p className="text-[11px] text-[#A8A094] mt-1 tabular">{isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}</p>}</div>
                    )) : <p className="text-[12px] text-[#6B655A] mt-3">Gemini is reading the chart...</p>}</div>
                  </div>
                  <div className="card p-5"><h3 className="font-serif font-semibold text-[15px]">Support / Resistance {isGeminiSR && <span className="text-[11px] text-violet-600 font-medium">• Gemini Vision</span>}</h3>
                    {isLegit && liveData?.htfSRBlocked && <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-xl text-[12px] text-red-700">⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}</div>}
                    {isLegit && liveData?.srConfluence?.atSR && <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[12px] text-emerald-700">★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})</div>}
                    <div className="mt-4 space-y-2">
                      {isGeminiSR ? srData.map((z,i) => <div key={`g-${i}`} className="flex justify-between text-[12px]"><span className={z.type === 'RESISTANCE' ? 'text-[#8E3B3B] font-medium' : 'text-[#5A7A5A] font-medium'}>Gemini {z.tf || ''} {z.type}</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || ''}</span></div>) : (<>
                        {(liveData?.srWeekly || []).map((z,i) => <div key={`w-${i}`} className="flex justify-between text-[12px]"><span className="text-purple-600 font-medium">Weekly {z.type} (engine)</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                        {(liveData?.srDaily || []).map((z,i) => <div key={`d-${i}`} className="flex justify-between text-[12px]"><span className="text-orange-600 font-medium">Daily {z.type} (engine)</span><span className="font-mono tabular">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                      </>)}
                      {!(isGeminiSR || liveData?.srZones?.length || liveData?.srDaily?.length || liveData?.srWeekly?.length) && <p className="text-[12px] text-[#6B655A]">Gemini found no SR that matters on this chart.</p>}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-[1fr_380px] gap-4">
                <div className="space-y-3 min-w-0">
                  {liveData && <QualityScore result={liveData} />}
                  {showTesting && (
                    <>
                      <div className="card p-4 text-[12px] text-[#A98A4A]">Engine proposal — awaiting Gemini. Status: {liveData.status} • Score: {scoreLabel(liveData)} • {liveData.alertReason || ''}</div>
                      <div className="card p-4"><PassedMissing d={liveData} /></div>
                    </>
                  )}
                  {!showTesting && liveData && (liveData.passedConditions?.length || liveData.missingConditions?.length) ? (
                    <div className="card p-4"><PassedMissing d={liveData} /></div>
                  ) : null}
                </div>
                <div className="card p-5 h-fit"><h3 className="font-serif font-semibold text-[15px]">SMC Breakdown — {selected.symbol} {isGeminiSMC && <span className="text-[11px] text-violet-600 font-medium">• Gemini Vision</span>}</h3>
                  {isGeminiSMC ? smcData.map(group => (
                    <div key={group.title} className="mt-5"><p className="text-[11px] uppercase tracking-wider text-[#A8A094] font-semibold">{group.title}</p><div className="mt-2.5 space-y-2">{(group.items || []).map(i => <div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} /> : <X size={14} className="text-[#D8CFC0]" />}<span className={i.ok ? '' : 'text-[#A8A094]'}>{i.label}</span></div>)}</div></div>
                  )) : <p className="text-[12px] text-[#6B655A] mt-3">Engine hints — Gemini has not returned SMC yet.</p>}
                  <div className="mt-5 flex gap-2 p-3 bg-[#FAF7F2] border border-[#E8E0D3] rounded-xl text-[11px] text-[#6B655A]"><AlertTriangle size={14} className="shrink-0" /> Gemini is the decider — it sees the live chart image. Engine is hints only. Not a trade recommendation.</div>
                </div>
              </div>

              <details className="card p-5"><summary className="cursor-pointer font-serif font-semibold text-[15px] list-none flex justify-between">All Instruments — Engine vs Gemini <span className="text-[12px] font-sans font-medium text-[#6B655A]">Tap to expand ↓</span></summary><div className="mt-4"><QualityScoreList items={displayRows} selected={selected.symbol} onSelect={(symbol) => { const row = displayRows.find(r => r.symbol === symbol); handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 }); }} /></div></details>
            </>
          )}

          {page === 'signals' && (
            <>
              <div className="flex flex-wrap justify-between gap-2 items-center"><h1 className="font-serif font-semibold text-[20px]">AI Trade Signals</h1><p className="text-[12px] text-[#6B655A]">Gemini 3.5 Flash Lite (Decider)</p></div>
              <div className="flex gap-1 flex-wrap">{[{ key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` }, { key: 'LIVE', label: `Live • ${signalsLive.length}` }, { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` }].map(t => <button key={t.key} onClick={() => setSignalsTab(t.key)} className={`px-3 py-1.5 text-[12px] font-semibold rounded-full border whitespace-nowrap ${signalsTab === t.key ? 'bg-[#1A1815] text-white border-[#1A1815]' : 'bg-white text-[#6B655A] border-[#E8E0D3]'}`}>{t.label}</button>)}</div>
              <p className="text-[11px] text-[#A8A094]">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'Old CONFIRMED being tracked for TP1 / TP2 / SL. They do NOT block Live scanner.' : signalsTab === 'LIVE' ? 'Fresh setups that could become CONFIRMED next scan.' : 'SL hit / TP2 hit / Expired. History only.'}</p>
              {!signals.length ? (
                <div className="card p-8 text-center">
                  <p className="font-serif font-semibold text-[16px]">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'No Previously Confirmed right now.' : signalsTab === 'LIVE' ? 'No Live setups right now.' : 'No Previously Invalidated yet.'}</p>
                  <p className="text-[12px] text-[#6B655A] mt-2">{liveData?.reason || 'Gemini scans the chart image + candles every cycle. Engine is hints only — it cannot CONFIRM.'}</p>
                  <div className="max-w-[560px] mx-auto"><PassedMissing d={liveData} /></div>
                  <p className="text-[11px] text-[#A8A094] mt-3 tabular">Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}</p>
                </div>
              ) : <div className="space-y-3">{signals.map(s => <SignalCard key={`${s.symbol}-${s.entry}`} s={s} onOpen={setOpenSignal} />)}</div>}
            </>
          )}

          {page === 'tracker' && <TradeTracker />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'analytics' && <Analytics />}

          <p className="text-center text-[11px] text-[#A8A094] pb-4">SMC Intelligence v1.0.0 • Gemini 3.5 Flash Lite (Decider + Vision) • OANDA + Binance • No Yahoo</p>
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-[#E8E0D3] px-2 py-2 flex justify-around">
        {NAV.slice(0, 5).map(n => { const Icon = n.icon; const active = page === n.id; return <button key={n.id} onClick={() => go(n.id)} className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl text-[10px] font-medium ${active ? 'text-[#1A1815]' : 'text-[#A8A094]'}`}><Icon size={20} />{n.label.split(' ')[0]}</button>; })}
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl text-[10px] font-medium text-[#A8A094]"><Menu size={20} />More</button>
      </nav>

      {openSignal && (
        <>
          <div className="fixed inset-0 bg-black/40 z-50" onClick={() => setOpenSignal(null)} />
          <div className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-white z-50 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
            <div className="flex justify-between items-center p-4 border-b border-[#E8E0D3]"><div className="flex items-center gap-2 flex-wrap"><span className="font-serif font-semibold text-[16px]">{openSignal.symbol}</span><Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : 'red'}>{signalSide(openSignal)}</Badge><Badge tone="green">{openSignal.validatedStatus || openSignal.status}</Badge></div><button onClick={() => setOpenSignal(null)} className="p-2 rounded-full hover:bg-[#FAF7F2]"><X size={18} /></button></div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 break-words">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]"><div><p className="text-[#A8A094]">Entry</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.entry)}</p></div><div><p className="text-[#A8A094]">SL</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.sl)}</p></div><div><p className="text-[#A8A094]">TP1 / TP2</p><p className="font-mono font-semibold tabular">{fmt(openSignal.symbol, openSignal.tp1)} / {fmt(openSignal.symbol, openSignal.tp2)}</p></div><div><p className="text-[#A8A094]">R:R • Score</p><p className="font-mono font-semibold tabular">{openSignal.rr}R • {scoreLabel(openSignal)}</p></div></div>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">{openSignal.aiExplanation || openSignal.explanation}</p>
              <PassedMissing d={openSignal} />
              {openSignal.reasoningFor && <p className="text-[12px] text-[#5A7A5A]"><b>For:</b> {openSignal.reasoningFor}</p>}
              {openSignal.reasoningAgainst && <p className="text-[12px] text-[#8E3B3B]"><b>Against:</b> {openSignal.reasoningAgainst}</p>}
              {openSignal.invalidation && <p className="text-[12px] text-[#6B655A]"><b>Invalidation:</b> {openSignal.invalidation}</p>}
              {openSignal.finalDecision && <p className="text-[12px] font-semibold">Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}</p>}
              {openSignal.activeZone && <p className="text-[12px]"><b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}</p>}
              <p className="text-[11px] text-[#A8A094]">Analysis only, not a recommendation.</p>
              <button onClick={() => { setSelected({ symbol: openSignal.symbol, price: openSignal.entry }); setOpenSignal(null); setPage('live'); }} className="w-full py-2.5 rounded-full bg-[#1A1815] text-white text-[12px] font-semibold">Open in Live Analysis →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}