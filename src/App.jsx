import { useState, useEffect, useMemo } from 'react';
import RecentTestingSetups from './components/RecentTestingSetups';
import { syncTone } from './theme.js';
import { fetchAttentionCount } from './lib/attention';
import { RollingValue } from './lib/rollingValue';
import { API_URL } from './lib/api';
import { useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu, ChevronRight, ArrowUpRight, TrendingUp, Activity, FlaskConical, GitCompare, CalendarDays } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore, { QualityScoreList } from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import NewsProtectionBanner from './components/NewsProtectionBanner';
import WorkspacePage from './components/WorkspacePage';
import HistoryPage from './pages/HistoryPage';
import WeeklyPerformancePage from './pages/WeeklyPerformancePage';
import SettingsPage from './pages/SettingsPage';
import TradeTracker from './pages/TradeTracker';
import DualSystemDashboard from './pages/DualSystemDashboard';
import BacktestPage from './pages/BacktestPage';
import NewsPage from './pages/NewsPage';
import AttentionPage from './pages/AttentionPage';
import OptimizationPage from './pages/OptimizationPage';
import { useLiveAnalysis } from './hooks/useLiveAnalysis';
import { fetchScanner, fetchHistory, connectLivePrices, fetchSettings } from './lib/api';
import { selectSystemScore, identifyScoreSystem } from './lib/scoreSelection';

const NAV_TRADE = [
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'scanner', label: 'Opportunity Scanner', icon: ScanSearch },
  { id: 'live', label: 'Market Workbench', icon: CandlestickChart },
  { id: 'signals', label: 'Signal Desk', icon: Zap },
];
const NAV_INTELLIGENCE = [
  { id: 'dual-lab', label: 'Engine vs Gemini', icon: GitCompare },
  { id: 'attention', label: 'Attention Center', icon: CalendarDays },
  { id: 'backtest', label: 'Strategy Replay', icon: FlaskConical },
  { id: 'optimization', label: 'Optimization Lab', icon: TrendingUp },
];
const NAV_MANAGE = [
  { id: 'history', label: 'Trade Journal', icon: History },
  { id: 'tracker', label: 'Position Tracker', icon: Activity },
  { id: 'analytics', label: 'Performance', icon: BarChart3 },
  { id: 'settings', label: 'System Settings', icon: Settings },
];
const NAV = [...NAV_TRADE, ...NAV_INTELLIGENCE, ...NAV_MANAGE];
const FALLBACK_SYMBOLS = ['XAUUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const eyebrowCls = 'text-[10px] font-extrabold uppercase tracking-[.22em] text-slate-400';
const panelCls = 'rounded-[28px] border border-slate-200/80 bg-white shadow-[0_20px_50px_rgba(15,23,42,.06)]';
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function Badge({ children, tone }) {
  const c = {
    green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    red: 'bg-rose-50 text-rose-800 border-rose-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    violet: 'bg-slate-50 text-slate-700 border-slate-200',
    sky: 'bg-white text-slate-700 border-slate-200',
    gold: 'bg-slate-950 border-slate-950',
    gray: 'bg-white text-slate-500 border-slate-200',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-1 text-[10px] font-extrabold border rounded-full whitespace-nowrap ${c}`} style={tone === 'gold' ? { color: '#ffffff' } : undefined}>{children}</span>;
}
function blockReason(s) {
  const f = s?.structuralFailures ?? s?.gemini?.structuralFailures ?? s?.systems?.gemini?.structuralFailures;
  return Array.isArray(f) && f.length ? String(f[0]) : null;
}
function probLabel(sig) {
  const v = Number(sig?.probability ?? sig?.gemini?.probability);
  return Number.isFinite(v) ? `${Math.round(v)}%` : '—';
}
function scoreLabel(d) { const system = identifyScoreSystem(d); if (!system) return '—'; const score = selectSystemScore(d, system); return score == null ? '—' : `${score}/20`; }
function geminiStatus(r) { return r?.validatedStatus || r?.status || 'WAITING'; }
function isPendingStatus(v) { return String(v?.validatedStatus || v?.status || v || '').toUpperCase().startsWith('PENDING_'); }
function isConfirmedStatus(v) { return String(v?.validatedStatus || v?.status || '').toUpperCase() === 'CONFIRMED'; }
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
  const sydney = inRange(22, 7), tokyo = inRange(0, 9), london = inRange(7, 16), ny = inRange(12, 21);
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
  const isLong = side === 'LONG', isShort = side === 'SHORT';
  const st = String(s.validatedStatus || s.status || '').toUpperCase();
  const isPending = isPendingStatus(s) || !!s.isPending;
  if (!isConfirmedStatus(s) && !isPending) return null;
  return (
    <button onClick={() => onOpen(s)} className={`group relative w-full overflow-hidden text-left bg-white border rounded-[28px] p-6 shadow-[0_16px_40px_rgba(15,23,42,.05)] transition hover:shadow-[0_24px_60px_rgba(15,23,42,.10)] ${isPending ? 'border-amber-200' : 'border-slate-200/80 hover:border-slate-300'}`}>
      <div className={`absolute inset-x-0 top-0 h-1 ${isPending ? 'bg-amber-400' : 'bg-slate-950'}`} />
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[18px] font-extrabold tracking-tight text-slate-950">{s.symbol}</span>
          <Badge tone={isLong ? 'green' : isShort ? 'red' : 'gray'}>{isLong ? '▲ LONG' : isShort ? '▼ SHORT' : '—'}</Badge>
          <Badge tone={s.signalOrigin === 'ENGINE' ? 'violet' : 'gold'}>{s.signalOrigin === 'ENGINE' ? 'SMC ENGINE' : 'GEMINI'}</Badge>
          {!isPending && blockReason(s) ? <Badge tone="amber">NOT PUBLISHED</Badge> : <Badge tone={isPending ? 'amber' : st === 'CONFIRMED' ? 'green' : 'gray'}>{isPending ? `⏳ ${st.replace('PENDING_', 'PENDING ')}` : (s.validatedStatus || s.status)}</Badge>}
          {s.srConfluence?.atSR && <Badge tone="gold">★ SR Confluence</Badge>}
          {s.structure?.trend && s.structure.trend !== 'RANGE' && <Badge tone="gray">{s.structure.trend === 'UP' ? '↗ Uptrend' : '↘ Downtrend'}</Badge>}
          {(s.structure?.patterns || []).filter(p => p.status === 'CONFIRMED').map(p => <Badge key={p.name} tone={p.bias === 'BULLISH' ? 'green' : 'red'}>{p.name}</Badge>)}
          {(s.missingConditions || []).some(m => /breakdown is missing/i.test(String(m))) && <Badge tone="amber">Breakdown missing</Badge>}
        </div>
        <span className="flex items-center gap-1 text-[11px] text-slate-400 font-extrabold">Details <ChevronRight size={13} className="transition group-hover:translate-x-0.5" /></span>
      </div>
      {!isPending && blockReason(s) && <p className="mt-3 text-[12px] font-semibold text-amber-700">Not published: {blockReason(s)}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-6">
        {[['Entry', fmt(s.symbol, s.entry)], ['Stop Loss', fmt(s.symbol, s.sl)], ['TP1 / TP2', `${fmt(s.symbol, s.tp1)} / ${fmt(s.symbol, s.tp2)}`], ['R:R • Score • Chance', `${s.rr}R • ${scoreLabel(s)} • ${probLabel(s)}`]].map(([l, v]) => (
          <div key={l} className="rounded-2xl border border-slate-100 bg-slate-50/70 px-3.5 py-3"><p className="text-[9px] uppercase tracking-[.14em] text-slate-400 font-extrabold">{l}</p><p className="font-mono font-extrabold text-[13px] text-slate-950 mt-1.5 tabular-nums">{v}</p></div>
        ))}
      </div>
      <p className="text-[13px] text-slate-500 mt-4 leading-relaxed line-clamp-2">{s.aiExplanation || s.explanation || s.reason}</p>
    </button>
  );
}

const PAGE_PATHS = { overview: '/overview', scanner: '/scanner', live: '/workbench', signals: '/signals', 'dual-lab': '/dual-lab', news: '/news', attention: '/attention', backtest: '/backtest', optimization: '/optimization', history: '/history', weekly: '/weekly-performance', tracker: '/tracker', analytics: '/analytics', settings: '/settings' };
const PATH_PAGES = { ...Object.fromEntries(Object.entries(PAGE_PATHS).map(([page, path]) => [path, page])), '/analysis': 'live', '/live-analysis': 'live' };

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const page = PATH_PAGES[location.pathname.replace(/\/$/, '')] || 'overview';
  const setPage = (nextPage) => navigate(PAGE_PATHS[nextPage] || PAGE_PATHS.overview);
  useEffect(() => { if (!PATH_PAGES[location.pathname.replace(/\/$/, '')]) navigate(PAGE_PATHS.overview, { replace: true }); }, [location.pathname, navigate]);
  const [menuOpen, setMenuOpen] = useState(false);
  const SELECTION_KEY = 'smc-market-selection-v1';
  const savedSelection = (() => { try { return JSON.parse(localStorage.getItem(SELECTION_KEY)) || {}; } catch { return {}; } })();
  const [selected, setSelected] = useState({ symbol: savedSelection.symbol || 'XAUUSD', price: Number(savedSelection.price) || 2648 });
  const [tf, setTf] = useState(savedSelection.tf || '4H');
  useEffect(() => { try { localStorage.setItem(SELECTION_KEY, JSON.stringify({ symbol: selected.symbol, price: selected.price, tf })); } catch {} }, [selected.symbol, selected.price, tf]);
  const [enabledSymbols, setEnabledSymbols] = useState(FALLBACK_SYMBOLS);
  const [openSignal, setOpenSignal] = useState(null);
  const [signalsTab, setSignalsTab] = useState('LIVE');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const ping = () => { if (document.visibilityState === 'visible') fetch(`${API_URL}/api/health`, { cache: 'no-store' }).catch(() => {}); };
    ping();
    const t = setInterval(ping, 9 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') ping(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  const [attentionCount, setAttentionCount] = useState(0);
  useEffect(() => { let alive = true; const run = async () => { const n = await fetchAttentionCount(); if (alive) setAttentionCount(n); }; run(); const t = setInterval(run, 60000); return () => { alive = false; clearInterval(t); }; }, []);
  useEffect(() => { syncTone(); }, [location.pathname]);
  const session = getSession(now);
  const shouldLoadLive = page === 'live';
  const { data, loading, live } = useLiveAnalysis(shouldLoadLive ? selected.symbol : null, '4H');
  useEffect(() => { let active = true; fetchSettings().then(s => { if (active && Array.isArray(s?.symbols) && s.symbols.length) { setEnabledSymbols(s.symbols); if (!s.symbols.includes(selected.symbol)) setSelected(cur => ({ ...cur, symbol: s.symbols[0] })); } }).catch(() => {}); return () => { active = false; }; }, []);
  const [scannerRows, setScannerRows] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyStats, setHistoryStats] = useState({});
  const displayRows = useMemo(() => {
    const bySym = new Map();
    for (const sym of FALLBACK_SYMBOLS) bySym.set(sym, { symbol: sym, price: 0, currentPrice: 0, score20: 0, status: 'WAITING', validatedStatus: 'WAITING' });
    for (const r of scannerRows) { if (!r?.symbol) continue; bySym.set(r.symbol, { ...bySym.get(r.symbol), ...r, systems: r.systems || bySym.get(r.symbol)?.systems, engineSignal: r.engineSignal || bySym.get(r.symbol)?.engineSignal }); }
    if (bySym.has(selected.symbol)) { const cur = bySym.get(selected.symbol); bySym.set(selected.symbol, { ...cur, price: selected.price, currentPrice: selected.price }); }
    return [...bySym.values()];
  }, [scannerRows, selected.symbol, selected.price]);
  const { allSignals, signalsLive, signalsPrev, signalsInv } = useMemo(() => {
    const records = [];
    const addSystem = (row, systemKey) => {
      const d = row?.systems?.[systemKey] || row?.systemResults?.[systemKey.toUpperCase()] || (systemKey === 'engine' && (row?.engineSignal || String(row?.signalOrigin || '').toUpperCase() === 'ENGINE') ? row?.engineSignal || row : null) || (systemKey === 'gemini' && String(row?.signalOrigin || '').toUpperCase() === 'GEMINI' ? row : null);
      if (!d) return;
      const status = String(d.validatedStatus || d.status || 'WAITING').toUpperCase();
      if (['WAITING', 'OFF', 'UNAVAILABLE', 'NO_TRADE', ''].includes(status) && d.entry == null) return;
      const origin = systemKey === 'engine' ? 'ENGINE' : 'GEMINI';
      records.push({ ...row, ...d, symbol: row.symbol || d.symbol, price: row.price ?? d.price, system: origin, signalOrigin: origin, status, validatedStatus: status, lifecycle: status === 'TP1_HIT' ? 'PREVIOUSLY_CONFIRMED' : ['INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(status) ? 'PREVIOUSLY_INVALIDATED' : 'LIVE', isPending: status.startsWith('PENDING_') });
    };
    for (const row of scannerRows) { if (!row?.symbol) continue; addSystem(row, 'engine'); addSystem(row, 'gemini'); }
    if (data?.systems) { addSystem({ ...data, symbol: data.symbol, price: data.price ?? data.livePrice }, 'engine'); addSystem({ ...data, symbol: data.symbol, price: data.price ?? data.livePrice }, 'gemini'); }
    const unique = new Map();
    for (const r of records) { const key = `${r.signalOrigin}-${r.symbol}-${r.entry ?? 'none'}-${r.validatedStatus}`; unique.set(key, r); }
    const all = [...unique.values()];
    const liveAll = all.filter(r => r.lifecycle === 'LIVE' && (r.entry != null || ['TESTING', 'WATCHING', 'PENDING_SL', 'PENDING_TP1', 'PENDING_TP2'].includes(r.validatedStatus)));
    const prevAll = all.filter(r => r.lifecycle === 'PREVIOUSLY_CONFIRMED');
    const invAll = all.filter(r => r.lifecycle === 'PREVIOUSLY_INVALIDATED');
    return { allSignals: all, signalsLive: liveAll, signalsPrev: prevAll, signalsInv: invAll };
  }, [scannerRows, data]);
  const signals = signalsTab === 'LIVE' ? signalsLive : signalsTab === 'PREVIOUSLY_INVALIDATED' ? signalsInv : signalsPrev;
  const liveData = data;
  const isLegit = isConfirmedStatus(liveData) || String(liveData?.systems?.engine?.validatedStatus || liveData?.systems?.engine?.status || '').toUpperCase() === 'CONFIRMED';
  const mtfData = liveData?.geminiMTF || liveData?.mtf || null;
  const isGeminiMTF = !!liveData?.geminiMTF;
  const srData = Array.isArray(liveData?.geminiSR) ? liveData.geminiSR : [];
  const engineStaticSR = liveData?.systems?.engine?.staticSR || liveData?.engineSignal?.staticSR || liveData?.staticSR || liveData?.analysis?.staticSR || {};
  const asLevels = (value) => Array.isArray(value) ? value : Array.isArray(value?.levels) ? value.levels : Array.isArray(value?.zones) ? value.zones : [];
  const engineSRData = [...asLevels(engineStaticSR.weekly || liveData?.srWeekly), ...asLevels(engineStaticSR.daily || liveData?.srDaily), ...asLevels(engineStaticSR.h1 || liveData?.srZones)].filter(z => z && Number.isFinite(Number(z.price)));
  const uniqueEngineSR = [...new Map(engineSRData.map(z => [`${z.tf || ''}:${z.type || ''}:${Number(z.price).toFixed(8)}`, z])).values()];
  const isGeminiSR = srData.length > 0;
  const smcData = liveData?.geminiSMC || null;
  const isGeminiSMC = !!liveData?.geminiSMC?.length;
  const isVision = !!isGeminiMTF || !!isGeminiSR || !!isGeminiSMC;
  const liveScoreSystem = identifyScoreSystem(liveData);
  const liveOwnedScore = liveScoreSystem ? selectSystemScore(liveData, liveScoreSystem) : null;
  const showTesting = liveData && (String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'TESTING' || (String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'WAITING' && liveOwnedScore !== null && liveOwnedScore >= 12));
  useEffect(() => {
    const load = async () => {
      try { const res = await fetchScanner(); const rows = Array.isArray(res) ? res : res?.data || []; if (rows.length) setScannerRows(rows); } catch {}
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
              if (idx < 0) return [...prev, { symbol: tick.symbol, status: tickSt, validatedStatus: tickSt, isPending: true, pendingStatus: tickSt, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? 0, currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? 0 }];
              const next = [...prev];
              const origin = String(tick.signalOrigin || '').toUpperCase(); const key = origin === 'ENGINE' ? 'engine' : origin === 'GEMINI' ? 'gemini' : null;
              const systems = key ? { ...(prev[idx].systems || {}), [key]: { ...(prev[idx].systems?.[key] || {}), ...tick, system: origin, status: tickSt, validatedStatus: tickSt } } : prev[idx].systems;
              next[idx] = { ...prev[idx], ...(systems ? { systems } : {}), status: tickSt, validatedStatus: tickSt, isPending: true, pendingStatus: tickSt, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].price, currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].currentPrice };
              return next;
            }
            const base = idx >= 0 ? prev[idx] : { symbol: tick.symbol }; const origin = String(tick.signalOrigin || '').toUpperCase(); const key = origin === 'ENGINE' ? 'engine' : origin === 'GEMINI' ? 'gemini' : null;
            const systems = key ? { ...(base.systems || {}), [key]: { ...(base.systems?.[key] || {}), ...tick, system: origin, status: tickSt, validatedStatus: tickSt } } : base.systems;
            const merged = { ...base, ...tick, ...(systems ? { systems } : {}), symbol: tick.symbol, validatedStatus: tickSt, status: tickSt, lifecycle: lifecycleOf({ ...tick, validatedStatus: tickSt, status: tickSt }), isPending: false, pendingStatus: null, price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? (idx >= 0 ? prev[idx].price : 0), currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? (idx >= 0 ? prev[idx].currentPrice : 0) };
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
    const h = (e) => { const a = e.detail; if (!a?.symbol) return; setSelected({ symbol: a.symbol, price: a.entry || a.price || 0 }); setTf('4H'); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); };
    window.addEventListener('smc-open-signal', h); return () => window.removeEventListener('smc-open-signal', h);
  }, []);
  const handleSelect = (m) => { if (!m?.symbol) return; const price = Number(m?.price) > 0 ? Number(m.price) : (selected.price || 0); setSelected({ symbol: m.symbol, price }); setTf('4H'); setPage('live'); };
  const go = (id) => { setPage(id); setMenuOpen(false); window.scrollTo({ top: 0 }); };
  const activeCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => ['CONFIRMED', 'TESTING'].includes(String(r.systems?.[k]?.validatedStatus || r.systems?.[k]?.status || '').toUpperCase())).length, 0);
  const watchingCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => String(r.systems?.[k]?.validatedStatus || r.systems?.[k]?.status || '').toUpperCase() === 'WATCHING').length, 0);
  const confirmedCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => String(r.systems?.[k]?.validatedStatus || r.systems?.[k]?.status || '').toUpperCase() === 'CONFIRMED').length, 0);
  const wins = historyStats.wins ?? history.filter(t => t.result === 'WIN').length;
  const losses = historyStats.losses ?? history.filter(t => t.result === 'LOSS').length;
  const decidedTrades = wins + losses;
  const wrLabel = decidedTrades > 0 ? `${((wins / decidedTrades) * 100).toFixed(1)}% WR` : 'No live trades yet';
  const historyRRs = history.filter(t => typeof t.rr === 'number' && t.rr > 0).map(t => t.rr);
  const confirmedRRs = scannerRows.flatMap(r => ['engine', 'gemini'].map(k => r.systems?.[k]).filter(x => String(x?.validatedStatus || x?.status || '').toUpperCase() === 'CONFIRMED').map(x => Number(x.rr))).filter(v => Number.isFinite(v) && v > 0);
  const rrs = historyRRs.length ? historyRRs : confirmedRRs;
  const avgRR = rrs.length ? `${(rrs.reduce((a, b) => a + b, 0) / rrs.length).toFixed(2)}R` : '—';
  const avgRRSub = rrs.length ? (historyRRs.length ? 'Closed trades' : 'Confirmed signals') : 'No trades yet';
  const normalizeDir = (v) => { if (!v) return null; const s = String(v).toLowerCase(); if (['bullish', 'buy', 'long', 'uptrend', 'up'].includes(s)) return 'Bullish'; if (['bearish', 'sell', 'short', 'downtrend', 'down'].includes(s)) return 'Bearish'; return null; };
  const geminiDir = (r) => normalizeDir(r.bias || r.htfBias || r.geminiMTF?.['4H']?.direction || r.geminiMTF?.['1H']?.direction || r['4hBias'] || r.bias4h || r.trend || r.direction || r.structure);
  const bullCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => normalizeDir(r.systems?.[k]?.bias || r.systems?.[k]?.direction) === 'Bullish').length, 0);
  const bearCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => normalizeDir(r.systems?.[k]?.bias || r.systems?.[k]?.direction) === 'Bearish').length, 0);
  const sentiment = bullCount > bearCount ? 'Bullish' : bearCount > bullCount ? 'Bearish' : 'Neutral';
  const stats = [
    ['Markets', String(displayRows.length || 6), 'Monitored', 'scanner', TrendingUp],
    ['Active Setups', String(activeCount), activeCount ? 'Live now' : 'No setup', 'scanner', Activity],
    ['Confirmed', String(confirmedCount), 'Across both systems', 'signals', Zap],
    ['Win Rate', decidedTrades ? `${wins} / ${decidedTrades}` : '0 / 0', wrLabel, 'history', Check],
    ['Avg R:R', avgRR, avgRRSub, 'analytics', BarChart3],
    ['Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`, 'scanner', CircleDot],
  ];
  const filteredScanner = search ? displayRows.filter(r => r.symbol.includes(search.toUpperCase())) : displayRows;
  const topScanner = [...filteredScanner].sort((a, b) => Math.max(selectSystemScore(b, 'ENGINE') ?? 0, selectSystemScore(b, 'GEMINI') ?? 0) - Math.max(selectSystemScore(a, 'ENGINE') ?? 0, selectSystemScore(a, 'GEMINI') ?? 0)).slice(0, 3);
  const topSignal = signalsLive.find(s => isConfirmedStatus(s)) || signalsPrev[0] || null;

  const NavGroup = ({ title, items }) => (
    <div>
      <p className={`px-3 mb-2 ${eyebrowCls}`}>{title}</p>
      <nav className="space-y-1">{items.map(n => {
        const Icon = n.icon;
        const badge = n.id === 'signals' ? signalsLive.filter(s => isConfirmedStatus(s)).length : n.id === 'scanner' ? activeCount : n.id === 'attention' ? attentionCount : null;
        const active = page === n.id;
        return (
          <button key={n.id} onClick={() => go(n.id)} className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-full text-[13px] font-bold transition ${active ? 'bg-slate-950 shadow-[0_12px_28px_rgba(15,23,42,.25)]' : 'text-slate-500 hover:text-slate-950 hover:bg-slate-50'}`} style={active ? { color: '#ffffff' } : undefined}>
            <Icon size={17} />{n.label}
            {badge ? <span className={`ml-auto text-[11px] font-extrabold px-2 py-0.5 rounded-full ${active ? 'bg-white text-slate-950' : 'bg-slate-950'}`} style={!active ? { color: '#ffffff' } : undefined}>{badge}</span> : null}
          </button>
        );
      })}</nav>
    </div>
  );

  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <img src="/logo.svg" alt="SMC logo" className="w-11 h-11 rounded-2xl shadow-[0_12px_28px_rgba(15,23,42,.18)]" />
        <div className="flex-1 min-w-0"><p className="font-extrabold text-[17px] leading-none tracking-tight text-slate-950">SMC V7</p><p className="text-[11px] text-slate-400 mt-1.5 font-medium">Market Intelligence Terminal</p></div>
        <button onClick={() => setMenuOpen(false)} className="lg:hidden grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-slate-500"><X size={17} /></button>
      </div>
      <div className="mt-8 space-y-7 flex-1 overflow-y-auto pr-1"><NavGroup title="Trade Desk" items={NAV_TRADE} /><NavGroup title="Intelligence" items={NAV_INTELLIGENCE} /><NavGroup title="Portfolio & Review" items={NAV_MANAGE} /></div>
      <div className="space-y-3 border-t border-slate-100 pt-5 text-[12px]">
        <div className="flex justify-between items-center"><span className="text-slate-400 font-medium">API</span><span className="flex items-center gap-1.5 font-extrabold text-slate-950"><span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`} />{live ? 'Live' : 'Mock'}</span></div>
        <div className="flex justify-between gap-3"><span className="text-slate-400 font-medium">Gemini AI</span><span className="text-slate-950 font-bold text-right">Independent trader{isVision ? ' • Chart analysis' : ''}</span></div>
        <div className="flex justify-between gap-3"><span className="text-slate-400 font-medium">Decision</span><span className="text-slate-950 font-bold text-right truncate max-w-[120px]">{liveData?.source || '—'}</span></div>
        <div className="flex items-center gap-3 pt-2">
          <div className="grid h-10 w-10 place-items-center rounded-full bg-slate-950 text-[13px] font-extrabold" style={{ color: '#ffffff' }}>V</div>
          <div><p className="leading-none font-extrabold text-slate-950 text-[13px]">Victor Verde</p><p className="text-[11px] text-slate-400 mt-1">Analyst</p></div>
          <span className="ml-auto text-slate-300 text-[11px] font-bold">v1.0.0</span>
        </div>
      </div>
    </>
  );

  return (
    <div id="smc-terminal" className="min-h-screen bg-slate-50 text-slate-950 flex font-sans pb-20 lg:pb-0">
      <aside className="hidden lg:flex w-[272px] shrink-0 flex-col bg-white border-r border-slate-200/80 p-6 sticky top-0 h-screen">{sidebarContent}</aside>
      {menuOpen && (<><div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm z-40 lg:hidden" onClick={() => setMenuOpen(false)} /><aside className="fixed left-0 top-0 bottom-0 w-[288px] max-w-[85vw] bg-white z-50 p-6 flex flex-col lg:hidden shadow-2xl">{sidebarContent}</aside></>)}
      <div className="flex-1 min-w-0 overflow-x-clip">
        <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-xl border-b border-slate-200/80 px-3 sm:px-4 lg:px-7 py-3.5 flex items-center gap-2 sm:gap-3">
          <button onClick={() => setMenuOpen(true)} className="lg:hidden grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white border border-slate-200 text-slate-700"><Menu size={18} /></button>
          <div className="flex items-center gap-2.5 bg-white border border-slate-200 rounded-full px-4 py-2.5 flex-1 max-w-[440px] min-w-0 shadow-sm transition focus-within:border-slate-950 focus-within:ring-4 focus-within:ring-slate-950/5">
            <Search size={16} className="text-slate-400 shrink-0" />
            <input value={search} onChange={e => { setSearch(e.target.value); if (e.target.value && page !== 'scanner') setPage('scanner'); }} placeholder="Search markets..." className="bg-transparent outline-none text-[13px] font-medium w-full placeholder:text-slate-400 text-slate-950" style={{ background: 'transparent', color: '#020617' }} />
          </div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3.5 py-2 bg-slate-950 rounded-full font-extrabold whitespace-nowrap shadow-[0_10px_24px_rgba(15,23,42,.2)]" style={{ color: '#ffffff' }}>{session.label}</span>
            <span className="flex items-center gap-2 px-3.5 py-2 rounded-full border border-slate-200 bg-white font-bold whitespace-nowrap text-slate-700"><span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />{live ? 'Live • OANDA + Binance' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto shrink-0"><AlertBell symbol={selected.symbol} scannerRows={scannerRows} liveData={liveData} onOpenSignal={(a) => { setSelected({ symbol: a.symbol, price: a.entry || a.price || selected.price }); setOpenSignal(null); setPage('live'); window.scrollTo({ top: 0 }); }} /></div>
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-950 text-[13px] font-extrabold" style={{ color: '#ffffff' }}>V</div>
        </header>

        <main className={`smc-workspace page-${page} p-3 sm:p-4 lg:p-7 pb-24 lg:pb-7 max-w-[1600px] mx-auto space-y-6 min-w-0`}>
          {page === 'overview' && (
            <div className="overview-redesign space-y-6">
              <section className="overview-hero">
                <div className="overview-hero-copy">
                  <div className="overview-eyebrow"><span className="overview-live-dot" /> MARKET INTELLIGENCE / COMMAND</div>
                  <h1>{greetingFor(now)}, Victor<span>.</span></h1>
                  <p>Your trading desk at a glance. Independent Engine and Gemini analysis, live market opportunities, and execution readiness.</p>
                  <div className="overview-hero-actions"><button onClick={() => go('scanner')}>Explore opportunities <ArrowUpRight size={16} /></button><button className="overview-secondary" onClick={() => go('attention')}>Economic calendar <CalendarDays size={16} /></button></div>
                </div>
                <div className="overview-hero-side"><div className="overview-session-label">CURRENT SESSION</div><div className="overview-session-value">{session.label}</div><div className="overview-feed-state"><span className={live ? 'is-live' : ''} />{live ? 'Live market feed' : 'Feed in fallback mode'}</div><div className="overview-hero-time">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} <small>LOCAL</small></div></div>
              </section>
              <section className="overview-metrics" aria-label="Trading overview metrics">
                {stats.map(([l, v, sub, target, Icon], index) => (
                  <button key={l} onClick={() => go(target)} className={`overview-metric metric-${index}`}>
                    <div className="overview-metric-top"><span>{l}</span><Icon size={17} /></div>
                    <strong><RollingValue value={v} /></strong><small>{sub}</small><span className="overview-metric-arrow"><ArrowUpRight size={15} /></span>
                  </button>
                ))}
              </section>
              <div className="overview-section-heading"><div><span>LIVE INTELLIGENCE</span><h2>What needs your attention</h2></div><Badge tone={live ? 'green' : 'amber'}>{live ? 'LIVE FEED' : 'FALLBACK FEED'}</Badge></div>
              <div className="overview-focus-grid">
                <section className="overview-focus-card overview-signal-focus">
                  <div className="overview-card-heading"><div><span className="overview-card-index">01 / SIGNAL DESK</span><h3>Leading setup</h3></div><button onClick={() => go('signals')}>View all <ArrowUpRight size={14} /></button></div>
                  {topSignal ? <div className="mt-5"><SignalCard s={topSignal} onOpen={setOpenSignal} /></div> : <div className="overview-empty"><div className="overview-empty-mark"><Zap size={22} /></div><h4>No confirmed setup yet</h4><p>The Engine and Gemini are still evaluating market conditions. New setups will appear here when confirmed.</p><button onClick={() => go('signals')}>Open signal desk</button></div>}
                </section>
                <section className="overview-focus-card overview-scanner-focus">
                  <div className="overview-card-heading"><div><span className="overview-card-index">02 / MARKET RADAR</span><h3>Top opportunities</h3></div><button onClick={() => go('scanner')}>Full scanner <ArrowUpRight size={14} /></button></div>
                  <div className="overview-radar-list">{topScanner.map((r, i) => (
                    <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className="overview-radar-row"><span className="overview-radar-rank">0{i + 1}</span><span className="overview-radar-symbol">{r.symbol}<small>{fmt(r.symbol, r.price ?? r.currentPrice)}</small></span><span className="overview-radar-systems"><Badge tone={r.systems?.engine?.status === 'CONFIRMED' ? 'green' : 'violet'}>ENG {r.systems?.engine?.validatedStatus || r.systems?.engine?.status || 'WAIT'}</Badge><Badge tone={r.systems?.gemini?.status === 'CONFIRMED' ? 'green' : 'gold'}>GEM {r.systems?.gemini?.validatedStatus || r.systems?.gemini?.status || 'WAIT'}</Badge></span><strong>{[selectSystemScore(r, 'ENGINE'), selectSystemScore(r, 'GEMINI')].filter(v => v !== null).length ? Math.max(...[selectSystemScore(r, 'ENGINE'), selectSystemScore(r, 'GEMINI')].filter(v => v !== null)) : '—'}<small>/20</small></strong><ChevronRight size={16} /></button>
                  ))}{!topScanner.length && <div className="overview-empty compact"><p>Market radar is waiting for scanner data.</p></div>}</div>
                  <button onClick={() => handleSelect(selected)} className="overview-workbench-cta">Open workbench · {selected.symbol}<ArrowUpRight size={16} /></button>
                </section>
              </div>
              <section className="overview-markets-card"><div className="overview-card-heading"><div><span className="overview-card-index">03 / WATCHLIST</span><h3>Your tracked markets</h3></div><span className="overview-market-count">{displayRows.length} INSTRUMENTS</span></div><div className="overview-market-grid">{displayRows.map(r => <button key={r.symbol} onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })} className={selected.symbol === r.symbol ? 'selected' : ''}><span>{r.symbol}</span><strong>{fmt(r.symbol, r.price ?? r.currentPrice)}</strong><small>{selected.symbol === r.symbol ? 'CURRENTLY OPEN' : 'OPEN MARKET'}</small></button>)}</div>{!scannerRows.length && <p className="overview-feed-note">Scanner data is unavailable. Watchlist instruments remain selectable while the feed reconnects.</p>}</section>
            </div>
          )}

          {page === 'news' && <WorkspacePage page="news"><NewsPage /></WorkspacePage>}
          {page === 'attention' && <WorkspacePage page="attention"><AttentionPage /></WorkspacePage>}
          {page === 'scanner' && <WorkspacePage page="scanner"><Scanner onSelect={handleSelect} selected={selected} /></WorkspacePage>}

          {page === 'live' && (
            <WorkspacePage page="live">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><p className={eyebrowCls}>Market workbench</p><h1 className="mt-2 font-extrabold text-[28px] leading-none tracking-tight text-slate-950">Live Analysis — {selected.symbol}</h1><p className="font-mono text-[13px] text-slate-500 mt-2 tabular-nums">{fmt(selected.symbol, selected.price)}</p></div>
              </div>
              <div className="grid grid-cols-1 gap-4">
                <div className="min-w-0">
                  {!liveData && loading ? <div className={`${panelCls} h-[360px] sm:h-[460px] flex items-center justify-center text-slate-500 text-[13px] px-4 text-center`}>Loading live candles from {selected.symbol}...</div> : <ChartPanel symbol={selected.symbol} tf={tf} onTfChange={setTf} analysis={liveData} enabledSymbols={enabledSymbols} onSymbolChange={(symbol) => { const row = displayRows.find(r => r.symbol === symbol); handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 }); }} />}
                  {liveData?.reactionZones?.length > 0 && (
                    <details className={`${panelCls} p-6 mt-4 group`} open>
                      <summary className="flex justify-between items-center cursor-pointer list-none"><span className="font-extrabold text-[16px] tracking-tight text-slate-950">Reaction Zones — Live</span>{liveData?.alertType && liveData.alertType !== 'NO ALERT' && <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : 'amber'}>{liveData.alertType}</Badge>}</summary>
                      {liveData?.alertReason && <p className="text-[12px] text-slate-500 mt-2 leading-relaxed">{liveData.alertReason}</p>}
                      <p className="text-[11px] text-slate-400 mt-2">Zone location is not a trade signal. Wait for directional price-action confirmation and a valid risk/reward setup.</p>
                      <div className="mt-4 space-y-2">{liveData.reactionZones.map(z => (
                        <div key={z.id} className={`flex justify-between gap-3 border rounded-2xl p-4 text-[12px] ${liveData.activeZone?.id === z.id ? 'border-slate-950 bg-slate-50' : 'border-slate-100 bg-white'}`}>
                          <div className="min-w-0"><p className="font-extrabold text-slate-950 truncate">{z.name} <span className="text-slate-400 font-medium">• {z.timeframe}</span></p><p className="text-slate-500 mt-0.5 truncate">{z.whyItMatters}</p><p className="text-[11px] text-slate-400 mt-0.5">Touches: {z.touches ?? 0} • {z.freshness || 'Freshness unknown'} • Edge distance: {fmt(selected.symbol, z.distanceToPrice)}{z.distanceATR != null ? ` (${z.distanceATR} ATR)` : ''}</p></div>
                          <div className="text-right shrink-0"><Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge><p className="font-mono tabular-nums mt-2 font-bold text-slate-950">{fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}</p><p className="text-[11px] text-slate-400">{z.quality || (z.qualityScore != null ? `Zone quality ${z.qualityScore}/12` : 'Quality not scored')} • Mid {fmt(selected.symbol, z.midpoint)}</p></div>
                        </div>
                      ))}</div>
                    </details>
                  )}
                </div>
                <div className="space-y-4">
                  <div className={`${panelCls} p-6`}><h3 className="font-extrabold text-[16px] tracking-tight text-slate-950">Multi-Timeframe {isGeminiMTF && <span className="text-[11px] text-slate-400 font-extrabold">• Gemini Vision</span>}</h3>
                    <div className="mt-5 space-y-3">{mtfData ? Object.entries(mtfData).map(([tfName, r]) => (
                      <div key={tfName} className="border border-slate-100 rounded-2xl p-4 bg-slate-50/60"><div className="flex justify-between items-center"><span className="font-extrabold text-[13px] text-slate-950">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-slate-500 mt-2">{r.trend || '—'} • {r.structure || '—'}</p>{r.note ? <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{r.note}</p> : <p className="text-[11px] text-slate-400 mt-1 tabular-nums">{isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}</p>}</div>
                    )) : <p className="text-[12px] text-slate-500 mt-3">Gemini is reading the chart...</p>}</div>
                  </div>
                  <div className={`${panelCls} p-6`}><h3 className="font-extrabold text-[16px] tracking-tight text-slate-950">Support / Resistance — Independent Systems</h3>
                    {isLegit && liveData?.htfSRBlocked && <div className="mt-4 p-4 bg-rose-50 border border-rose-200 rounded-2xl text-[12px] text-rose-700 font-semibold">⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}</div>}
                    {isLegit && liveData?.srConfluence?.atSR && <div className="mt-4 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-[12px] text-emerald-800 font-semibold">★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})</div>}
                    <div className="mt-5 grid grid-cols-1 xl:grid-cols-2 gap-3">
                      <section className="rounded-[20px] border border-slate-200 bg-white p-4"><div className="flex items-center justify-between mb-2"><h4 className="text-[12px] font-extrabold text-slate-950">SMC Engine S/R</h4><span className="text-[9px] font-extrabold tracking-[.14em] text-slate-400">ENGINE-CALCULATED</span></div>
                        {uniqueEngineSR.length ? uniqueEngineSR.map((z, i) => <div key={`e-${z.tf || 'sr'}-${z.type}-${z.price}-${i}`} className="flex justify-between gap-2 py-2 border-t border-slate-100 text-[12px]"><span className={z.type === 'RESISTANCE' ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold'}>{z.tf || '1H'} {z.type || 'LEVEL'} <span className="text-slate-400 font-normal">{z.status || 'ACTIVE'}</span></span><span className="font-mono tabular-nums text-slate-600 text-right">{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || '—'}</span></div>) : <p className="text-[11px] text-slate-500">No Engine S/R levels returned for this symbol/timeframe.</p>}
                      </section>
                      <section className="rounded-[20px] border border-slate-950 bg-slate-950 p-4" style={{ color: '#ffffff' }}><div className="flex items-center justify-between mb-2"><h4 className="text-[12px] font-extrabold" style={{ color: '#ffffff' }}>Gemini S/R</h4><span className="text-[9px] font-extrabold tracking-[.14em]" style={{ color: 'rgba(255,255,255,.5)' }}>GEMINI-IDENTIFIED</span></div>
                        {isGeminiSR ? srData.map((z, i) => <div key={`g-${i}`} className="flex justify-between gap-2 py-2 border-t border-white/10 text-[12px]"><span className="font-semibold" style={{ color: z.type === 'RESISTANCE' ? '#fda4af' : '#6ee7b7' }}>{z.tf || ''} {z.type}</span><span className="font-mono tabular-nums text-right" style={{ color: 'rgba(255,255,255,.75)' }}>{fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || '—'}</span></div>) : <p className="text-[11px]" style={{ color: 'rgba(255,255,255,.65)' }}>Gemini S/R is unavailable for this analysis.</p>}
                      </section>
                    </div>
                  </div>
                </div>
              </div>
              <div className="grid lg:grid-cols-[1fr_380px] gap-4">
                <div className="space-y-3 min-w-0">
                  <RecentTestingSetups />
                  {liveData && <QualityScore result={liveData} symbol={selected.symbol} />}
                  {showTesting && (<div className="bg-amber-50 border border-amber-200 rounded-[20px] p-4 text-[12px] text-amber-900 font-medium">Gemini's independent result: {liveData.status}. The SMC engine is evaluated separately in the comparison panels below.</div>)}
                </div>
                <div className={`${panelCls} p-6 h-fit`}><h3 className="font-extrabold text-[16px] tracking-tight text-slate-950">Gemini's Independent SMC Breakdown — {selected.symbol}</h3>
                  {isGeminiSMC ? smcData.map(group => (
                    <div key={group.title} className="mt-6"><p className={eyebrowCls}>{group.title}</p><div className="mt-3 space-y-2">{(group.items || []).map(i => <div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-emerald-600" /> : <X size={14} className="text-slate-300" />}<span className={i.ok ? 'text-slate-700 font-medium' : 'text-slate-400'}>{i.label}</span></div>)}</div></div>
                  )) : <p className="text-[12px] text-slate-500 mt-3">Gemini has not returned its independent SMC breakdown yet.</p>}
                  <div className="mt-6 flex gap-2.5 rounded-2xl bg-slate-950 p-4 text-[11px] leading-relaxed" style={{ color: 'rgba(255,255,255,.72)' }}><AlertTriangle size={14} className="shrink-0 mt-0.5" style={{ color: '#ffffff' }} /><span style={{ color: 'rgba(255,255,255,.72)' }}>The SMC Engine and Gemini are separate traders. Neither receives the other's proposed direction or trade levels.</span></div>
                </div>
              </div>
              <details className={`${panelCls} p-6`}><summary className="cursor-pointer font-extrabold text-[16px] tracking-tight text-slate-950 list-none flex justify-between">Independent Systems — SMC Engine vs Gemini <span className="text-[12px] font-medium text-slate-400">Tap to expand ↓</span></summary><div className="mt-5"><QualityScoreList items={displayRows} selected={selected.symbol} onSelect={(symbol) => { const row = displayRows.find(r => r.symbol === symbol); handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 }); }} /></div></details>
            </WorkspacePage>
          )}

          {page === 'signals' && (
            <WorkspacePage page="signals">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><p className={eyebrowCls}>Signal desk</p><h1 className="mt-2 font-extrabold text-[28px] leading-none tracking-tight text-slate-950">Independent System Signals</h1></div><p className="text-[12px] text-slate-500">SMC Engine and Gemini publish separate signals and outcomes.</p></div>
              <div className="flex gap-2 flex-wrap">{[{ key: 'LIVE', label: `Live • ${signalsLive.length}` }, { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` }, { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` }].map(t => <button key={t.key} onClick={() => setSignalsTab(t.key)} className={`px-4 py-2.5 text-[12px] font-extrabold rounded-full border whitespace-nowrap transition ${signalsTab === t.key ? 'bg-slate-950 border-slate-950 shadow-[0_12px_28px_rgba(15,23,42,.25)]' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-950'}`} style={signalsTab === t.key ? { color: '#ffffff' } : undefined}>{t.label}</button>)}</div>
              <p className="text-[11px] text-slate-400">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'TP1_HIT only — TP1 closed, tracking TP2.' : signalsTab === 'LIVE' ? 'Live CONFIRMED and TESTING results from either independent system. WATCHING items are counter-trend ideas, not trades.' : 'SL hit / TP2 hit / Expired. History only.'}</p>
              {liveData?.sideSummary && (
                <div className={`${panelCls} p-6 mb-4 space-y-4`}>
                  <p className={eyebrowCls}>Side coverage{liveData.sideSummary.htfDirection ? ` · 4H ${liveData.sideSummary.htfDirection}` : ''}</p>
                  {[['With 4H trend', liveData.sideSummary.withTrend, 'with-trend'], ['Counter-trend (approved only)', liveData.sideSummary.counterTrend, 'counter-trend']].map(([label, c, kind]) => (
                    <div key={label} className="text-[12.5px] leading-relaxed">
                      <p className="font-extrabold text-slate-950">{label}</p>
                      {c ? (<><p className="text-slate-600">{c.side} · {c.state} · {c.score20 ?? 0}/20{c.calculatedRR != null ? ` · RR ${c.calculatedRR}` : ''}</p>{c.missingConditions?.length > 0 && <p className="text-slate-500">Missing: {c.missingConditions[0]}</p>}</>) : (<p className="text-slate-500">No defensible {kind} setup found.</p>)}
                    </div>
                  ))}
                </div>
              )}
              {!signals.length ? (
                <div className={`${panelCls} p-8 text-center`}>
                  <p className="font-extrabold text-[18px] tracking-tight text-slate-950">{signalsTab === 'PREVIOUSLY_CONFIRMED' ? 'No TP1_HIT yet.' : signalsTab === 'LIVE' ? 'No Live setups right now.' : 'No Previously Invalidated yet.'}</p>
                  <p className="text-[12px] text-slate-500 mt-2 leading-relaxed">{liveData?.reason || 'Both systems scan the same raw market candles independently. One system does not approve the other.'}</p>
                  {liveData?.reasoningFor && <p className="text-[12px] mt-2 leading-relaxed text-emerald-700 font-medium">{liveData.reasoningFor}</p>}
                  {liveData?.reasoningAgainst && <p className="text-[12px] mt-1 leading-relaxed text-rose-700/80">Against: {liveData.reasoningAgainst}</p>}
                  {liveData?.missingConditions?.length > 0 && (
                    <div className="max-w-[560px] mx-auto text-left mt-5">
                      <p className={`${eyebrowCls} text-center`}>Missing for Confirmed</p>
                      <ul className="mt-3 space-y-1.5 text-[12.5px] leading-relaxed text-slate-600">{liveData.missingConditions.map((m, i) => <li key={i} className="flex gap-2"><span className="text-slate-300">•</span><span>{m}</span></li>)}</ul>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 mt-5 tabular-nums">Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}</p>
                </div>
              ) : signalsTab === 'LIVE' ? (
                <div className="space-y-3">{signals.map(s => {
                  const st = String(s.validatedStatus || s.status || '').toUpperCase();
                  const isTest = st === 'TESTING';
                  if (isTest) return (
                    <div key={`${s.symbol}-${s.entry}-${st}`} className={`${panelCls} p-6`}>
                      <div className="flex flex-wrap gap-2 items-center"><span className="font-extrabold text-slate-950">{s.symbol}</span>{st === 'WATCHING' ? <Badge tone="gray">WATCHING — not a trade</Badge> : <Badge tone="amber">TESTING — idea only</Badge>}<Badge tone="gray">{scoreLabel(s)}</Badge></div>
                      <p className="text-[13px] text-slate-500 mt-3 leading-relaxed">{s.aiExplanation || s.explanation || 'Watching its own validation conditions.'}</p>
                      <button onClick={() => handleSelect({ symbol: s.symbol, price: s.price ?? s.currentPrice })} className="mt-4 text-[12px] font-extrabold text-slate-950 underline underline-offset-4">Open in Live Analysis →</button>
                    </div>
                  );
                  return <SignalCard key={`${s.symbol}-${s.entry}-${st}`} s={s} onOpen={setOpenSignal} />;
                })}</div>
              ) : <div className="space-y-3">{signals.map(s => <SignalCard key={`${s.symbol}-${s.entry}-${s.isPending ? 'pending' : s.validatedStatus || s.status}`} s={s} onOpen={setOpenSignal} />)}</div>}
            </WorkspacePage>
          )}

          {page === 'tracker' && <WorkspacePage page="tracker"><TradeTracker /></WorkspacePage>}
          {page === 'history' && <WorkspacePage page="history"><HistoryPage /></WorkspacePage>}
          {page === 'weekly' && <WorkspacePage page="weekly"><WeeklyPerformancePage /></WorkspacePage>}
          {page === 'settings' && <WorkspacePage page="settings"><SettingsPage /></WorkspacePage>}
          {page === 'analytics' && <WorkspacePage page="analytics"><Analytics /></WorkspacePage>}
          {page === 'dual-lab' && <WorkspacePage page="dual-lab"><DualSystemDashboard /></WorkspacePage>}
          {page === 'backtest' && <WorkspacePage page="backtest"><BacktestPage /></WorkspacePage>}
          {page === 'optimization' && <WorkspacePage page="optimization"><OptimizationPage /></WorkspacePage>}
          <p className="text-center text-[11px] font-medium text-slate-400 pb-4">SMC V7 • Independent Engine + Gemini • Paper-analysis mode</p>
        </main>
      </div>

      <nav className="fixed bottom-3 left-3 right-3 z-40 lg:hidden bg-slate-950 px-2 py-2 rounded-full flex justify-around shadow-[0_20px_50px_rgba(15,23,42,.35)]" style={{ color: '#ffffff' }}>
        {NAV_TRADE.slice(0, 4).map(n => { const Icon = n.icon; const active = page === n.id; return <button key={n.id} onClick={() => go(n.id)} className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-full text-[9px] font-extrabold transition ${active ? 'bg-white text-slate-950' : ''}`} style={!active ? { color: 'rgba(255,255,255,.55)' } : undefined}><Icon size={17} />{n.label.split(' ')[0]}</button>; })}
        <button onClick={() => go('attention')} className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-full text-[9px] font-extrabold ${page === 'attention' ? 'bg-white text-slate-950' : ''}`} style={page !== 'attention' ? { color: 'rgba(255,255,255,.55)' } : undefined}><span className="relative"><CalendarDays size={17} />{attentionCount > 0 && <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-[9px] font-extrabold flex items-center justify-center" style={{ color: '#ffffff' }}>{attentionCount}</span>}</span>AC</button>
        <button onClick={() => go('history')} className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-full text-[9px] font-extrabold ${page === 'history' ? 'bg-white text-slate-950' : ''}`} style={page !== 'history' ? { color: 'rgba(255,255,255,.55)' } : undefined}><History size={17} />Journal</button>
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-full text-[9px] font-extrabold" style={{ color: 'rgba(255,255,255,.55)' }}><Menu size={17} />More</button>
      </nav>

      {openSignal && (
        <>
          <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm z-50" onClick={() => setOpenSignal(null)} />
          <div className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-white z-50 rounded-[28px] flex flex-col overflow-hidden shadow-2xl">
            <div className="h-1 bg-slate-950" />
            <div className="flex justify-between items-center p-5 border-b border-slate-100"><div className="flex items-center gap-2 flex-wrap"><span className="font-extrabold text-[18px] tracking-tight text-slate-950">{openSignal.symbol}</span><Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : signalSide(openSignal) === 'SHORT' ? 'red' : 'gray'}>{signalSide(openSignal) === 'LONG' ? 'LONG' : signalSide(openSignal) === 'SHORT' ? 'SHORT' : '—'}</Badge><Badge tone={isPendingStatus(openSignal) ? 'amber' : 'green'}>{isPendingStatus(openSignal) ? `⏳ ${String(openSignal.validatedStatus || openSignal.status).replace('PENDING_', 'PENDING ')}` : (openSignal.validatedStatus || openSignal.status)}</Badge></div><button onClick={() => setOpenSignal(null)} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-slate-500"><X size={17} /></button></div>
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 break-words">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">{[['Entry', fmt(openSignal.symbol, openSignal.entry)], ['SL', fmt(openSignal.symbol, openSignal.sl)], ['TP1 / TP2', `${fmt(openSignal.symbol, openSignal.tp1)} / ${fmt(openSignal.symbol, openSignal.tp2)}`], ['R:R • Score • Chance', `${openSignal.rr}R • ${scoreLabel(openSignal)} • ${probLabel(openSignal)}`]].map(([l, v]) => <div key={l} className="rounded-2xl border border-slate-100 bg-slate-50/70 px-3.5 py-3"><p className="text-slate-400 text-[9px] uppercase tracking-[.14em] font-extrabold">{l}</p><p className="font-mono font-extrabold tabular-nums text-slate-950 mt-1.5">{v}</p></div>)}</div>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-slate-600">{openSignal.aiExplanation || openSignal.explanation}</p>
              {openSignal.reasoningFor && <p className="text-[12px] text-emerald-700"><b>For:</b> <span className="text-slate-600">{openSignal.reasoningFor}</span></p>}
              {openSignal.reasoningAgainst && <p className="text-[12px] text-rose-700"><b>Against:</b> <span className="text-slate-600">{openSignal.reasoningAgainst}</span></p>}
              {openSignal.invalidation && <p className="text-[12px] text-slate-500"><b>Invalidation:</b> {openSignal.invalidation}</p>}
              {openSignal.finalDecision && <p className="text-[12px] font-extrabold text-slate-950">Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}</p>}
              {openSignal.activeZone && <p className="text-[12px] text-slate-500"><b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}</p>}
              <p className="text-[11px] text-slate-400">Analysis only, not a recommendation.</p>
              <button onClick={() => { setSelected({ symbol: openSignal.symbol, price: openSignal.entry }); setOpenSignal(null); setPage('live'); }} className="w-full py-3.5 rounded-full bg-slate-950 text-[12.5px] font-extrabold shadow-[0_16px_36px_rgba(15,23,42,.25)] transition hover:bg-slate-800" style={{ color: '#ffffff' }}>Open in Live Analysis →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
