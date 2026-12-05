import { useState, useEffect, useMemo } from 'react';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu, ChevronRight, ArrowUpRight, TrendingUp, Activity } from 'lucide-react';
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

const NAV_TRADE = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Live Analysis', icon: CandlestickChart },
  { id: 'scanner', label: 'Scanner', icon: ScanSearch },
  { id: 'signals', label: 'Signals', icon: Zap },
];
const NAV_MANAGE = [
  { id: 'history', label: 'History', icon: History },
  { id: 'tracker', label: 'Tracker', icon: Activity },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];
const NAV = [...NAV_TRADE, ...NAV_MANAGE];

const FALLBACK_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function Badge({ children, tone }) {
  const c = {
    green: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    red: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
    amber: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    violet: 'bg-violet-500/10 text-violet-400 border-violet-500/20',
    gray: 'bg-white/5 text-zinc-400 border-white/10',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-1 text-[11px] font-semibold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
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
function PassedMissing({ d, compact = false }) {
  const passed = d?.passedConditions || [];
  const missing = d?.missingConditions || [];
  if (!passed.length && !missing.length) return null;
  return (
    <div className={`grid sm:grid-cols-2 gap-3 text-left ${compact ? 'mt-3' : 'mt-4'}`}>
      <div className="bg-emerald-500/5 border border-emerald-500/15 rounded-2xl p-4">
        <p className="text-[11px] uppercase tracking-[0.14em] text-emerald-400 font-bold">✓ Passed — {passed.length}</p>
        {passed.length ? <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-zinc-300">{passed.map((m, i) => <li key={i} className="flex gap-2"><span className="text-emerald-400">✓</span><span>{m}</span></li>)}</ul> : <p className="text-[12px] text-zinc-500 mt-2">Nothing passed yet.</p>}
      </div>
      <div className="bg-rose-500/5 border border-rose-500/15 rounded-2xl p-4">
        <p className="text-[11px] uppercase tracking-[0.14em] text-rose-400 font-bold">✕ Missing — {missing.length}</p>
        {missing.length ? <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-zinc-300">{missing.map((m, i) => <li key={i} className="flex gap-2"><span className="text-rose-400">✕</span><span>{m}</span></li>)}</ul> : <p className="text-[12px] text-emerald-400 mt-2 font-medium">All checks passed — should be CONFIRMED next scan.</p>}
      </div>
    </div>
  );
}
function SignalCard({ s, onOpen }) {
  const isLong = signalSide(s) === 'LONG';
  const st = String(s.validatedStatus || s.status || '').toUpperCase();
  return (
    <button onClick={() => onOpen(s)} className="w-full text-left bg-[#141416] border border-white/[0.06] rounded-[22px] p-5 hover:border-white/[0.12] hover:bg-[#17171A] transition cursor-pointer group">
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[16px] font-bold tracking-tight text-white">{s.symbol}</span>
          <Badge tone={isLong ? 'green' : 'red'}>{isLong ? '▲ LONG' : '▼ SHORT'}</Badge>
          <Badge tone={st === 'CONFIRMED' ? 'green' : st === 'TESTING' ? 'amber' : st === 'INVALIDATED' ? 'red' : 'gray'}>{s.validatedStatus || s.status}</Badge>
          {s.srConfluence?.atSR && <Badge tone="amber">★ SR Confluence</Badge>}
        </div>
        <span className="flex items-center gap-1 text-[11px] text-zinc-500 font-medium">Details <ChevronRight size={13} className="group-hover:translate-x-0.5 transition" /></span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
        {[['Entry', fmt(s.symbol, s.entry)], ['Stop Loss', fmt(s.symbol, s.sl)], ['TP1 / TP2', `${fmt(s.symbol, s.tp1)} / ${fmt(s.symbol, s.tp2)}`], ['R:R • Score', `${s.rr}R • ${scoreLabel(s)}`]].map(([l, v]) => (
          <div key={l} className="bg-white/[0.03] border border-white/[0.05] rounded-2xl px-3.5 py-3"><p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">{l}</p><p className="font-mono font-semibold text-[13px] text-white mt-1 tabular">{v}</p></div>
        ))}
      </div>
      <p className="text-[13.5px] text-zinc-400 mt-4 leading-relaxed line-clamp-2">{s.aiExplanation || s.explanation}</p>
      {(s.passedConditions?.length || s.missingConditions?.length) ? <div onClick={(e) => e.stopPropagation()} className="cursor-default"><PassedMissing d={s} compact /></div> : null}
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
    for (const sym of FALLBACK_SYMBOLS) bySym.set(sym, { symbol: sym, price: 0, currentPrice: 0, score20: 0, status: 'WAITING', validatedStatus: 'WAITING' });
    for (const r of scannerRows) { if (!r?.symbol) continue; bySym.set(r.symbol, { ...bySym.get(r.symbol), ...r }); }
    if (bySym.has(selected.symbol)) { const cur = bySym.get(selected.symbol); bySym.set(selected.symbol, { ...cur, price: selected.price, currentPrice: selected.price }); }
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
  const liveData = (isEngineFallback && cachedForSelected) ? { ...data, geminiMTF: cachedForSelected.geminiMTF ?? cachedForSelected.mtf ?? data.geminiMTF, geminiSR: cachedForSelected.geminiSR ?? cachedForSelected.supportResistance ?? cachedForSelected.levels ?? data.geminiSR, geminiSMC: cachedForSelected.geminiSMC ?? cachedForSelected.smc ?? data.geminiSMC, score20: cachedForSelected.score20 ?? data.score20, score: cachedForSelected.score ?? data.score, scoreBreakdown: cachedForSelected.scoreBreakdown ?? data.scoreBreakdown, aiExplanation: cachedForSelected.aiExplanation ?? cachedForSelected.explanation ?? data.aiExplanation, reasoningFor: cachedForSelected.reasoningFor ?? data.reasoningFor, reasoningAgainst: cachedForSelected.reasoningAgainst ?? data.reasoningAgainst, finalDecision: cachedForSelected.finalDecision ?? data.finalDecision, entryModel: cachedForSelected.entryModel ?? data.entryModel, passedConditions: cachedForSelected.passedConditions ?? data.passedConditions, missingConditions: cachedForSelected.missingConditions ?? data.missingConditions, source: 'cached-gemini (live at quota)' } : data;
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
      try { const res = await fetchScanner(); const rows = Array.isArray(res) ? res : res?.data || []; if (rows.length) setScannerRows(rows); } catch {}
      try { const printed = await fetchSignals(); if (printed.length) setScannerRows(prev => { const merged = [...prev]; for (const p of printed) { const i = merged.findIndex(r => r.symbol === p.symbol); if (i >= 0) merged[i] = { ...merged[i], ...p }; else merged.push(p); } return merged; }); } catch {}
      try { const h = await fetchHistory(); const trades = Array.isArray(h) ? h : (h?.trades || h?.data || []); setHistory(trades); if (h?.stats) setHistoryStats(h.stats); } catch {}
    };
    load(); const t = setInterval(load, 300000); return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'alert') { window.dispatchEvent(new CustomEvent('smc-global-alert', { detail: tick })); return; }
      if (tick?.type && tick.type !== 'price') return;
      setSelected(prev => prev.symbol === tick.symbol ? { ...prev, price: tick.price } : prev);
      setScannerRows(prev => prev.map(r => r.symbol === tick.symbol ? { ...r, price: tick.price, currentPrice: tick.price } : r));
    });
    return stop;
  }, []);

  useEffect(() => {
    const h = (e) => { const a = e.detail; if (!a?.symbol) return; setSelected({ symbol: a.symbol, price: a.entry || a.price || 0 }); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); };
    window.addEventListener('smc-open-signal', h); return () => window.removeEventListener('smc-open-signal', h);
  }, []);

  const handleSelect = (m) => { const price = Number(m?.price) > 0 ? Number(m.price) : (selected.price || 0); setSelected({ symbol: m.symbol, price }); setPage('live'); };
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
    ['Markets', String(displayRows.length || 6), 'Monitored', 'scanner', TrendingUp],
    ['Active Setups', String(activeCount), activeCount ? 'Live now' : 'No setup', 'scanner', Activity],
    ['Confirmed', String(confirmedCount), 'Ready to trade', 'signals', Zap],
    ['Win Rate', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel, 'history', Check],
    ['Avg R:R', avgRR, avgRRSub, 'analytics', BarChart3],
    ['Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`, 'scanner', CircleDot],
  ];
  const filteredScanner = search ? displayRows.filter(r => r.symbol.includes(search.toUpperCase())) : displayRows;
  const topScanner = [...filteredScanner].sort((a,b) => (b.score20 ?? b.score?.total ?? 0) - (a.score20 ?? a.score?.total ?? 0)).slice(0, 3);
  const topSignal = signalsPrev[0] || signalsLive[0] || null;

  const NavGroup = ({ title, items }) => (
    <div>
      <p className="px-3 text-[10px] font-bold tracking-[0.18em] text-zinc-600 uppercase mb-2">{title}</p>
      <nav className="space-y-1">{items.map(n => { const Icon = n.icon; const badge = n.id === 'signals' ? signalsPrev.length : n.id === 'scanner' ? activeCount : null; const active = page === n.id; return (
        <button key={n.id} onClick={() => go(n.id)} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] font-medium transition ${active ? 'bg-white text-black shadow-[0_2px_16px_rgba(255,255,255,0.12)]' : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'}`}>
          <Icon size={17} />{n.label}
          {badge ? <span className={`ml-auto text-[11px] font-bold px-2 py-0.5 rounded-full ${active ? 'bg-black text-white' : 'bg-white/10 text-white'}`}>{badge}</span> : null}
        </button>); })}</nav>
    </div>
  );

  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="w-10 h-10 bg-white rounded-[13px] flex items-center justify-center font-black text-black text-[19px] tracking-tighter">S</div>
        <div className="flex-1"><p className="font-bold text-[16px] leading-none tracking-tight text-white">SMC Intelligence</p><p className="text-[11.5px] text-zinc-500 mt-1">Institutional Terminal</p></div>
        <button onClick={() => setMenuOpen(false)} className="lg:hidden p-2 rounded-full hover:bg-white/10 text-zinc-400"><X size={18} /></button>
      </div>
      <div className="mt-7 space-y-6 flex-1">
        <NavGroup title="Trade" items={NAV_TRADE} />
        <NavGroup title="Manage" items={NAV_MANAGE} />
      </div>
      <div className="space-y-3 border-t border-white/[0.07] pt-4 text-[12px]">
        <div className="flex justify-between items-center"><span className="text-zinc-500">API</span><span className={`flex items-center gap-1.5 font-medium ${live ? 'text-emerald-400' : 'text-amber-400'}`}><CircleDot size={11} />{live ? 'Live' : 'Mock'}</span></div>
        <div className="flex justify-between"><span className="text-zinc-500">Gemini AI</span><span className="text-white font-medium">Decider{isVision ? ' • Vision' : ''}</span></div>
        <div className="flex justify-between"><span className="text-zinc-500">Decision</span><span className="text-white font-medium text-right truncate max-w-[120px]">{liveData?.source || '—'}</span></div>
        <div className="flex items-center gap-2.5 pt-1">
          <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-[12px] text-black font-bold">V</div>
          <div><p className="leading-none font-semibold text-white text-[13px]">Victor Verde</p><p className="text-[11px] text-zinc-500 mt-0.5">Analyst</p></div>
          <span className="ml-auto text-zinc-600 text-[11px]">v1.0.0</span>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-white flex font-sans pb-20 lg:pb-0 selection:bg-white selection:text-black">
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-[#111113] border-r border-white/[0.06] p-5 sticky top-0 h-screen">{sidebarContent}</aside>
      {menuOpen && (<><div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden" onClick={() => setMenuOpen(false)} /><aside className="fixed left-0 top-0 bottom-0 w-[280px] max-w-[85vw] bg-[#111113] z-50 p-5 flex flex-col lg:hidden shadow-2xl border-r border-white/10">{sidebarContent}</aside></>)}
      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-30 bg-[#0B0B0D]/85 backdrop-blur-xl border-b border-white/[0.06] px-3 sm:px-4 lg:px-6 py-3.5 flex items-center gap-2 sm:gap-3">
          <button onClick={() => setMenuOpen(true)} className="lg:hidden w-9 h-9 shrink-0 flex items-center justify-center rounded-full bg-white/[0.06] border border-white/10"><Menu size={18} /></button>
          <div className="flex items-center gap-2 bg-white/[0.05] border border-white/[0.07] rounded-full px-3.5 py-2.5 flex-1 max-w-[440px] min-w-0 focus-within:border-white/20 transition">
            <Search size={16} className="text-zinc-500 shrink-0" />
            <input value={search} onChange={e => { setSearch(e.target.value); if (e.target.value && page !== 'scanner') setPage('scanner'); }} placeholder="Search markets..." className="bg-transparent outline-none text-[13.5px] w-full placeholder:text-zinc-500 text-white" />
          </div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3 py-1.5 bg-white text-black rounded-full font-bold whitespace-nowrap">London Session</span>
            <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-medium whitespace-nowrap ${live ? 'bg-white/[0.05] border-white/10 text-white' : 'bg-amber-500/10 border-amber-500/20 text-amber-400'}`}><span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />{live ? 'Live • OANDA + Binance' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto shrink-0"><AlertBell symbol={selected.symbol} onOpenSignal={(a) => { setSelected({ symbol: a.symbol, price: a.entry || a.price || selected.price }); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); }} /></div>
          <div className="w-9 h-9 shrink-0 rounded-full bg-white flex items-center justify-center text-black text-[13px] font-bold">V</div>
        </header>

        <main className="p-3 sm:p-4 lg:p-6 max-w-[1480px] mx-auto space-y-5">
          {page === 'overview' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div><h1 className="text-[26px] sm:text-[30px] font-bold tracking-tight leading-none">Good evening, Victor</h1><p className="text-zinc-500 text-[13.5px] mt-2">Here is what Gemini is seeing across your markets right now.</p></div>
                <Badge tone={live ? 'green' : 'amber'}>{live ? '● Live Feed' : '● Mock Feed'}</Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {stats.map(([l, v, s, target, Icon]) => (
                  <button key={l} onClick={() => go(target)} className="bg-[#141416] border border-white/[0.06] rounded-[20px] p-4 sm:p-5 min-w-0 overflow-hidden text-left hover:border-white/[0.14] hover:bg-[#17171A] transition cursor-pointer group">
                    <div className="flex justify-between items-start"><p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500 font-bold truncate">{l}</p><Icon size={15} className="text-zinc-600 shrink-0" /></div>
                    <p className="text-[26px] sm:text-[28px] font-bold tracking-tight mt-3 tabular whitespace-nowrap text-white">{v}</p>
                    <p className="text-[12px] text-zinc-500 mt-1 truncate flex items-center gap-1">{s} <ArrowUpRight size={12} className="opacity-0 group-hover:opacity-100 transition" /></p>
                  </button>
                ))}
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                <section className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5">
                  <div className="flex justify-between items-center"><h2 className="font-bold text-[16px] tracking-tight">Top Signal</h2><button onClick={() => go('signals')} className="text-[12px] font-semibold text-zinc-400 hover:text-white underline underline-offset-4">All signals →</button></div>
                  {topSignal ? <div className="mt-4"><SignalCard s={topSignal} onOpen={setOpenSignal} /></div> : <p className="text-[13px] text-zinc-500 mt-4 leading-relaxed">No CONFIRMED yet. Scanner is watching for the next setup.</p>}
                </section>
                <section className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5">
                  <div className="flex justify-between items-center"><h2 className="font-bold text-[16px] tracking-tight">Top Scanner</h2><button onClick={() => go('scanner')} className="text-[12px] font-semibold text-zinc-400 hover:text-white underline underline-offset-4">Full scanner →</button></div>
                  <div className="mt-4 space-y-2">
                    {topScanner.map(r => (
                      <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className="w-full flex items-center justify-between gap-2 bg-white/[0.03] border border-white/[0.05] rounded-2xl px-3.5 py-3 text-left hover:bg-white/[0.06] transition">
                        <span className="flex items-center gap-2.5 min-w-0"><span className="font-bold text-[13.5px] text-white">{r.symbol}</span><Badge tone={geminiStatus(r) === 'CONFIRMED' ? 'green' : geminiStatus(r) === 'TESTING' ? 'amber' : 'gray'}>{geminiStatus(r)}</Badge></span>
                        <span className="flex items-center gap-2 shrink-0"><span className="font-mono tabular text-[12px] text-zinc-400">{fmt(r.symbol, r.price ?? r.currentPrice)}</span><span className="font-mono tabular text-[12px] font-bold text-white">{scoreLabel(r)}</span><ChevronRight size={14} className="text-zinc-600" /></span>
                      </button>
                    ))}
                  </div>
                  <button onClick={() => handleSelect(selected)} className="mt-4 w-full py-3 rounded-full bg-white text-black text-[12.5px] font-bold hover:bg-zinc-200 transition">Open Live Analysis — {selected.symbol} →</button>
                </section>
              </div>
              <section className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5">
                <h2 className="font-bold text-[16px] tracking-tight">Quick Pick</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {displayRows.map(r => (
                    <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className={`px-4 py-2.5 rounded-full border text-[12.5px] font-semibold transition ${selected.symbol === r.symbol ? 'bg-white text-black border-white' : 'bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:bg-white/[0.07]'}`}>{r.symbol} • {fmt(r.symbol, r.price ?? r.currentPrice)}</button>
                  ))}
                </div>
                {!scannerRows.length && <p className="text-[11px] text-amber-400 mt-2">Scanner offline — showing all 6 instruments. Tap one to open Live anyway.</p>}
              </section>
            </>
          )}

          {page === 'scanner' && (<><div className="flex items-center justify-between"><h1 className="font-bold text-[22px] tracking-tight">Market Scanner</h1><p className="text-[12px] text-zinc-500 hidden sm:block">Tap a row → Live Analysis</p></div><Scanner onSelect={handleSelect} selected={selected} /></>)}

          {page === 'live' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h1 className="font-bold text-[22px] tracking-tight">Live Analysis — {selected.symbol}</h1><p className="font-mono text-[13px] text-zinc-500 mt-1 tabular">{fmt(selected.symbol, selected.price)}</p></div>
                <div className="flex gap-1 bg-white/[0.05] border border-white/[0.07] rounded-full p-1">{['30m','1H','4H'].map(t => <button key={t} onClick={() => setTf(t)} className={`px-4 py-1.5 text-[12px] font-semibold rounded-full transition ${t === tf ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'}`}>{t}</button>)}</div>
              </div>
              <div className="grid lg:grid-cols-[1fr_320px] gap-4">
                <div className="min-w-0">
                  {!liveData && loading ? <div className="bg-[#141416] border border-white/[0.06] rounded-[24px] h-[360px] sm:h-[460px] flex items-center justify-center text-zinc-500 text-[13px] px-4 text-center">Loading live candles from {selected.symbol}...</div> : <ChartPanel symbol={selected.symbol} tf={tf} analysis={liveData} />}
                  {liveData?.reactionZones?.length > 0 && (
                    <details className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5 mt-4 group" open>
                      <summary className="flex justify-between items-center cursor-pointer list-none"><span className="font-bold text-[15px] tracking-tight">Reaction Zones — Live</span>{liveData?.alertType && liveData.alertType !== 'NO ALERT' && <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : 'amber'}>{liveData.alertType}</Badge>}</summary>
                      {liveData?.alertReason && <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">{liveData.alertReason}</p>}
                      <div className="mt-3 space-y-2">{liveData.reactionZones.map(z => (
                        <div key={z.id} className={`flex justify-between gap-3 border rounded-2xl p-3.5 text-[12px] ${liveData.activeZone?.id === z.id ? 'border-white/20 bg-white/[0.05]' : 'border-white/[0.06]'}`}>
                          <div className="min-w-0"><p className="font-semibold text-white truncate">{z.name} <span className="text-zinc-500 font-normal">• {z.timeframe}</span></p><p className="text-zinc-400 mt-0.5 truncate">{z.whyItMatters}</p><p className="text-[11px] text-zinc-500 mt-0.5">Touches: {z.touches} • {z.freshness} • Dist: {fmt(selected.symbol, z.distanceToPrice)}</p></div>
                          <div className="text-right shrink-0"><Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge><p className="font-mono tabular mt-1.5 text-white">{fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}</p><p className="text-[11px] text-zinc-500">{z.quality} • Mid {fmt(selected.symbol, z.midpoint)}</p></div>
                        </div>
                      ))}</div>
                    </details>
                  )}
                </div>
                <div className="space-y-4">
                  <div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5"><h3 className="font-bold text-[15px] tracking-tight">Multi-Timeframe {isGeminiMTF && <span className="text-[11px] text-violet-400 font-semibold">• Gemini Vision</span>}</h3>
                    <div className="mt-4 space-y-3">{mtfData ? Object.entries(mtfData).map(([tfName, r]) => (
                      <div key={tfName} className="border border-white/[0.06] rounded-2xl p-3.5 bg-white/[0.02]"><div className="flex justify-between items-center"><span className="font-bold text-[13px] text-white">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-zinc-400 mt-1.5">{r.trend || '—'} • {r.structure || '—'}</p>{r.note ? <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{r.note}</p> : <p className="text-[11px] text-zinc-600 mt-1 tabular">{isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}</p>}</div>
                    )) : <p className="text-[12px] text-zinc-500 mt-3">Gemini is reading the chart...</p>}</div>
                  </div>
                  <div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5"><h3 className="font-bold text-[15px] tracking-tight">Support / Resistance {isGeminiSR && <span className="text-[11px] text-violet-400 font-semibold">• Gemini Vision</span>}</h3>
                    {isLegit && liveData?.htfSRBlocked && <div className="mt-3 p-3 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-[12px] text-rose-300">⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}</div>}
                    {isLegit && liveData?.srConfluence?.atSR && <div className="mt-3 p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-[12px] text-emerald-300">★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})</div>}
                    <div className="mt-4 space-y-2">
                      {isGeminiSR ? srData.map((z,i) => <div key={`g-${i}`} className="flex justify-between text-[12px]"><span className={z.type === 'RESISTANCE' ? 'text-rose-400 font-medium' : 'text-emerald-400 font-medium'}>Gemini {z.tf || ''} {z.type}</span><span className="font-mono tabular text-zinc-300">{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || ''}</span></div>) : (<>
                        {(liveData?.srWeekly || []).map((z,i) => <div key={`w-${i}`} className="flex justify-between text-[12px]"><span className="text-violet-400 font-medium">Weekly {z.type} (engine)</span><span className="font-mono tabular text-zinc-300">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                        {(liveData?.srDaily || []).map((z,i) => <div key={`d-${i}`} className="flex justify-between text-[12px]"><span className="text-amber-400 font-medium">Daily {z.type} (engine)</span><span className="font-mono tabular text-zinc-300">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                      </>)}
                      {!(isGeminiSR || liveData?.srZones?.length || liveData?.srDaily?.length || liveData?.srWeekly?.length) && <p className="text-[12px] text-zinc-500">Gemini found no SR that matters on this chart.</p>}
                    </div>
                  </div>
                </div>
              </div>
              <div className="grid lg:grid-cols-[1fr_380px] gap-4">
                <div className="space-y-3 min-w-0">
                  {liveData && <QualityScore result={liveData} />}
                  {showTesting && (<><div className="bg-amber-500/[0.07] border border-amber-500/20 rounded-[20px] p-4 text-[12px] text-amber-300">Engine proposal — awaiting Gemini. Status: {liveData.status} • Score: {scoreLabel(liveData)} • {liveData.alertReason || ''}</div><div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5"><PassedMissing d={liveData} /></div></>)}
                  {!showTesting && liveData && (liveData.passedConditions?.length || liveData.missingConditions?.length) ? (<div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5"><PassedMissing d={liveData} /></div>) : null}
                </div>
                <div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5 h-fit"><h3 className="font-bold text-[15px] tracking-tight">SMC Breakdown — {selected.symbol} {isGeminiSMC && <span className="text-[11px] text-violet-400 font-semibold">• Gemini Vision</span>}</h3>
                  {isGeminiSMC ? smcData.map(group => (
                    <div key={group.title} className="mt-5"><p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500 font-bold">{group.title}</p><div className="mt-2.5 space-y-2">{(group.items || []).map(i => <div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-emerald-400" /> : <X size={14} className="text-zinc-700" />}<span className={i.ok ? 'text-zinc-200' : 'text-zinc-500'}>{i.label}</span></div>)}</div></div>
                  )) : <p className="text-[12px] text-zinc-500 mt-3">Engine hints — Gemini has not returned SMC yet.</p>}
                  <div className="mt-5 flex gap-2 p-3 bg-white/[0.03] border border-white/[0.06] rounded-2xl text-[11px] text-zinc-500 leading-relaxed"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> Gemini is the decider — it sees the live chart image. Engine is hints only. Not a trade recommendation.</div>
                </div>
              </div>
              <details className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-5"><summary className="cursor-pointer font-bold text-[15px] tracking-tight list-none flex justify-between">All Instruments — Engine vs Gemini <span className="text-[12px] font-sans font-medium text-zinc-500">Tap to expand ↓</span></summary><div className="mt-4"><QualityScoreList items={displayRows} selected={selected.symbol} onSelect={(symbol) => { const row = displayRows.find(r => r.symbol === symbol); handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 }); }} /></div></details>
            </>
          )}

          {page === 'signals' && (
            <>
              <div className="flex flex-wrap justify-between gap-2 items-center"><h1 className="font-bold text-[22px] tracking-tight">AI Trade Signals</h1><p className="text-[12px] text-zinc-500">Gemini 3.5 Flash Lite (Decider)</p></div>
              <div className="flex gap-1.5 flex-wrap">{[{ key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` }, { key: 'LIVE', label: `Live • ${signalsLive.length}` }, { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` }].map(t => <button key={t.key} onClick={() => setSignalsTab(t.key)} className={`px-3.5 py-2 text-[12px] font-semibold rounded-full border whitespace-nowrap transition ${signalsTab === t.key ? 'bg-white text-black border-white' : 'bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white'}`}>{t.label}</button>)}</div>
              <p className="text-[11px] text-zinc-500">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'Old CONFIRMED being tracked for TP1 / TP2 / SL. They do NOT block Live scanner.' : signalsTab === 'LIVE' ? 'Fresh setups that could become CONFIRMED next scan.' : 'SL hit / TP2 hit / Expired. History only.'}</p>
              {!signals.length ? (
                <div className="bg-[#141416] border border-white/[0.06] rounded-[24px] p-8 text-center">
                  <p className="font-bold text-[16px] tracking-tight">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'No Previously Confirmed right now.' : signalsTab === 'LIVE' ? 'No Live setups right now.' : 'No Previously Invalidated yet.'}</p>
                  <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">{liveData?.reason || 'Gemini scans the chart image + candles every cycle. Engine is hints only — it cannot CONFIRM.'}</p>
                  <div className="max-w-[560px] mx-auto"><PassedMissing d={liveData} /></div>
                  <p className="text-[11px] text-zinc-600 mt-3 tabular">Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}</p>
                </div>
              ) : <div className="space-y-3">{signals.map(s => <SignalCard key={`${s.symbol}-${s.entry}`} s={s} onOpen={setOpenSignal} />)}</div>}
            </>
          )}

          {page === 'tracker' && <TradeTracker />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'analytics' && <Analytics />}
          <p className="text-center text-[11px] text-zinc-600 pb-4">SMC Intelligence v1.0.0 • Gemini 3.5 Flash Lite (Decider + Vision) • OANDA + Binance • No Yahoo</p>
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-[#111113]/95 backdrop-blur border-t border-white/[0.07] px-2 py-2 flex justify-around">
        {NAV.slice(0, 5).map(n => { const Icon = n.icon; const active = page === n.id; return <button key={n.id} onClick={() => go(n.id)} className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-xl text-[10px] font-semibold ${active ? 'text-white bg-white/[0.07]' : 'text-zinc-500'}`}><Icon size={20} />{n.label.split(' ')[0]}</button>; })}
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-xl text-[10px] font-semibold text-zinc-500"><Menu size={20} />More</button>
      </nav>

      {openSignal && (
        <>
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" onClick={() => setOpenSignal(null)} />
          <div className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-[#141416] border border-white/10 z-50 rounded-[24px] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex justify-between items-center p-4 border-b border-white/[0.07]"><div className="flex items-center gap-2 flex-wrap"><span className="font-bold text-[16px] text-white">{openSignal.symbol}</span><Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : 'red'}>{signalSide(openSignal)}</Badge><Badge tone="green">{openSignal.validatedStatus || openSignal.status}</Badge></div><button onClick={() => setOpenSignal(null)} className="p-2 rounded-full hover:bg-white/10 text-zinc-400"><X size={18} /></button></div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 break-words">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">{[['Entry', fmt(openSignal.symbol, openSignal.entry)], ['SL', fmt(openSignal.symbol, openSignal.sl)], ['TP1 / TP2', `${fmt(openSignal.symbol, openSignal.tp1)} / ${fmt(openSignal.symbol, openSignal.tp2)}`], ['R:R • Score', `${openSignal.rr}R • ${scoreLabel(openSignal)}`]].map(([l, v]) => <div key={l} className="bg-white/[0.03] border border-white/[0.06] rounded-2xl px-3 py-3"><p className="text-zinc-500 text-[11px] uppercase tracking-wider font-semibold">{l}</p><p className="font-mono font-semibold tabular text-white mt-1">{v}</p></div>)}</div>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-zinc-300">{openSignal.aiExplanation || openSignal.explanation}</p>
              <PassedMissing d={openSignal} />
              {openSignal.reasoningFor && <p className="text-[12px] text-emerald-400"><b>For:</b> <span className="text-zinc-300">{openSignal.reasoningFor}</span></p>}
              {openSignal.reasoningAgainst && <p className="text-[12px] text-rose-400"><b>Against:</b> <span className="text-zinc-300">{openSignal.reasoningAgainst}</span></p>}
              {openSignal.invalidation && <p className="text-[12px] text-zinc-400"><b>Invalidation:</b> {openSignal.invalidation}</p>}
              {openSignal.finalDecision && <p className="text-[12px] font-semibold text-white">Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}</p>}
              {openSignal.activeZone && <p className="text-[12px] text-zinc-400"><b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}</p>}
              <p className="text-[11px] text-zinc-600">Analysis only, not a recommendation.</p>
              <button onClick={() => { setSelected({ symbol: openSignal.symbol, price: openSignal.entry }); setOpenSignal(null); setPage('live'); }} className="w-full py-3 rounded-full bg-white text-black text-[12.5px] font-bold">Open in Live Analysis →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}