import { useState, useEffect, useMemo } from 'react';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu, ChevronRight, ArrowUpRight, TrendingUp, Activity, FlaskConical } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore, { QualityScoreList } from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import TradeTracker from './pages/TradeTracker';
import BacktestPage from './pages/BacktestPage';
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
  { id: 'backtest', label: 'Backtest', icon: FlaskConical },
  { id: 'settings', label: 'Settings', icon: Settings },
];
const NAV = [...NAV_TRADE, ...NAV_MANAGE];
// v4.7 INTEGRATED: was 8 — backend settings.json is now 6 (XAGUSD + AUDUSD removed).
// If this stays 8, displayRows pre-fills 2 WAITING placeholders for symbols that will never scan.
const FALLBACK_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function Badge({ children, tone }) {
  const c = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    amber: 'bg-[#FEF9E7] text-[#8A6D1B] border-[#F3D97A]/60',
    violet: 'bg-violet-50 text-violet-700 border-violet-200',
    sky: 'bg-sky-50 text-sky-700 border-sky-200',
    gold: 'bg-[#FEF9E7] text-[#8A6D1B] border-[#C9A227]/30',
    gray: 'bg-[#FBF9F6] text-zinc-500 border-[#EDE6D6]',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-1 text-[11px] font-bold border rounded-full whitespace-nowrap ${c}`}>{children}</span>;
}
// INTEGRATED PATCH — ONLY CHANGE IN THIS FILE: scoreLabel() is now split-aware.
// Was: score20 first -> showed Engine score as if Gemini when pending (geminiDownSignal sets score20 = Engine).
// Now: if pending -> Gemini is —, never Engine disguised as Gemini. If not pending -> prefer geminiScore20, fall back to score20 for old backend rows.
function scoreLabel(d) { if (d?.isGeminiPending) return d?.geminiScore20 != null ? `${d.geminiScore20}/20` : '—'; if (d?.geminiScore20 != null) return `${d.geminiScore20}/20`; if (d?.score20 != null) return `${d.score20}/20`; if (d?.score?.total != null) return `${d.score.total}/20`; return '—'; }
function geminiStatus(r) { return r?.validatedStatus || r?.status || 'WAITING'; }
function isPendingStatus(v) { return String(v?.validatedStatus || v?.status || v || '').toUpperCase().startsWith('PENDING_'); }
function isConfirmedStatus(v) { return String(v?.validatedStatus || v?.status || '').toUpperCase() === 'CONFIRMED'; }
// INTEGRATED FIX: was CONFIRMED + entry => PREVIOUSLY_CONFIRMED. Fresh CONFIRMED is LIVE everywhere — Scanner, ChartPanel, signalLifecycle, signalEngine all agree.
// Previously Confirmed is ONLY TP1_HIT now (TP1 closed, tracking TP2). CLOSED (TP2_HIT) maps to Previously Invalidated, not to a tab that doesn't exist.
function lifecycleOf(r) {
  if (isPendingStatus(r)) return 'LIVE';
  const st = String(r?.validatedStatus || r?.status || '').toUpperCase();
  if (r?._movedToInvalidated || st === 'INVALIDATED' || st === 'EXPIRED' || st === 'TP2_HIT') return 'PREVIOUSLY_INVALIDATED';
  if (r?.lifecycle === 'CLOSED') return 'PREVIOUSLY_INVALIDATED';
  if (st === 'TP1_HIT') return 'PREVIOUSLY_CONFIRMED';
  if (r?.lifecycle) return r.lifecycle;
  return 'LIVE';
}
function getSession(now = new Date()) {
  const h = now.getUTCHours() + now.getUTCMinutes() / 60;
  const inRange = (s, e) => s < e ? (h >= s && h < e) : (h >= s || h < e);
  const sydney = inRange(22, 7);
  const tokyo = inRange(0, 9);
  const london = inRange(7, 16);
  const ny = inRange(12, 21);
  if (london && ny) return { label: 'London + New York Overlap', live: true };
  if (tokyo && london) return { label: 'Tokyo + London Overlap', live: true };
  if (sydney && tokyo) return { label: 'Sydney + Tokyo Overlap', live: true };
  if (london) return { label: 'London Session', live: true };
  if (ny) return { label: 'New York Session', live: true };
  if (tokyo) return { label: 'Tokyo Session', live: true };
  if (sydney) return { label: 'Sydney Session', live: true };
  return { label: 'Off Hours', live: false };
}
function greetingFor(now = new Date()) {
  const h = now.getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  if (h >= 17 && h < 22) return 'Good evening';
  return 'Good night';
}
function signalSide(s) {
  const v = String(s?.side || s?.direction || s?.finalDecision || s?.bias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long') || v.includes('up')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short') || v.includes('down')) return 'SHORT';
  return null;
}
function SignalCard({ s, onOpen }) {
  const side = signalSide(s);
  const isLong = side === 'LONG';
  const isShort = side === 'SHORT';
  const st = String(s.validatedStatus || s.status || '').toUpperCase();
  const isPending = isPendingStatus(s) || !!s.isPending;
  if (!isConfirmedStatus(s) && !isPending) return null;
  return (
    <button onClick={() => onOpen(s)} className={`w-full text-left bg-white border rounded-[22px] p-5 hover:border-[#C9A227]/40 hover:shadow-[0_8px_30px_rgba(201,162,39,0.10)] transition cursor-pointer group ${isPending ? 'border-amber-300 border-l-4 border-l-amber-400' : 'border-[#EDE6D6]'}`}>
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[16px] font-bold tracking-tight text-[#1A1815]">{s.symbol}</span>
          <Badge tone={isLong ? 'green' : isShort ? 'red' : 'gray'}>{isLong ? '▲ LONG' : isShort ? '▼ SHORT' : '—'}</Badge>
          <Badge tone={isPending ? 'amber' : st === 'CONFIRMED' ? 'green' : 'gray'}>{isPending ? `⏳ ${st.replace('PENDING_', 'PENDING ')}` : (s.validatedStatus || s.status)}</Badge>
          {s.srConfluence?.atSR && <Badge tone="gold">★ SR Confluence</Badge>}
        </div>
        <span className="flex items-center gap-1 text-[11px] text-zinc-400 font-semibold">Details <ChevronRight size={13} className="group-hover:translate-x-0.5 transition" /></span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
        {[['Entry', fmt(s.symbol, s.entry)], ['Stop Loss', fmt(s.symbol, s.sl)], ['TP1 / TP2', `${fmt(s.symbol, s.tp1)} / ${fmt(s.symbol, s.tp2)}`], ['R:R • Score', `${s.rr}R • ${scoreLabel(s)}`]].map(([l, v]) => (
          <div key={l} className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl px-3.5 py-3"><p className="text-[11px] uppercase tracking-wider text-zinc-400 font-bold">{l}</p><p className="font-mono font-bold text-[13px] text-[#1A1815] mt-1 tabular">{v}</p></div>
        ))}
      </div>
      <p className="text-[13.5px] text-zinc-600 mt-4 leading-relaxed line-clamp-2">{s.aiExplanation || s.explanation}</p>
    </button>
  );
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState({ symbol: 'XAUUSD', price: 2648 });
  const [tf, setTf] = useState('30m');
  const [openSignal, setOpenSignal] = useState(null);
  // INTEGRATED FIX: was 'PREVIOUSLY_CONFIRMED' — you landed on history, not Live. Now Live is default, matching Scanner.
  const [signalsTab, setSignalsTab] = useState('LIVE');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  const session = getSession(now);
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
  // INTEGRATED FIX: tabs were inverted vs Scanner — CONFIRMED lived in Previously Confirmed, Live was TESTING-only.
  // Now: Live = CONFIRMED + PENDING + TESTING (same as Scanner Live tab). Previously Confirmed = TP1_HIT only (TP1 closed, tracking TP2).
  // Previously Invalidated = INVALIDATED / EXPIRED / TP2_HIT on validatedStatus OR status.
  const { allSignals, signalsLive, signalsPrev, signalsInv } = useMemo(() => {
    const liveAll = scannerRows
      .filter(r => r?.symbol && (isConfirmedStatus(r) || isPendingStatus(r) || String(r?.validatedStatus || r?.status || '').toUpperCase() === 'TESTING'))
      .map(s => ({ ...s, lifecycle: 'LIVE', isPending: isPendingStatus(s) }));
    if (data && data.entry != null && !isPendingStatus(data) && isConfirmedStatus(data) && !liveAll.find(p => p.symbol === data.symbol && String(p.entry) === String(data.entry))) {
      liveAll.push({ ...data, lifecycle: 'LIVE', isPending: false });
    }
    const prevAll = scannerRows
      .filter(r => r?.symbol && r?.entry != null && String(r?.validatedStatus || r?.status || '').toUpperCase() === 'TP1_HIT')
      .map(s => ({ ...s, lifecycle: 'PREVIOUSLY_CONFIRMED', isPending: false }));
    const invAll = scannerRows
      .filter(r => ['INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(String(r?.validatedStatus || r?.status || '').toUpperCase()))
      .map(s => ({ ...s, lifecycle: 'PREVIOUSLY_INVALIDATED', isPending: false }));
    const all = [...liveAll, ...prevAll, ...invAll];
    return { allSignals: all, signalsLive: liveAll, signalsPrev: prevAll, signalsInv: invAll };
  }, [scannerRows, data]);
  const signals = signalsTab === 'LIVE' ? signalsLive : signalsTab === 'PREVIOUSLY_INVALIDATED' ? signalsInv : signalsPrev;
  const cachedForSelected = allSignals.find(s => s.symbol === selected.symbol && !isPendingStatus(s));
  const isEngineFallback = !!data && !data.geminiMTF && !data.geminiSR?.length && !data.geminiSMC?.length;
  const liveData = (isEngineFallback && cachedForSelected) ? { ...data, geminiMTF: cachedForSelected.geminiMTF ?? cachedForSelected.mtf ?? data.geminiMTF, geminiSR: cachedForSelected.geminiSR ?? cachedForSelected.supportResistance ?? cachedForSelected.levels ?? data.geminiSR, geminiSMC: cachedForSelected.geminiSMC ?? cachedForSelected.smc ?? data.geminiSMC, score20: cachedForSelected.score20 ?? data.score20, score: cachedForSelected.score ?? data.score, scoreBreakdown: cachedForSelected.scoreBreakdown ?? data.scoreBreakdown, aiExplanation: cachedForSelected.aiExplanation ?? cachedForSelected.explanation ?? data.aiExplanation, reasoningFor: cachedForSelected.reasoningFor ?? data.reasoningFor, reasoningAgainst: cachedForSelected.reasoningAgainst ?? data.reasoningAgainst, finalDecision: cachedForSelected.finalDecision ?? data.finalDecision, entryModel: cachedForSelected.entryModel ?? data.entryModel, missingConditions: cachedForSelected.missingConditions ?? data.missingConditions, source: 'cached-gemini (live at quota)' } : data;
  // INTEGRATED FIX: was liveData?.status === 'CONFIRMED'. Now validatedStatus wins, matching ChartPanel.
  const isLegit = isConfirmedStatus(liveData);
  const mtfData = liveData?.geminiMTF || liveData?.mtf || null;
  const isGeminiMTF = !!liveData?.geminiMTF;
  const srData = liveData?.geminiSR || null;
  const isGeminiSR = !!liveData?.geminiSR?.length;
  const smcData = liveData?.geminiSMC || null;
  const isGeminiSMC = !!liveData?.geminiSMC?.length;
  const isVision = liveData?.source === 'gemini-decider-vision' || liveData?.source === 'cached-gemini (live at quota)' || isGeminiMTF || isGeminiSR || isGeminiSMC;
  const showTesting = liveData && (String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'TESTING' || (String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'WAITING' && (liveData.score20 ?? liveData.score?.total ?? 0) >= 12));
  useEffect(() => {
    const load = async () => {
      try { const res = await fetchScanner(); const rows = Array.isArray(res) ? res : res?.data || []; if (rows.length) setScannerRows(rows); } catch {}
      try { const printed = await fetchSignals(); if (printed.length) setScannerRows(prev => { const merged = [...prev]; for (const p of printed) { const i = merged.findIndex(r => r.symbol === p.symbol); if (i >= 0) merged[i] = { ...merged[i], ...p, isPending: false }; else merged.push(p); } return merged; }); } catch {}
      try { const h = await fetchHistory(); const trades = Array.isArray(h) ? h : (h?.trades || h?.data || []); setHistory(trades); if (h?.stats) setHistoryStats(h.stats); } catch {}
    };
    load(); const t = setInterval(load, 300000); return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'alert') {
        window.dispatchEvent(new CustomEvent('smc-global-alert', { detail: tick }));
        if (tick?.symbol) {
          setScannerRows(prev => {
            const idx = prev.findIndex(r => r.symbol === tick.symbol);
            const tickSt = String(tick.validatedStatus || tick.newStatus || tick.status || '').toUpperCase();
            const tickIsPending = isPendingStatus(tickSt) || !!tick.isPending;
            if (tickIsPending) {
              // INTEGRATED FIX: was only pendingStatus + isPending — validatedStatus/status stayed old, so isPendingStatus(r) returned false
              // and the row never entered PENDING filters. Now the row IS PENDING, with lifecycle LIVE.
              if (idx < 0) return [...prev, { symbol: tick.symbol, status: tickSt, validatedStatus: tickSt, isPending: true, pendingStatus: tickSt, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? 0, currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? 0 }];
              const next = [...prev];
              next[idx] = { ...prev[idx], status: tickSt, validatedStatus: tickSt, isPending: true, pendingStatus: tickSt, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].price, currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].currentPrice };
              return next;
            }
            const merged = { ...(idx >= 0 ? prev[idx] : { symbol: tick.symbol }), ...tick, symbol: tick.symbol, validatedStatus: tickSt, status: tickSt, lifecycle: lifecycleOf({ ...tick, validatedStatus: tickSt, status: tickSt }), isPending: false, pendingStatus: null, price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? (idx >= 0 ? prev[idx].price : 0), currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? (idx >= 0 ? prev[idx].currentPrice : 0) };
            if (idx >= 0) { const next = [...prev]; next[idx] = merged; return next; }
            return [...prev, merged];
          });
        }
        return;
      }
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
  const activeCount = scannerRows.filter(r => isConfirmedStatus(r) || isPendingStatus(r) || !!r.isPending).length;
  const confirmedCount = scannerRows.filter(r => geminiStatus(r) === 'CONFIRMED' && !isPendingStatus(r)).length;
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
    ['Markets', String(displayRows.length || 6), 'Monitored', 'scanner', TrendingUp, 'from-[#C9A227] to-[#E7C95C]'],
    ['Active Setups', String(activeCount), activeCount ? 'Live now' : 'No setup', 'scanner', Activity, 'from-sky-400 to-sky-300'],
    ['Confirmed', String(confirmedCount), 'Ready to trade', 'signals', Zap, 'from-violet-400 to-violet-300'],
    ['Win Rate', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel, 'history', Check, 'from-emerald-400 to-emerald-300'],
    ['Avg R:R', avgRR, avgRRSub, 'analytics', BarChart3, 'from-[#C9A227] to-violet-400'],
    ['Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`, 'scanner', CircleDot, 'from-sky-400 to-violet-400'],
  ];
  const filteredScanner = search ? displayRows.filter(r => r.symbol.includes(search.toUpperCase())) : displayRows;
  const topScanner = [...filteredScanner].sort((a,b) => (b.score20 ?? b.score?.total ?? 0) - (a.score20 ?? a.score?.total ?? 0)).slice(0, 3);
  // INTEGRATED FIX: was signalsPrev[0] — Top Signal came from Previously Confirmed. Now Live CONFIRMED first, TP1_HIT as fallback.
  const topSignal = signalsLive.find(s => isConfirmedStatus(s)) || signalsPrev[0] || null;
  const NavGroup = ({ title, items }) => (
    <div>
      <p className="px-3 text-[10px] font-bold tracking-[0.18em] text-zinc-400 uppercase mb-2">{title}</p>
      <nav className="space-y-1">{items.map(n => { const Icon = n.icon; const badge = n.id === 'signals' ? signalsLive.filter(s => isConfirmedStatus(s)).length : n.id === 'scanner' ? activeCount : null; const active = page === n.id; return (
        <button key={n.id} onClick={() => go(n.id)} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] font-semibold transition ${active ? 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white shadow-[0_4px_16px_rgba(201,162,39,0.35)]' : 'text-zinc-500 hover:text-[#1A1815] hover:bg-[#FBF9F6]'}`}>
          <Icon size={17} />{n.label}
          {badge ? <span className={`ml-auto text-[11px] font-bold px-2 py-0.5 rounded-full ${active ? 'bg-white text-[#1A1815]' : 'bg-[#1A1815] text-white'}`}>{badge}</span> : null}
        </button>); })}</nav>
    </div>
  );
  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="w-10 h-10 bg-gradient-to-br from-[#C9A227] to-[#E7C95C] rounded-[13px] flex items-center justify-center font-black text-white text-[19px] shadow">S</div>
        <div className="flex-1"><p className="font-bold text-[16px] leading-none tracking-tight text-[#1A1815]">SMC Intelligence</p><p className="text-[11.5px] text-zinc-400 mt-1">Institutional Terminal</p></div>
        <button onClick={() => setMenuOpen(false)} className="lg:hidden p-2 rounded-full hover:bg-[#FBF9F6] text-zinc-400"><X size={18} /></button>
      </div>
      <div className="mt-7 space-y-6 flex-1"><NavGroup title="Trade" items={NAV_TRADE} /><NavGroup title="Manage" items={NAV_MANAGE} /></div>
      <div className="space-y-3 border-t border-[#EDE6D6] pt-4 text-[12px]">
        <div className="flex justify-between items-center"><span className="text-zinc-400">API</span><span className={`flex items-center gap-1.5 font-semibold ${live ? 'text-emerald-600' : 'text-[#A68A2E]'}`}><CircleDot size={11} />{live ? 'Live' : 'Mock'}</span></div>
        <div className="flex justify-between"><span className="text-zinc-400">Gemini AI</span><span className="text-[#1A1815] font-semibold">Decider{isVision ? ' • Vision' : ''}</span></div>
        <div className="flex justify-between"><span className="text-zinc-400">Decision</span><span className="text-[#1A1815] font-semibold text-right truncate max-w-[120px]">{liveData?.source || '—'}</span></div>
        <div className="flex items-center gap-2.5 pt-1">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-400 to-violet-400 flex items-center justify-center text-[12px] text-white font-bold">V</div>
          <div><p className="leading-none font-semibold text-[#1A1815] text-[13px]">Victor Verde</p><p className="text-[11px] text-zinc-400 mt-0.5">Analyst</p></div>
          <span className="ml-auto text-zinc-400 text-[11px]">v1.0.0</span>
        </div>
      </div>
    </>
  );
  return (
    <div className="min-h-screen bg-[#FBF9F6] text-[#1A1815] flex font-sans pb-20 lg:pb-0">
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-white border-r border-[#EDE6D6] p-5 sticky top-0 h-screen">{sidebarContent}</aside>
      {menuOpen && (<><div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden" onClick={() => setMenuOpen(false)} /><aside className="fixed left-0 top-0 bottom-0 w-[280px] max-w-[85vw] bg-white z-50 p-5 flex flex-col lg:hidden shadow-2xl border-r border-[#EDE6D6]">{sidebarContent}</aside></>)}
      <div className="flex-1 min-w-0 overflow-x-clip">
        <header className="sticky top-0 z-30 bg-[#FBF9F6]/85 backdrop-blur-xl border-b border-[#EDE6D6] px-3 sm:px-4 lg:px-6 py-3.5 flex items-center gap-2 sm:gap-3">
          <button onClick={() => setMenuOpen(true)} className="lg:hidden w-9 h-9 shrink-0 flex items-center justify-center rounded-full bg-white border border-[#EDE6D6]"><Menu size={18} /></button>
          <div className="flex items-center gap-2 bg-white border border-[#EDE6D6] rounded-full px-3.5 py-2.5 flex-1 max-w-[440px] min-w-0 focus-within:border-[#C9A227]/50 focus-within:ring-2 focus-within:ring-[#C9A227]/10 transition shadow-sm">
            <Search size={16} className="text-zinc-400 shrink-0" />
            <input value={search} onChange={e => { setSearch(e.target.value); if (e.target.value && page !== 'scanner') setPage('scanner'); }} placeholder="Search markets..." className="bg-transparent outline-none text-[13.5px] w-full placeholder:text-zinc-400 text-[#1A1815]" />
          </div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3 py-1.5 bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white rounded-full font-bold whitespace-nowrap shadow">{session.label}</span>
            <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-semibold whitespace-nowrap ${live ? 'bg-white border-[#EDE6D6] text-[#1A1815]' : 'bg-[#FEF9E7] border-[#F3D97A]/50 text-[#8A6D1B]'}`}><span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />{live ? 'Live • OANDA + Binance' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto shrink-0"><AlertBell symbol={selected.symbol} scannerRows={scannerRows} liveData={liveData} onOpenSignal={(a) => { setSelected({ symbol: a.symbol, price: a.entry || a.price || selected.price }); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); }} /></div>
          <div className="w-9 h-9 shrink-0 rounded-full bg-gradient-to-br from-sky-400 to-violet-400 flex items-center justify-center text-white text-[13px] font-bold">V</div>
        </header>
        <main className="p-3 sm:p-4 lg:p-6 pb-24 lg:pb-6 max-w-[1480px] mx-auto space-y-5 min-w-0">
          {page === 'overview' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div><h1 className="text-[26px] sm:text-[30px] font-bold tracking-tight leading-none">{greetingFor(now)}, Victor</h1><p className="text-zinc-500 text-[13.5px] mt-2">Here is what Gemini is seeing across your markets right now.</p></div>
                <Badge tone={live ? 'green' : 'amber'}>{live ? '● Live Feed' : '● Mock Feed'}</Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {stats.map(([l, v, s, target, Icon, grad]) => (
                  <button key={l} onClick={() => go(target)} className="bg-white border border-[#EDE6D6] rounded-[20px] p-4 sm:p-5 min-w-0 overflow-hidden text-left hover:border-[#C9A227]/40 hover:shadow-[0_8px_30px_rgba(201,162,39,0.10)] transition cursor-pointer group relative">
                    <div className={`absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r ${grad}`} />
                    <div className="flex justify-between items-start"><p className="text-[11px] uppercase tracking-[0.12em] text-zinc-400 font-bold truncate">{l}</p><Icon size={15} className="text-zinc-400 shrink-0" /></div>
                    <p className="text-[26px] sm:text-[28px] font-bold tracking-tight mt-3 tabular whitespace-nowrap text-[#1A1815]">{v}</p>
                    <p className="text-[12px] text-zinc-500 mt-1 truncate flex items-center gap-1">{s} <ArrowUpRight size={12} className="opacity-0 group-hover:opacity-100 transition" /></p>
                  </button>
                ))}
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                <section className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                  <div className="flex justify-between items-center"><h2 className="font-bold text-[16px] tracking-tight">Top Signal</h2><button onClick={() => go('signals')} className="text-[12px] font-bold text-sky-600 hover:text-sky-700 underline underline-offset-4">All signals →</button></div>
                  {topSignal ? <div className="mt-4"><SignalCard s={topSignal} onOpen={setOpenSignal} /></div> : <p className="text-[13px] text-zinc-500 mt-4 leading-relaxed">No CONFIRMED yet. Scanner is watching for the next setup.</p>}
                </section>
                <section className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                  <div className="flex justify-between items-center"><h2 className="font-bold text-[16px] tracking-tight">Top Scanner</h2><button onClick={() => go('scanner')} className="text-[12px] font-bold text-sky-600 hover:text-sky-700 underline underline-offset-4">Full scanner →</button></div>
                  <div className="mt-4 space-y-2">
                    {topScanner.map(r => (
                      <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className="w-full flex items-center justify-between gap-2 bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl px-3.5 py-3 text-left hover:bg-white hover:border-[#C9A227]/30 transition">
                        <span className="flex items-center gap-2.5 min-w-0"><span className="font-bold text-[13.5px] text-[#1A1815]">{r.symbol}</span><Badge tone={isPendingStatus(r) ? 'amber' : geminiStatus(r) === 'CONFIRMED' ? 'green' : geminiStatus(r) === 'TESTING' ? 'amber' : 'gray'}>{isPendingStatus(r) ? `⏳ ${String(geminiStatus(r)).replace('PENDING_', 'PENDING ')}` : geminiStatus(r)}</Badge></span>
                        <span className="flex items-center gap-2 shrink-0"><span className="font-mono tabular text-[12px] text-zinc-500">{fmt(r.symbol, r.price ?? r.currentPrice)}</span><span className="font-mono tabular text-[12px] font-bold text-[#1A1815]">{scoreLabel(r)}</span><ChevronRight size={14} className="text-zinc-400" /></span>
                      </button>
                    ))}
                  </div>
                  <button onClick={() => handleSelect(selected)} className="mt-4 w-full py-3 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12.5px] font-bold shadow-[0_4px_16px_rgba(201,162,39,0.35)] hover:brightness-[1.03] transition">Open Live Analysis — {selected.symbol} →</button>
                </section>
              </div>
              <section className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                <h2 className="font-bold text-[16px] tracking-tight">Quick Pick</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {displayRows.map(r => (
                    <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className={`px-4 py-2.5 rounded-full border text-[12.5px] font-bold transition ${selected.symbol === r.symbol ? 'bg-[#1A1815] text-white border-[#1A1815] shadow' : 'bg-[#FBF9F6] border-[#EDE6D6] text-zinc-600 hover:border-[#C9A227]/40 hover:text-black'}`}>{r.symbol} • {fmt(r.symbol, r.price ?? r.currentPrice)}</button>
                  ))}
                </div>
                {!scannerRows.length && <p className="text-[11px] text-[#A68A2E] mt-2">Scanner offline — showing all 6 instruments. Tap one to open Live anyway.</p>}
              </section>
            </>
          )}
          {page === 'scanner' && (<><div className="flex items-center justify-between"><h1 className="font-bold text-[22px] tracking-tight">Market Scanner</h1><p className="text-[12px] text-zinc-500 hidden sm:block">Tap a row → Live Analysis</p></div><Scanner onSelect={handleSelect} selected={selected} /></>)}
          {page === 'live' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h1 className="font-bold text-[22px] tracking-tight">Live Analysis — {selected.symbol}</h1><p className="font-mono text-[13px] text-zinc-500 mt-1 tabular">{fmt(selected.symbol, selected.price)}</p></div>
                <div className="flex gap-1 bg-white border border-[#EDE6D6] rounded-full p-1 shadow-sm">{['30m','1H','4H'].map(t => <button key={t} onClick={() => setTf(t)} className={`px-4 py-1.5 text-[12px] font-bold rounded-full transition ${t === tf ? 'bg-[#1A1815] text-white shadow' : 'text-zinc-500 hover:text-black'}`}>{t}</button>)}</div>
              </div>
              <div className="grid lg:grid-cols-[1fr_320px] gap-4">
                <div className="min-w-0">
                  {!liveData && loading ? <div className="bg-white border border-[#EDE6D6] rounded-[24px] h-[360px] sm:h-[460px] flex items-center justify-center text-zinc-500 text-[13px] px-4 text-center">Loading live candles from {selected.symbol}...</div> : <ChartPanel symbol={selected.symbol} tf={tf} analysis={liveData} />}
                  {(liveData?.reactionZones?.length > 0 || liveData?.marketLocations?.reactionZones?.length > 0) && (
                    <details className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 mt-4 group shadow-sm" open>
                      <summary className="flex justify-between items-center cursor-pointer list-none"><span className="font-bold text-[15px] tracking-tight">Reaction Zones — Live</span>{liveData?.alertType && liveData.alertType !== 'NO ALERT' && <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : 'amber'}>{liveData.alertType}</Badge>}</summary>
                      {liveData?.alertReason && <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">{liveData.alertReason}</p>}
                      <p className="text-[10.5px] text-zinc-400 mt-2">Zone location is not a trade signal. Wait for directional price-action confirmation and a valid risk/reward setup.</p>
                      <div className="mt-3 space-y-2">{(liveData.reactionZones?.length ? liveData.reactionZones : liveData.marketLocations?.reactionZones || []).map(z => (
                        <div key={z.id} className={`flex justify-between gap-3 border rounded-2xl p-3.5 text-[12px] ${liveData.activeZone?.id === z.id ? 'border-[#C9A227]/50 bg-[#FEF9E7]' : 'border-[#EDE6D6] bg-[#FBF9F6]'}`}>
                          <div className="min-w-0"><p className="font-bold text-[#1A1815] truncate">{z.name} <span className="text-zinc-400 font-normal">• {z.timeframe || z.tf}</span></p><p className="text-zinc-500 mt-0.5 truncate">{z.whyItMatters}</p><p className="text-[11px] text-zinc-400 mt-0.5">Touches: {z.touches ?? 0} • {z.freshness || 'Freshness unknown'} • Edge distance: {fmt(selected.symbol, z.distanceToPrice)}{z.distanceATR != null ? ` (${z.distanceATR} ATR)` : ''}</p></div>
                          <div className="text-right shrink-0"><Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge><p className="font-mono tabular mt-1.5 text-[#1A1815]">{fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}</p><p className="text-[11px] text-zinc-400">{z.quality || (z.qualityScore != null ? `Zone quality ${z.qualityScore}/12` : 'Quality not scored')} • Mid {fmt(selected.symbol, z.midpoint)}</p></div>
                        </div>
                      ))}</div>
                    </details>
                  )}
                </div>
                <div className="space-y-4">
                  <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-sm"><h3 className="font-bold text-[15px] tracking-tight">Multi-Timeframe {isGeminiMTF && <span className="text-[11px] text-violet-600 font-bold">• Gemini Vision</span>}</h3>
                    <div className="mt-4 space-y-3">{mtfData ? Object.entries(mtfData).map(([tfName, r]) => (
                      <div key={tfName} className="border border-[#EDE6D6] rounded-2xl p-3.5 bg-[#FBF9F6]"><div className="flex justify-between items-center"><span className="font-bold text-[13px] text-[#1A1815]">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-zinc-500 mt-1.5">{r.trend || '—'} • {r.structure || '—'}</p>{r.note ? <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{r.note}</p> : <p className="text-[11px] text-zinc-400 mt-1 tabular">{isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}</p>}</div>
                    )) : <p className="text-[12px] text-zinc-500 mt-3">Gemini is reading the chart...</p>}</div>
                  </div>
                  <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-sm"><h3 className="font-bold text-[15px] tracking-tight">Support / Resistance {isGeminiSR && <span className="text-[11px] text-violet-600 font-bold">• Gemini Vision</span>}</h3>
                    {isLegit && liveData?.htfSRBlocked && <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl text-[12px] text-rose-700 font-medium">⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}</div>}
                    {isLegit && liveData?.srConfluence?.atSR && <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-[12px] text-emerald-700 font-medium">★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})</div>}
                    <div className="mt-4 space-y-2">
                      {isGeminiSR ? srData.map((z,i) => <div key={`g-${i}`} className="flex justify-between text-[12px]"><span className={z.type === 'RESISTANCE' ? 'text-rose-600 font-semibold' : 'text-emerald-600 font-semibold'}>Gemini {z.tf || ''} {z.type}</span><span className="font-mono tabular text-zinc-600">{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || ''}</span></div>) : (<>
                        {(liveData?.srWeekly || []).map((z,i) => <div key={`w-${i}`} className="flex justify-between text-[12px]"><span className="text-violet-600 font-semibold">Weekly {z.type} (engine)</span><span className="font-mono tabular text-zinc-600">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                        {(liveData?.srDaily || []).map((z,i) => <div key={`d-${i}`} className="flex justify-between text-[12px]"><span className="text-sky-600 font-semibold">Daily {z.type} (engine)</span><span className="font-mono tabular text-zinc-600">{fmt(selected.symbol, z.price)} • {z.touches}x • {z.strength}</span></div>)}
                        {(!liveData?.srWeekly?.length && !liveData?.srDaily?.length) && (liveData?.marketLocations?.supportResistance || []).slice(0,6).map((z,i) => <div key={`ml-${i}`} className="flex justify-between text-[12px]"><span className={z.type==='RESISTANCE'?'text-rose-600 font-semibold':'text-emerald-600 font-semibold'}>Mapped {z.tf} {z.type}</span><span className="font-mono tabular text-zinc-600">{fmt(selected.symbol,z.price)} • {z.touches}x • {z.strength}</span></div>)}
                      </>)}
                      {!(isGeminiSR || liveData?.srZones?.length || liveData?.srDaily?.length || liveData?.srWeekly?.length || liveData?.marketLocations?.supportResistance?.length) && <p className="text-[12px] text-zinc-500">Gemini found no SR that matters on this chart.</p>}
                    </div>
                  </div>
                </div>
              </div>
              <div className="grid lg:grid-cols-[1fr_380px] gap-4">
                <div className="space-y-3 min-w-0">
                  {liveData && <QualityScore result={liveData} />}
                  {showTesting && (<div className="bg-[#FEF9E7] border border-[#F3D97A]/60 rounded-[20px] p-4 text-[12px] text-[#8A6D1B] font-medium">Waiting for a confirmed reaction at a mapped location. Status: {liveData.status} • Score: {scoreLabel(liveData)} • {liveData.alertReason || ''}</div>)}
                </div>
                <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 h-fit shadow-sm"><h3 className="font-bold text-[15px] tracking-tight">SMC Breakdown — {selected.symbol} {isGeminiSMC && <span className="text-[11px] text-violet-600 font-bold">• Gemini Vision</span>}</h3>
                  {isGeminiSMC ? smcData.map(group => (
                    <div key={group.title} className="mt-5"><p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold">{group.title}</p><div className="mt-2.5 space-y-2">{(group.items || []).map(i => <div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-emerald-600" /> : <X size={14} className="text-zinc-300" />}<span className={i.ok ? 'text-zinc-700' : 'text-zinc-400'}>{i.label}</span></div>)}</div></div>
                  )) : <p className="text-[12px] text-zinc-500 mt-3">Engine hints — Gemini has not returned SMC yet.</p>}
                  <div className="mt-5 flex gap-2 p-3 bg-sky-50 border border-sky-200 rounded-2xl text-[11px] text-sky-800 leading-relaxed"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> Reaction zones and support/resistance define where to watch. Price-action confirmation decides whether a setup can form; OB/BB/FVG are confluence, not automatic entries.</div>
                </div>
              </div>
              <details className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-sm"><summary className="cursor-pointer font-bold text-[15px] tracking-tight list-none flex justify-between">All Instruments — Engine vs Gemini <span className="text-[12px] font-sans font-medium text-zinc-400">Tap to expand ↓</span></summary><div className="mt-4"><QualityScoreList items={displayRows} selected={selected.symbol} onSelect={(symbol) => { const row = displayRows.find(r => r.symbol === symbol); handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 }); }} /></div></details>
            </>
          )}
          {page === 'signals' && (
            <>
              <div className="flex flex-wrap justify-between gap-2 items-center"><h1 className="font-bold text-[22px] tracking-tight">AI Trade Signals</h1><p className="text-[12px] text-zinc-500">Gemini 3.5 Flash Lite (Decider) <span className="ml-1 px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold">VISION</span></p></div>
              <div className="flex gap-1.5 flex-wrap">{[{ key: 'LIVE', label: `Live • ${signalsLive.length}` }, { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` }, { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` }].map(t => <button key={t.key} onClick={() => setSignalsTab(t.key)} className={`px-3.5 py-2 text-[12px] font-bold rounded-full border whitespace-nowrap transition ${signalsTab === t.key ? 'bg-[#1A1815] text-white border-[#1A1815] shadow' : 'bg-white text-zinc-500 border-[#EDE6D6] hover:text-black'}`}>{t.label}</button>)}</div>
              <p className="text-[11px] text-zinc-400">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'TP1_HIT only — TP1 closed, tracking TP2.' : signalsTab === 'LIVE' ? 'CONFIRMED + ⏳ PENDING + TESTING ideas. CONFIRMED shows an Entry card, TESTING is text only.' : 'SL hit / TP2 hit / Expired. History only.'}</p>
              {!signals.length ? (
                <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-8 text-center shadow-sm">
                  <p className="font-bold text-[16px] tracking-tight">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'No TP1_HIT yet.' : signalsTab === 'LIVE' ? 'No Live setups right now.' : 'No Previously Invalidated yet.'}</p>
                  <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">{liveData?.reason || 'Gemini scans the chart image + candles every cycle. Engine is hints only — it cannot CONFIRM.'}</p>
                  {liveData?.reasoningFor && <p className="text-[12px] mt-2 leading-relaxed text-[#A68A2E] font-medium">{liveData.reasoningFor}</p>}
                  {liveData?.reasoningAgainst && <p className="text-[12px] mt-1 leading-relaxed text-rose-700/80">Against: {liveData.reasoningAgainst}</p>}
                  {liveData?.missingConditions?.length > 0 && (
                    <div className="max-w-[560px] mx-auto text-left mt-4">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold text-center">Missing for Confirmed</p>
                      <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-zinc-700">{liveData.missingConditions.map((m, i) => <li key={i} className="flex gap-2"><span className="text-zinc-400">•</span><span>{m}</span></li>)}</ul>
                    </div>
                  )}
                  <p className="text-[11px] text-zinc-400 mt-4 tabular">Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}</p>
                </div>
              ) : signalsTab === 'LIVE' ? (
                <div className="space-y-3">{signals.map(s => {
                  const st = String(s.validatedStatus || s.status || '').toUpperCase();
                  const isTest = st === 'TESTING';
                  if (isTest) return (
                    <div key={`${s.symbol}-${s.entry}-${st}`} className="bg-white border border-[#EDE6D6] rounded-[22px] p-5">
                      <div className="flex flex-wrap gap-2 items-center"><span className="font-bold">{s.symbol}</span><Badge tone="amber">TESTING — idea only</Badge><Badge tone="gray">{scoreLabel(s)}</Badge></div>
                      <p className="text-[13px] text-zinc-600 mt-3 leading-relaxed">{s.aiExplanation || s.explanation || 'Watching zone — waiting for CONFIRMED.'}</p>
                      <button onClick={() => handleSelect({ symbol: s.symbol, price: s.price ?? s.currentPrice })} className="mt-3 text-[12px] font-bold text-sky-600 underline underline-offset-4">Open in Live Analysis →</button>
                    </div>
                  );
                  return <SignalCard key={`${s.symbol}-${s.entry}-${st}`} s={s} onOpen={setOpenSignal} />;
                })}</div>
              ) : <div className="space-y-3">{signals.map(s => <SignalCard key={`${s.symbol}-${s.entry}-${s.isPending ? 'pending' : s.validatedStatus || s.status}`} s={s} onOpen={setOpenSignal} />)}</div>}
            </>
          )}
          {page === 'tracker' && <TradeTracker />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'analytics' && <Analytics />}
          {page === 'backtest' && <BacktestPage />}
          <p className="text-center text-[11px] text-zinc-400 pb-4">SMC Intelligence v1.0.0 • Gemini 3.5 Flash Lite (Decider + Vision) • OANDA + Binance • No Yahoo</p>
        </main>
      </div>
      <nav className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-[#EDE6D6] px-2 py-2 flex justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.05)]">
        {NAV.slice(0, 5).map(n => { const Icon = n.icon; const active = page === n.id; return <button key={n.id} onClick={() => go(n.id)} className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-xl text-[10px] font-bold ${active ? 'text-[#1A1815] bg-[#FEF9E7]' : 'text-zinc-400'}`}><Icon size={20} />{n.label.split(' ')[0]}</button>; })}
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-xl text-[10px] font-bold text-zinc-400"><Menu size={20} />More</button>
      </nav>
      {openSignal && (
        <>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50" onClick={() => setOpenSignal(null)} />
          <div className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-white border border-[#EDE6D6] z-50 rounded-[24px] flex flex-col overflow-hidden shadow-2xl">
            <div className="h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
            <div className="flex justify-between items-center p-4 border-b border-[#F3EEE2]"><div className="flex items-center gap-2 flex-wrap"><span className="font-bold text-[16px] text-[#1A1815]">{openSignal.symbol}</span><Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : signalSide(openSignal) === 'SHORT' ? 'red' : 'gray'}>{signalSide(openSignal) === 'LONG' ? 'LONG' : signalSide(openSignal) === 'SHORT' ? 'SHORT' : '—'}</Badge><Badge tone={isPendingStatus(openSignal) ? 'amber' : 'green'}>{isPendingStatus(openSignal) ? `⏳ ${String(openSignal.validatedStatus || openSignal.status).replace('PENDING_', 'PENDING ')}` : (openSignal.validatedStatus || openSignal.status)}</Badge></div><button onClick={() => setOpenSignal(null)} className="p-2 rounded-full hover:bg-[#FBF9F6] text-zinc-400"><X size={18} /></button></div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 break-words">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">{[['Entry', fmt(openSignal.symbol, openSignal.entry)], ['SL', fmt(openSignal.symbol, openSignal.sl)], ['TP1 / TP2', `${fmt(openSignal.symbol, openSignal.tp1)} / ${fmt(openSignal.symbol, openSignal.tp2)}`], ['R:R • Score', `${openSignal.rr}R • ${scoreLabel(openSignal)}`]].map(([l, v]) => <div key={l} className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl px-3 py-3"><p className="text-zinc-400 text-[11px] uppercase tracking-wider font-bold">{l}</p><p className="font-mono font-bold tabular text-[#1A1815] mt-1">{v}</p></div>)}</div>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-zinc-700">{openSignal.aiExplanation || openSignal.explanation}</p>
              {openSignal.reasoningFor && <p className="text-[12px] text-emerald-700"><b>For:</b> <span className="text-zinc-600">{openSignal.reasoningFor}</span></p>}
              {openSignal.reasoningAgainst && <p className="text-[12px] text-rose-700"><b>Against:</b> <span className="text-zinc-600">{openSignal.reasoningAgainst}</span></p>}
              {openSignal.invalidation && <p className="text-[12px] text-zinc-500"><b>Invalidation:</b> {openSignal.invalidation}</p>}
              {openSignal.finalDecision && <p className="text-[12px] font-bold text-[#1A1815]">Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}</p>}
              {openSignal.activeZone && <p className="text-[12px] text-zinc-500"><b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}</p>}
              <p className="text-[11px] text-zinc-400">Analysis only, not a recommendation.</p>
              <button onClick={() => { setSelected({ symbol: openSignal.symbol, price: openSignal.entry }); setOpenSignal(null); setPage('live'); }} className="w-full py-3 rounded-full bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12.5px] font-bold shadow">Open in Live Analysis →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}