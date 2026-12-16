import { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getDailyThemeId, THEME_KEY } from './lib/dailyTheme';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle, Menu, ChevronRight, ArrowUpRight, TrendingUp, Activity, FlaskConical, GitCompare, CalendarDays, MessageSquare, ShieldCheck, Layers } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore, { QualityScoreList } from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import TradeTracker from './pages/TradeTracker';
import DualSystemDashboard from './pages/DualSystemDashboard';
import BacktestPage from './pages/BacktestPage';
import NewsPage from './pages/NewsPage';
import AIChatPage from './pages/AIChatPage';
import { useLiveAnalysis } from './hooks/useLiveAnalysis';
import { API_URL, fetchScanner, fetchHistory, connectLivePrices } from './lib/api';

const NAV_TRADE = [
  { id: 'overview', label: 'Command Center', icon: LayoutDashboard },
  { id: 'scanner', label: 'Opportunity Scanner', icon: ScanSearch },
  { id: 'live', label: 'Market Workbench', icon: CandlestickChart },
  { id: 'signals', label: 'Signal Desk', icon: Zap },
];
const NAV_INTELLIGENCE = [
  { id: 'dual-lab', label: 'Engine vs Gemini', icon: GitCompare },
  { id: 'news', label: 'Macro & News', icon: CalendarDays },
  { id: 'ai-chat', label: 'AI Analysis Chat', icon: MessageSquare },
  { id: 'backtest', label: 'Strategy Replay', icon: FlaskConical },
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

function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price)) || Number(price) === 0) return '—';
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

function scoreLabel(d) {
  if (isPendingStatus(d)) return '—';
  if (d?.geminiScore20 != null) return `${d.geminiScore20}/20`;
  if (d?.score20 != null) return `${d.score20}/20`;
  if (d?.score?.total != null) return `${d.score.total}/20`;
  return '—';
}

function isPendingStatus(v) {
  return String(v?.validatedStatus || v?.status || v || '').toUpperCase().startsWith('PENDING_');
}

function isConfirmedStatus(v) {
  return String(v?.validatedStatus || v?.status || '').toUpperCase() === 'CONFIRMED';
}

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

function LiveClock({ lockdown }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const session = getSession(now);
  const newsPrelock = (lockdown.news?.upcomingEvents || [])
    .filter(event => Number(event.ts) > now.getTime())
    .sort((a, b) => a.ts - b.ts)[0] || null;

  const dailyPrelockSeconds = lockdown.prelock && lockdown.daily?.lockAt
    ? Math.max(0, Math.floor((new Date(lockdown.daily.lockAt).getTime() - now.getTime()) / 1000))
    : null;
  const dailyPrelockCountdown = dailyPrelockSeconds == null
    ? null
    : `${String(Math.floor(dailyPrelockSeconds / 60)).padStart(2, '0')}:${String(dailyPrelockSeconds % 60).padStart(2, '0')}`;

  const newsPrelockSeconds = newsPrelock
    ? Math.max(0, Math.floor((Number(newsPrelock.ts) - now.getTime()) / 1000))
    : null;
  const newsPrelockCountdown = newsPrelockSeconds == null
    ? null
    : `${String(Math.floor(newsPrelockSeconds / 60)).padStart(2, '0')}:${String(newsPrelockSeconds % 60).padStart(2, '0')}`;

  const lockdownCountdown = (() => {
    if (!lockdown.locked) return null;
    const target = lockdown.news?.unlockAt ? new Date(lockdown.news.unlockAt) : null;
    if (!target || Number.isNaN(target.getTime())) return 'Until the lock clears';
    const seconds = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
    const hh = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  })();

  return { now, session, newsPrelock, dailyPrelockCountdown, newsPrelockCountdown, lockdownCountdown };
}

function SignalCard({ s, onOpen }) {
  const side = signalSide(s);
  const isLong = side === 'LONG';
  const isShort = side === 'SHORT';
  const st = String(s.validatedStatus || s.status || '').toUpperCase();
  const isPending = isPendingStatus(s) || !!s.isPending;
  if (!isConfirmedStatus(s) && !isPending) return null;

  return (
    <button
      onClick={() => onOpen(s)}
      className={`w-full text-left bg-white border rounded-[14px] p-5 hover:border-[#C9A227]/60 hover:shadow-[0_10px_30px_rgba(201,162,39,0.12)] transition cursor-pointer group ${
        isPending ? 'border-amber-300 border-l-4 border-l-amber-400' : 'border-[#EDE6D6]'
      }`}
    >
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[16px] font-bold tracking-tight text-[#1A1815]">{s.symbol}</span>
          <Badge tone={isLong ? 'green' : isShort ? 'red' : 'gray'}>{isLong ? '▲ LONG' : isShort ? '▼ SHORT' : '—'}</Badge>
          <Badge tone={s.signalOrigin === 'ENGINE' ? 'violet' : 'gold'}>{s.signalOrigin === 'ENGINE' ? 'SMC ENGINE' : 'GEMINI'}</Badge>
          <Badge tone={isPending ? 'amber' : st === 'CONFIRMED' ? 'green' : 'gray'}>
            {isPending ? `⏳ ${st.replace('PENDING_', 'PENDING ')}` : (s.validatedStatus || s.status)}
          </Badge>
          {s.srConfluence?.atSR && <Badge tone="gold">★ SR Confluence</Badge>}
          {s.confluence?.classification && <Badge tone={s.confluence.classification === 'HIGH CONFLUENCE' ? 'green' : s.confluence.classification.includes('CONFLICT') || s.confluence.classification.includes('DIVERGENCE') ? 'red' : 'sky'}>{s.confluence.classification}</Badge>}
        </div>
        <span className="flex items-center gap-1 text-[11px] text-zinc-400 font-semibold group-hover:text-[#1A1815] transition">
          Inspect <ChevronRight size={13} className="group-hover:translate-x-0.5 transition" />
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
        {[
          ['Entry', fmt(s.symbol, s.entry)],
          ['Stop Loss', fmt(s.symbol, s.sl)],
          ['TP1 / TP2', `${fmt(s.symbol, s.tp1)} / ${fmt(s.symbol, s.tp2)}`],
          ['R:R • Score', `${s.rr ?? '—'}R • ${scoreLabel(s)}`],
        ].map(([l, v]) => (
          <div key={l} className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-lg px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold">{l}</p>
            <p className="font-mono font-bold text-[13px] text-[#1A1815] mt-1 tabular">{v}</p>
          </div>
        ))}
      </div>
      <p className="text-[13px] text-zinc-600 mt-3.5 leading-relaxed line-clamp-2">
        {s.aiExplanation || s.explanation || s.reason || 'Awaiting detailed commentary.'}
      </p>
    </button>
  );
}


function FrameworkSection({ title, children }) {
  return (
    <section className="rounded-xl border border-[#EDE6D6] bg-white p-3.5">
      <h4 className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-zinc-400 mb-2">{title}</h4>
      <div className="text-[12.5px] leading-relaxed text-zinc-700">{children || 'Not provided by this analysis.'}</div>
    </section>
  );
}

function AnalystFramework({ report, origin }) {
  if (!report) return (
    <div className="rounded-xl border border-dashed border-[#EDE6D6] bg-[#FBF9F6] p-4">
      <p className="text-[12px] font-bold text-zinc-600">{origin} analytical report unavailable</p>
      <p className="text-[11px] text-zinc-400 mt-1">The scanner response did not include a structured 12-section report for this analyst.</p>
    </div>
  );
  const zones = Array.isArray(report.keyZones) ? report.keyZones : [];
  const confirmed = report.confirmation?.confirmed || [];
  const missing = report.confirmation?.missing || [];
  const scoreBreakdown = report.score?.breakdown || {};
  const breakdownEntries = Array.isArray(scoreBreakdown)
    ? scoreBreakdown.map((v, i) => [v.label || v.category || `Factor ${i + 1}`, v.score ?? v.points ?? v.value ?? '—'])
    : Object.entries(scoreBreakdown);
  const zoneText = zones.length ? zones.map((z, i) => `${z.type || 'Zone'}: ${z.low ?? '—'}–${z.high ?? '—'}${z.timeframe ? ` (${z.timeframe})` : ''}${z.status ? ` • ${z.status}` : ''}`).join('\n') : 'No key zones supplied.';
  const tp3 = report.tp3 == null ? '—' : report.tp3;
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg bg-[#FBF9F6] border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase tracking-wider text-zinc-400 font-bold">Bias</p><p className="font-bold text-[12px] mt-1">{report.marketBias || 'NEUTRAL'}</p></div>
        <div className="rounded-lg bg-[#FBF9F6] border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase tracking-wider text-zinc-400 font-bold">Score</p><p className="font-bold text-[12px] mt-1">{report.score?.total ?? '—'}/{report.score?.max ?? 20}</p></div>
        <div className="rounded-lg bg-[#FBF9F6] border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase tracking-wider text-zinc-400 font-bold">Classification</p><p className="font-bold text-[12px] mt-1">{report.classification || 'NOT READY'}</p></div>
        <div className="rounded-lg bg-[#FBF9F6] border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase tracking-wider text-zinc-400 font-bold">Decision</p><p className="font-bold text-[12px] mt-1">{report.decision || 'WAIT'}</p></div>
      </div>
      <FrameworkSection title="1. Market Bias">{report.marketBias || 'NEUTRAL'}</FrameworkSection>
      <FrameworkSection title="2. Key Zones"><pre className="whitespace-pre-wrap font-sans">{zoneText}</pre></FrameworkSection>
      <FrameworkSection title="3. Setup">{report.setup}</FrameworkSection>
      <FrameworkSection title="4. Confirmation">
        <div><b className="text-emerald-700">Confirmed:</b> {confirmed.length ? confirmed.join(' • ') : 'No confirmed evidence listed.'}</div>
        <div className="mt-1"><b className="text-amber-700">Missing / required:</b> {missing.length ? missing.join(' • ') : 'No missing conditions reported.'}</div>
      </FrameworkSection>
      <FrameworkSection title={`5. Score (${report.score?.max ?? 20}-point scale)`}>
        <div className="font-bold mb-1">{report.score?.total ?? '—'} / {report.score?.max ?? 20}</div>
        {breakdownEntries.length ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">{breakdownEntries.map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-[#F3EEE2] py-1"><span>{String(k).replaceAll('_',' ')}</span><b>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</b></div>)}</div> : 'No score breakdown supplied.'}
      </FrameworkSection>
      <FrameworkSection title="6. Classification">{report.classification || 'NOT READY'}</FrameworkSection>
      <FrameworkSection title="7. Decision">{report.decision || 'WAIT'}</FrameworkSection>
      <FrameworkSection title="8–10. Entry, Stop Loss & Targets">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[['Entry', report.entry], ['Stop Loss', report.sl], ['TP1', report.tp1], ['TP2', report.tp2], ['TP3', tp3]].map(([k,v]) => <div key={k} className="bg-[#FBF9F6] rounded-lg p-2"><p className="text-[9px] text-zinc-400 uppercase font-bold">{k}</p><p className="font-mono font-bold mt-1">{v ?? '—'}</p></div>)}
        </div>
      </FrameworkSection>
      <FrameworkSection title="11. Risk-to-Reward">{report.riskToReward == null ? 'Not established / not provided.' : `${report.riskToReward}R`}</FrameworkSection>
      <FrameworkSection title="12. Invalidation">{report.invalidation ?? 'Not specified.'}</FrameworkSection>
      {report.rationale && <FrameworkSection title="Analyst Rationale">{report.rationale}</FrameworkSection>}
    </div>
  );
}

function SignalDeskConfluence({ confluence, engineReport, geminiReport }) {
  if (!confluence && !engineReport && !geminiReport) return null;
  const label = confluence?.classification || 'Comparison unavailable';
  const tone = label === 'HIGH CONFLUENCE' ? 'green' : label.includes('CONFLICT') || label.includes('DIVERGENCE') ? 'red' : 'sky';
  return (
    <section className="rounded-xl border border-[#EDE6D6] bg-[#FBF9F6] p-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-500">Independent analyst comparison</h4><Badge tone={tone}>{label}</Badge></div>
      <p className="text-[12px] leading-relaxed text-zinc-700">{confluence?.note || 'Both analyst reports are shown independently. No combined verdict was supplied.'}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-white border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase font-bold text-zinc-400">SMC Engine</p><p className="font-bold text-[12px] mt-1">{engineReport?.decision || confluence?.engine?.side || 'WAIT'} • {engineReport?.status || confluence?.engine?.status || '—'}</p></div>
        <div className="rounded-lg bg-white border border-[#EDE6D6] p-2.5"><p className="text-[9px] uppercase font-bold text-zinc-400">Gemini</p><p className="font-bold text-[12px] mt-1">{geminiReport?.decision || confluence?.gemini?.side || 'WAIT'} • {geminiReport?.status || confluence?.gemini?.status || '—'}</p></div>
      </div>
      <p className="text-[10px] text-zinc-400">Advisory comparison only. It does not override either analyst or independently validate market evidence.</p>
    </section>
  );
}

const APP_PAGE_IDS = new Set(['overview', 'scanner', 'live', 'signals', 'tracker', 'history', 'settings', 'analytics', 'dual-lab', 'backtest', 'news', 'ai-chat']);
const PAGE_PATHS = Object.fromEntries([...APP_PAGE_IDS].map(id => [id, id === 'overview' ? '/' : `/${id}`]));
const PATH_PAGES = Object.fromEntries(Object.entries(PAGE_PATHS).map(([id, path]) => [path, id]));

// React Router owns URL state so deep links, browser history, and refreshes
// all resolve through the same route table.
function useBrowserPageRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const page = PATH_PAGES[path] || 'overview';

  useEffect(() => {
    if (!PATH_PAGES[path]) navigate(PAGE_PATHS.overview, { replace: true });
  }, [path, navigate]);

  const setPage = (nextPage, symbol) => {
    const safePage = APP_PAGE_IDS.has(nextPage) ? nextPage : 'overview';
    const nextParams = new URLSearchParams(location.search);
    if (symbol) nextParams.set('symbol', String(symbol).toUpperCase());
    const query = nextParams.toString();
    navigate({ pathname: PAGE_PATHS[safePage], search: query ? `?${query}` : '' });
  };

  return [page, setPage];
}

export default function App() {
  const [lockdown, setLockdown] = useState({ locked: false, reasons: [], timezone: 'Africa/Lagos', daily: {}, news: {} });
  const [page, setPage] = useBrowserPageRoute();
  const [searchParams, setSearchParams] = useSearchParams();

  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState(() => {
    const requestedSymbol = new URLSearchParams(window.location.search).get('symbol')?.toUpperCase();
    return { symbol: FALLBACK_SYMBOLS.includes(requestedSymbol) ? requestedSymbol : 'XAUUSD', price: 0 };
  });
  const selectMarket = (symbol, price = 0) => {
    const normalizedSymbol = String(symbol || '').toUpperCase();
    if (!FALLBACK_SYMBOLS.includes(normalizedSymbol)) return;
    setSelected({ symbol: normalizedSymbol, price: Number(price) || 0 });
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('symbol', normalizedSymbol);
    setSearchParams(nextParams, { replace: true });
  };

  // Keep the selected market synchronized with the URL so direct links,
  // refreshes, and browser Back/Forward restore the same instrument.
  useEffect(() => {
    if (page !== 'live') return;
    const urlSymbol = searchParams.get('symbol')?.toUpperCase();
    if (FALLBACK_SYMBOLS.includes(urlSymbol) && urlSymbol !== selected.symbol) {
      setSelected({ symbol: urlSymbol, price: 0 });
    } else if (!FALLBACK_SYMBOLS.includes(urlSymbol)) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('symbol', selected.symbol);
      setSearchParams(nextParams, { replace: true });
    }
  }, [page, searchParams]);
  const [tf, setTf] = useState('4H');
  const [openSignal, setOpenSignal] = useState(null);
  const [chatContext, setChatContext] = useState(null);
  const [signalsTab, setSignalsTab] = useState('LIVE');
  const [originFilter, setOriginFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const { now, session, newsPrelock, dailyPrelockCountdown, newsPrelockCountdown, lockdownCountdown } = LiveClock({ lockdown });

  useEffect(() => {
    const apply = () => {
      const id = getDailyThemeId();
      document.documentElement.dataset.smcTheme = id;
      try { localStorage.setItem(THEME_KEY, id); } catch {}
    };
    apply();
    const timer = setInterval(apply, 30000);
    return () => clearInterval(timer);
  }, []);

  const shouldLoadLive = page === 'live';
  const { data, loading, live, refresh: refreshLiveAnalysis, refreshing: analysisRefreshing, refreshError: analysisRefreshError } = useLiveAnalysis(shouldLoadLive ? selected.symbol : null, tf);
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
      bySym.set(r.symbol, {
        ...bySym.get(r.symbol),
        ...r,
        systems: r.systems || bySym.get(r.symbol)?.systems,
        engineSignal: r.engineSignal || bySym.get(r.symbol)?.engineSignal,
      });
    }
    if (bySym.has(selected.symbol) && Number(selected.price) > 0) {
      const cur = bySym.get(selected.symbol);
      bySym.set(selected.symbol, { ...cur, price: selected.price, currentPrice: selected.price });
    }
    return [...bySym.values()];
  }, [scannerRows, selected.symbol, selected.price]);

  const { allSignals, signalsLive, signalsPrev, signalsInv } = useMemo(() => {
    const records = [];
    const addSystem = (row, systemKey) => {
      const d =
        row?.systems?.[systemKey] ||
        row?.systemResults?.[systemKey.toUpperCase()] ||
        (systemKey === 'engine' && (row?.engineSignal || String(row?.signalOrigin || '').toUpperCase() === 'ENGINE')
          ? row?.engineSignal || row
          : null) ||
        (systemKey === 'gemini' && String(row?.signalOrigin || '').toUpperCase() === 'GEMINI' ? row : null);
      if (!d) return;
      const status = String(d.validatedStatus || d.status || 'WAITING').toUpperCase();
      if (['WAITING', 'OFF', 'UNAVAILABLE', 'NO_TRADE', ''].includes(status) && d.entry == null) return;
      const origin = systemKey === 'engine' ? 'ENGINE' : 'GEMINI';
      records.push({
        ...row,
        ...d,
        symbol: row.symbol || d.symbol,
        price: row.price ?? d.price,
        system: origin,
        signalOrigin: origin,
        status,
        validatedStatus: status,
        lifecycle: status === 'TP1_HIT' ? 'PREVIOUSLY_CONFIRMED' : ['INVALIDATED', 'EXPIRED', 'TP2_HIT'].includes(status) ? 'PREVIOUSLY_INVALIDATED' : 'LIVE',
        isPending: status.startsWith('PENDING_'),
        confluence: row?.confluence || null,
        engineReport: row?.systems?.engine?.analyticalReport || row?.systemResults?.ENGINE?.analyticalReport || (systemKey === 'engine' ? d.analyticalReport : null) || null,
        geminiReport: row?.systems?.gemini?.analyticalReport || row?.systemResults?.GEMINI?.analyticalReport || (systemKey === 'gemini' ? d.analyticalReport : null) || null,
        analyticalReport: d.analyticalReport || (systemKey === 'engine' ? row?.systems?.engine?.analyticalReport : row?.systems?.gemini?.analyticalReport) || null,
      });
    };
    for (const row of scannerRows) {
      if (!row?.symbol) continue;
      addSystem(row, 'engine');
      addSystem(row, 'gemini');
    }
    if (data?.systems) {
      addSystem({ ...data, symbol: data.symbol, price: data.price ?? data.livePrice }, 'engine');
      addSystem({ ...data, symbol: data.symbol, price: data.price ?? data.livePrice }, 'gemini');
    }
    const unique = new Map();
    for (const r of records) {
      const key = `${r.signalOrigin}-${r.symbol}-${r.entry ?? 'none'}-${r.validatedStatus}`;
      unique.set(key, r);
    }
    const all = [...unique.values()];
    const liveAll = all.filter(r => r.lifecycle === 'LIVE' && (r.entry != null || ['TESTING', 'PENDING_SL', 'PENDING_TP1', 'PENDING_TP2'].includes(r.validatedStatus)));
    const prevAll = all.filter(r => r.lifecycle === 'PREVIOUSLY_CONFIRMED');
    const invAll = all.filter(r => r.lifecycle === 'PREVIOUSLY_INVALIDATED');
    return { allSignals: all, signalsLive: liveAll, signalsPrev: prevAll, signalsInv: invAll };
  }, [scannerRows, data]);

  const rawSignals = signalsTab === 'LIVE' ? signalsLive : signalsTab === 'PREVIOUSLY_INVALIDATED' ? signalsInv : signalsPrev;
  const signals = useMemo(() => {
    if (originFilter === 'ALL') return rawSignals;
    return rawSignals.filter(s => s.signalOrigin === originFilter);
  }, [rawSignals, originFilter]);

  const liveData = data;
  const isLegit = isConfirmedStatus(liveData) || String(liveData?.systems?.engine?.validatedStatus || liveData?.systems?.engine?.status || '').toUpperCase() === 'CONFIRMED';
  const mtfData = liveData?.geminiMTF || liveData?.mtf || null;
  const isGeminiMTF = !!liveData?.geminiMTF;
  const srData = Array.isArray(liveData?.geminiSR) ? liveData.geminiSR : [];
  const engineStaticSR = liveData?.systems?.engine?.staticSR || liveData?.engineSignal?.staticSR || liveData?.staticSR || liveData?.analysis?.staticSR || {};
  const asLevels = (value) => Array.isArray(value) ? value : Array.isArray(value?.levels) ? value.levels : Array.isArray(value?.zones) ? value.zones : [];
  const engineSRData = [
    ...asLevels(engineStaticSR.weekly || liveData?.srWeekly),
    ...asLevels(engineStaticSR.daily || liveData?.srDaily),
    ...asLevels(engineStaticSR.h1 || liveData?.srZones),
  ].filter(z => z && Number.isFinite(Number(z.price)));
  const uniqueEngineSR = [...new Map(engineSRData.map(z => [`${z.tf || ''}:${z.type || ''}:${Number(z.price).toFixed(8)}`, z])).values()];
  const isGeminiSR = srData.length > 0;
  const smcData = liveData?.geminiSMC || null;
  const isGeminiSMC = !!liveData?.geminiSMC?.length;
  const engineSMC = liveData?.systems?.engine?.smcEvidence || liveData?.engineSignal?.smcEvidence || null;

  const engineSMCGroups = engineSMC ? [
    {
      title: 'Market structure & liquidity',
      items: [
        { label: `Structure: ${engineSMC.structure?.type || 'Not established'}`, ok: ['BOS_UP', 'BOS_DOWN'].includes(engineSMC.structure?.type) },
        { label: `Liquidity sweep: ${engineSMC.liquidity?.swept || 'Not detected'}`, ok: !!engineSMC.liquidity?.liquiditySwept },
        { label: `Displacement: ${engineSMC.displacement?.isDisplacement ? 'Detected' : 'Not detected'}`, ok: !!engineSMC.displacement?.isDisplacement },
        { label: `HTF bias: ${engineSMC.htfBias || 'Neutral'}`, ok: ['Bullish', 'Bearish', 'BUY', 'SELL'].includes(engineSMC.htfBias) },
      ],
    },
    {
      title: 'Institutional locations',
      items: [
        { label: `Active location: ${engineSMC.activeZone?.name || engineSMC.activeZone?.type || 'None'}`, ok: !!engineSMC.activeZone },
        { label: `Location reaction: ${engineSMC.reactionEvent?.status || 'Waiting'}`, ok: !!engineSMC.reactionConfirmed },
        { label: `Live order blocks: ${engineSMC.orderBlocks?.length || 0}`, ok: (engineSMC.orderBlocks?.length || 0) > 0 },
        { label: `Unmitigated FVGs: ${engineSMC.fvgs?.length || 0}`, ok: (engineSMC.fvgs?.length || 0) > 0 },
      ],
    },
    {
      title: 'Execution context',
      items: [
        { label: `Regime: ${engineSMC.regime?.regime || 'Unavailable'}`, ok: !!engineSMC.regime?.regime && !String(engineSMC.regime.regime).includes('RANGE') },
        { label: `Breakout events: ${engineSMC.breakout?.events?.length || 0}`, ok: (engineSMC.breakout?.events?.length || 0) > 0 },
        { label: `Setup models observed: ${engineSMC.candidateModels?.filter(x => x.state !== 'NOT_PRESENT').length || 0}`, ok: (engineSMC.candidateModels?.filter(x => x.state !== 'NOT_PRESENT').length || 0) > 0 },
      ],
    },
  ] : [];

  const isVision = !!isGeminiMTF || !!isGeminiSR || !!isGeminiSMC;
  const showTesting = liveData && (
    String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'TESTING' ||
    (String(liveData.validatedStatus || liveData.status || '').toUpperCase() === 'WAITING' && (liveData.score20 ?? liveData.score?.total ?? 0) >= 12)
  );

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetchScanner();
        const rows = Array.isArray(res) ? res : res?.data || [];
        if (rows.length) {
          setScannerRows(rows);
          setSelected(prev => {
            if (Number(prev.price) > 0) return prev;
            const match = rows.find(r => r.symbol === prev.symbol);
            const initialPrice = Number(match?.price ?? match?.currentPrice ?? 0);
            return initialPrice > 0 ? { ...prev, price: initialPrice } : prev;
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
              const origin = String(tick.signalOrigin || '').toUpperCase();
              const key = origin === 'ENGINE' ? 'engine' : origin === 'GEMINI' ? 'gemini' : null;
              const systems = key ? { ...(prev[idx].systems || {}), [key]: { ...(prev[idx].systems?.[key] || {}), ...tick, system: origin, status: tickSt, validatedStatus: tickSt } } : prev[idx].systems;
              next[idx] = { ...prev[idx], ...(systems ? { systems } : {}), status: tickSt, validatedStatus: tickSt, isPending: true, pendingStatus: tickSt, lifecycle: 'LIVE', price: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].price, currentPrice: tick.livePrice ?? tick.price ?? tick.currentPrice ?? prev[idx].currentPrice };
              return next;
            }
            const base = idx >= 0 ? prev[idx] : { symbol: tick.symbol };
            const origin = String(tick.signalOrigin || '').toUpperCase();
            const key = origin === 'ENGINE' ? 'engine' : origin === 'GEMINI' ? 'gemini' : null;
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
    const h = (e) => {
      const a = e.detail;
      if (!a?.symbol) return;
      selectMarket(a.symbol, a.entry || a.price || 0);
      setOpenSignal(null);
      setPage('live', a.symbol);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('smc-open-signal', h);
    return () => window.removeEventListener('smc-open-signal', h);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (openSignal) setOpenSignal(null);
        else if (menuOpen) setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSignal, menuOpen]);

  const handleSelect = (m) => {
    const price = Number(m?.price) > 0 ? Number(m.price) : (selected.symbol === m.symbol ? selected.price : 0);
    selectMarket(m.symbol, price);
    setTf('4H');
    setPage('live', m.symbol);
  };

  const go = (id) => {
    setPage(id);
    setMenuOpen(false);
    window.scrollTo({ top: 0 });
  };

  const askAboutSignal = (signal) => {
    setChatContext({ type: 'signal-analysis', ...signal });
    setOpenSignal(null);
    go('ai-chat');
  };

  const askAboutTrade = (trade) => {
    setChatContext({ type: 'trade-journal-review', trade });
    go('ai-chat');
  };

  const activeCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => ['CONFIRMED', 'TESTING'].includes(String(r.systems?.[k]?.validatedStatus || r.systems?.[k]?.status || '').toUpperCase())).length, 0);
  const confirmedCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => String(r.systems?.[k]?.validatedStatus || r.systems?.[k]?.status || '').toUpperCase() === 'CONFIRMED').length, 0);
  const engineConfirmedCount = scannerRows.filter(r => String(r.systems?.engine?.validatedStatus || r.systems?.engine?.status || '').toUpperCase() === 'CONFIRMED').length;
  const geminiConfirmedCount = scannerRows.filter(r => String(r.systems?.gemini?.validatedStatus || r.systems?.gemini?.status || '').toUpperCase() === 'CONFIRMED').length;

  const wins = historyStats.wins ?? history.filter(t => t.result === 'WIN').length;
  const totalTrades = historyStats.closed ?? history.filter(t => ['WIN', 'LOSS'].includes(t.result)).length;
  const wrLabel = totalTrades > 0 ? `${((wins / totalTrades) * 100).toFixed(1)}% WR` : 'No live trades yet';

  const historyRRs = history.filter(t => typeof t.rr === 'number' && t.rr > 0).map(t => t.rr);
  const confirmedRRs = scannerRows.flatMap(r => ['engine', 'gemini'].map(k => r.systems?.[k]).filter(x => String(x?.validatedStatus || x?.status || '').toUpperCase() === 'CONFIRMED').map(x => Number(x.rr))).filter(v => Number.isFinite(v) && v > 0);
  const rrs = historyRRs.length ? historyRRs : confirmedRRs;
  const avgRR = rrs.length ? `${(rrs.reduce((a, b) => a + b, 0) / rrs.length).toFixed(2)}R` : '—';
  const avgRRSub = rrs.length ? (historyRRs.length ? 'Closed trades' : 'Confirmed signals') : 'No trades yet';

  const normalizeDir = (v) => {
    if (!v) return null;
    const s = String(v).toLowerCase();
    if (['bullish', 'buy', 'long', 'uptrend', 'up'].includes(s)) return 'Bullish';
    if (['bearish', 'sell', 'short', 'downtrend', 'down'].includes(s)) return 'Bearish';
    return null;
  };

  const bullCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => normalizeDir(r.systems?.[k]?.bias || r.systems?.[k]?.direction) === 'Bullish').length, 0);
  const bearCount = scannerRows.reduce((n, r) => n + ['engine', 'gemini'].filter(k => normalizeDir(r.systems?.[k]?.bias || r.systems?.[k]?.direction) === 'Bearish').length, 0);
  const sentiment = bullCount > bearCount ? 'Bullish' : bearCount > bullCount ? 'Bearish' : 'Neutral';

  const stats = [
    ['Markets', String(displayRows.length || 6), 'Monitored', 'scanner', TrendingUp, 'from-[#C9A227] to-[#E7C95C]'],
    ['Active Setups', String(activeCount), activeCount ? 'Live now' : 'No setup', 'scanner', Activity, 'from-sky-400 to-sky-300'],
    ['Confirmed', String(confirmedCount), `${engineConfirmedCount} ENG • ${geminiConfirmedCount} GEM`, 'signals', Zap, 'from-violet-400 to-violet-300'],
    ['Win Rate', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel, 'history', Check, 'from-emerald-400 to-emerald-300'],
    ['Avg R:R', avgRR, avgRRSub, 'analytics', BarChart3, 'from-[#C9A227] to-violet-400'],
    ['Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`, 'scanner', CircleDot, 'from-sky-400 to-violet-400'],
  ];

  const filteredScanner = search ? displayRows.filter(r => r.symbol.includes(search.toUpperCase())) : displayRows;
  const topScanner = [...filteredScanner]
    .sort((a, b) => Math.max(Number(b.systems?.engine?.score20) || 0, Number(b.systems?.gemini?.score20) || 0) - Math.max(Number(a.systems?.engine?.score20) || 0, Number(a.systems?.gemini?.score20) || 0))
    .slice(0, 3);

  const topSignal = signalsLive.find(s => isConfirmedStatus(s)) || signalsPrev[0] || null;

  const NavGroup = ({ title, items }) => (
    <div>
      <p className="px-3 text-[10px] font-bold tracking-[0.18em] text-zinc-400 uppercase mb-2">{title}</p>
      <nav className="space-y-1">
        {items.map(n => {
          const Icon = n.icon;
          const badge = n.id === 'signals' ? signalsLive.filter(s => isConfirmedStatus(s)).length : n.id === 'scanner' ? activeCount : null;
          const active = page === n.id;
          return (
            <button
              key={n.id}
              onClick={() => go(n.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13.5px] font-semibold transition ${
                active
                  ? 'bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white shadow-[0_4px_16px_rgba(201,162,39,0.35)]'
                  : 'text-zinc-500 hover:text-[#1A1815] hover:bg-[#FBF9F6]'
              }`}
            >
              <Icon size={17} />
              {n.label}
              {badge ? (
                <span className={`ml-auto text-[11px] font-bold px-2 py-0.5 rounded-full ${active ? 'bg-white text-[#1A1815]' : 'bg-[#1A1815] text-white'}`}>
                  {badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>
    </div>
  );

  useEffect(() => {
    let alive = true;
    const refreshLock = async () => {
      try {
        const response = await fetch(`${API_URL}/api/lockdown`, { cache: 'no-store' });
        const value = await response.json();
        if (alive) setLockdown(response.ok && typeof value?.locked === 'boolean' ? value : { locked: true, reasons: ['LOCKDOWN_STATUS_UNAVAILABLE'], statusError: `Lockdown endpoint returned HTTP ${response.status}`, timezone: 'Africa/Lagos' });
      } catch {
        if (alive) setLockdown({ locked: true, reasons: ['LOCKDOWN_STATUS_UNAVAILABLE'], statusError: 'Could not reach the configured backend lockdown endpoint.', timezone: 'Africa/Lagos' });
      }
    };
    refreshLock();
    const timer = setInterval(refreshLock, 30000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const sidebarContent = (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="w-10 h-10 bg-gradient-to-br from-cyan-400 to-teal-500 rounded-[10px] flex items-center justify-center font-black text-slate-950 text-[19px] shadow-lg shadow-cyan-500/20">
          S
        </div>
        <div className="flex-1">
          <p className="font-bold text-[16px] leading-none tracking-tight text-[#1A1815]">SMC INTELLIGENCE</p>
          <p className="text-[11.5px] text-zinc-400 mt-1">Trading operations workspace</p>
        </div>
        <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className="lg:hidden p-2 rounded-lg hover:bg-[#FBF9F6] text-zinc-400">
          <X size={18} />
        </button>
      </div>
      <div className="mt-7 space-y-6 flex-1 overflow-y-auto pr-1">
        <NavGroup title="Trade Desk" items={NAV_TRADE} />
        <NavGroup title="Intelligence" items={NAV_INTELLIGENCE} />
        <NavGroup title="Portfolio & Review" items={NAV_MANAGE} />
      </div>
      <div className="space-y-2.5 border-t border-[#EDE6D6] pt-4 text-[12px]">
        <div className="flex justify-between items-center">
          <span className="text-zinc-400">Feed Status</span>
          <span className={`flex items-center gap-1.5 font-semibold ${live ? 'text-emerald-600' : 'text-[#A68A2E]'}`}>
            <CircleDot size={11} />{live ? 'Live' : 'Mock'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-400">Gemini AI</span>
          <span className="text-[#1A1815] font-semibold">Independent{isVision ? ' • Vision' : ''}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-400">Decision</span>
          <span className="text-[#1A1815] font-semibold text-right truncate max-w-[120px]">{liveData?.source || '—'}</span>
        </div>
        <div className="flex items-center gap-2.5 pt-2 border-t border-[#F3EEE2]">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-400 to-violet-400 flex items-center justify-center text-[12px] text-white font-bold">
            V
          </div>
          <div>
            <p className="leading-none font-semibold text-[#1A1815] text-[13px]">Victor Verde</p>
            <p className="text-[11px] text-zinc-400 mt-0.5">Analyst</p>
          </div>
          <span className="ml-auto text-zinc-400 text-[11px] font-mono">v1.1.0</span>
        </div>
      </div>
    </>
  );

  return (
    <div id="smc-terminal" className="smc-product-frame min-h-screen text-[var(--smc-text)] flex font-sans">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500;600&display=swap');
        #smc-terminal{--atelier-ink:#080d17;--atelier-panel:#101a2b;--atelier-panel2:#152238;--atelier-line:#293a54;--atelier-blue:#3978ff;--atelier-cyan:#1bc7c1;--atelier-violet:#8874ff;--atelier-gold:#d5ad69;font-family:'Inter',sans-serif;letter-spacing:-.012em}
        #smc-terminal h1,#smc-terminal h2,#smc-terminal h3,#smc-terminal h4{font-family:'Outfit',sans-serif;letter-spacing:-.035em;font-weight:650}
        #smc-terminal .font-mono,#smc-terminal .tabular{font-family:'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums}
        #smc-terminal .smc-main{max-width:1840px!important;padding:clamp(18px,2.8vw,44px)!important}
        #smc-terminal .smc-topbar{min-height:78px;border-bottom:1px solid var(--smc-border);background:color-mix(in srgb,var(--smc-surface) 90%,transparent)!important;backdrop-filter:blur(24px)}
        #smc-terminal .smc-drawer{width:292px!important;padding:25px 18px 20px!important;background:linear-gradient(165deg,color-mix(in srgb,var(--smc-surface) 96%,var(--smc-accent)),var(--smc-page) 78%)!important;border-right:1px solid var(--smc-border)!important}
        #smc-terminal .smc-drawer nav button{min-height:46px;border-radius:10px!important;font-size:12px;font-weight:700;letter-spacing:.01em}
        #smc-terminal .smc-drawer nav button[class*='bg-gradient']{background:linear-gradient(105deg,var(--smc-accent),var(--smc-violet) 55%,var(--smc-accent-2))!important;box-shadow:0 8px 22px color-mix(in srgb,var(--smc-accent) 25%,transparent)}
        /* Compact desktop navigation: reduce sidebar density without shrinking workspace content. */
        #smc-terminal .smc-drawer{width:250px!important;padding:18px 14px 14px!important;gap:12px!important}
        #smc-terminal .smc-drawer>div:first-child{padding:3px 4px 14px!important}
        #smc-terminal .smc-drawer>div:first-child>div:first-child{width:36px!important;height:36px!important;border-radius:11px!important;font-size:16px!important}
        #smc-terminal .smc-drawer>div:first-child p:first-child{font-size:13px!important}
        #smc-terminal .smc-drawer>div:first-child p:last-child{font-size:10px!important;margin-top:3px!important}
        #smc-terminal .smc-drawer>div:nth-child(2){margin-top:4px!important}
        #smc-terminal .smc-drawer>div:nth-child(2)>div+div{margin-top:14px!important}
        #smc-terminal .smc-drawer nav{row-gap:3px!important}
        #smc-terminal .smc-drawer nav button{min-height:36px!important;padding:7px 9px!important;gap:9px!important;border-radius:8px!important;font-size:11px!important}
        #smc-terminal .smc-drawer nav button svg{width:15px!important;height:15px!important;flex-shrink:0}
        #smc-terminal .smc-drawer nav button span{font-size:10px!important;padding:1px 6px!important}
        #smc-terminal .smc-drawer nav+*{margin-top:0}
        #smc-terminal .smc-drawer>div:nth-child(2)>div>p{font-size:9px!important;margin-bottom:5px!important;letter-spacing:.14em!important}
        #smc-terminal .smc-drawer>div:last-child{padding:10px 3px 2px!important;font-size:10px!important;row-gap:7px!important}
        #smc-terminal .smc-drawer>div:last-child .w-8{width:26px!important;height:26px!important}
        #smc-terminal .smc-drawer>div:last-child p{font-size:10px!important}
        #smc-terminal main .smc-page,#smc-terminal main .smc-scanner-module,#smc-terminal main .smc-chart-workbench,#smc-terminal main .smc-quality-module{min-width:0}
        #smc-terminal main .smc-page>div:first-child h1,#smc-terminal main .smc-page>div:first-child h2{font-family:'Outfit',sans-serif}
        #smc-terminal main .smc-scanner-module{border-radius:8px!important;overflow:hidden;box-shadow:0 18px 48px rgba(0,0,0,.12)!important}
        #smc-terminal main .smc-scanner-module>div:first-child{background:linear-gradient(100deg,var(--smc-surface-raised),var(--smc-surface));padding:18px 20px}
        #smc-terminal main .smc-scanner-module article{border-radius:8px!important;background:linear-gradient(145deg,var(--smc-surface),var(--smc-surface-raised))}
        #smc-terminal main .smc-chart-workbench{border-radius:8px!important;box-shadow:0 18px 48px rgba(0,0,0,.13)!important}
        #smc-terminal main .smc-quality-module>div>div{border-radius:8px!important;background:linear-gradient(145deg,var(--smc-surface-raised),var(--smc-surface))!important}
        #smc-terminal main .smc-page-analytics .grid>div,#smc-terminal main .smc-page-dual .grid>div,#smc-terminal main .smc-page-history .grid>div,#smc-terminal main .smc-page-tracker .grid>div{border-radius:8px!important}
        #smc-terminal main .smc-page-backtest .card,#smc-terminal main .smc-page-optimization .card{border-radius:8px!important;border:1px solid var(--smc-border)!important;background:linear-gradient(145deg,var(--smc-surface),var(--smc-surface-raised))!important}
        #smc-terminal main .smc-page-settings>div{min-width:0}
        #smc-terminal main input:not([type=checkbox]),#smc-terminal main select,#smc-terminal main textarea{border-radius:7px!important;min-height:43px}
        #smc-terminal main button{transition:background-color .16s,border-color .16s,transform .16s}
        #smc-terminal main button:focus-visible,#smc-terminal button:focus-visible{outline:2px solid var(--smc-accent);outline-offset:2px}
        #smc-terminal table{font-variant-numeric:tabular-nums}
        @media(max-width:1023px){#smc-terminal .smc-drawer{transform:translateX(-105%);transition:transform .25s ease;width:min(320px,88vw)!important}#smc-terminal .smc-drawer.is-open{transform:translateX(0)}#smc-terminal .smc-shell-body{margin-left:0!important}}
        @media(max-width:640px){#smc-terminal .smc-main{padding:16px 12px 108px!important}#smc-terminal .smc-topbar{min-height:64px;padding:9px 12px!important}#smc-terminal main .grid{min-width:0}#smc-terminal main .overflow-x-auto{max-width:calc(100vw - 24px)}}
      `}</style>
      {menuOpen && <button aria-label="Close navigation" className="smc-drawer-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={`smc-drawer ${menuOpen ? 'is-open' : ''}`}>{sidebarContent}</aside>
      <div className="smc-shell-body flex-1 min-w-0 overflow-x-clip">
        <div className="smc-workspace-frame">
          <header className="smc-topbar sticky top-0 z-30 px-3 sm:px-5 lg:px-8 py-3 flex items-center gap-3">
            <button aria-label="Open navigation" onClick={() => setMenuOpen(true)} className="smc-menu-button">
              <Menu size={19} />
            </button>
            <div className="flex items-center gap-2 bg-white border border-[#EDE6D6] rounded-full px-3.5 py-2 flex-1 max-w-[440px] min-w-0 focus-within:border-[#C9A227]/60 focus-within:ring-2 focus-within:ring-[#C9A227]/15 transition shadow-sm">
              <Search size={16} className="text-zinc-400 shrink-0" />
              <input
                value={search}
                onChange={e => {
                  const val = e.target.value;
                  setSearch(val);
                  if (val.trim() && page !== 'scanner') setPage('scanner');
                }}
                placeholder="Search markets..."
                className="bg-transparent outline-none text-[13.5px] w-full placeholder:text-zinc-400 text-[#1A1815]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="p-1 rounded-full text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="hidden md:flex items-center gap-2 text-[12px]">
              <span className="px-3 py-1.5 bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white rounded-full font-bold whitespace-nowrap shadow">
                {session.label}
              </span>
              <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-semibold whitespace-nowrap ${live ? 'bg-white border-[#EDE6D6] text-[#1A1815]' : 'bg-[#FEF9E7] border-[#F3D97A]/50 text-[#8A6D1B]'}`}>
                <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                {live ? 'Live • OANDA + Binance' : 'Mock Feed'}
              </span>
            </div>
            <div className="ml-auto shrink-0">
              <AlertBell
                symbol={selected.symbol}
                scannerRows={scannerRows}
                liveData={liveData}
                onOpenSignal={(a) => {
                  if (a?.isContextual || String(a?.validatedStatus || a?.status).toUpperCase() === 'CONTEXTUAL') {
                    setPage('history');
                    setOpenSignal(null);
                    window.scrollTo({ top: 0 });
                    return;
                  }
                  selectMarket(a.symbol, a.entry || a.price || selected.price);
                  setOpenSignal(null);
                  setPage('live', a.symbol);
                  window.scrollTo({ top: 0 });
                }}
              />
            </div>
            <div className="w-9 h-9 shrink-0 rounded-full bg-gradient-to-br from-sky-400 to-violet-400 flex items-center justify-center text-white text-[13px] font-bold">
              V
            </div>
          </header>

          {!lockdown.locked && lockdown.prelock && (
            <section role="status" aria-live="polite" className="mx-3 mt-3 sm:mx-5 lg:mx-8 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-extrabold text-sm">DAILY LOCKDOWN IN 10 MINUTES</div>
                  <p className="text-xs mt-1">
                    Engine and Gemini remain operational until 9:00 PM WAT. Open positions should be reviewed before the rest window, because fresh analysis will be unavailable during lockdown.
                  </p>
                  <p className="text-[11px] mt-1 font-semibold">No positions will be closed automatically. Existing trade records remain accessible.</p>
                </div>
                <div className="font-mono font-black text-2xl tabular whitespace-nowrap">{dailyPrelockCountdown}</div>
              </div>
            </section>
          )}

          {!lockdown.locked && newsPrelock && (
            <section role="status" aria-live="polite" className="mx-3 mt-3 sm:mx-5 lg:mx-8 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-extrabold text-sm">HIGH-IMPACT USD NEWS APPROACHING</div>
                  <p className="text-xs mt-1">{newsPrelock.title || 'Scheduled US event'} · Trading analysis locks 30 minutes before the event.</p>
                </div>
                <div className="font-mono font-bold text-lg tabular">Lock in {newsPrelockCountdown}</div>
              </div>
            </section>
          )}

          {lockdown.locked && (
            <section role="alert" aria-live="assertive" className="smc-lockdown-banner mx-3 mt-3 sm:mx-5 lg:mx-8 rounded-xl border border-rose-300 bg-rose-950 text-white p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-extrabold text-sm sm:text-base">
                    <AlertTriangle size={18} /> {lockdown.weekendCryptoOpen ? 'CRYPTO WEEKEND MODE' : (lockdown.reasons || []).includes('NEWS_CALENDAR_UNAVAILABLE') ? 'NEWS CALENDAR CHECK FAILED — TRADING PAUSED' : 'TRADING LOCKDOWN ACTIVE'}
                  </div>
                  <p className="mt-1 text-xs sm:text-sm text-rose-100">
                    {lockdown.weekendCryptoOpen
                      ? 'Weekend crypto exception: BTCUSD and ETHUSD analysis and signal generation remain available. All other instruments remain locked; high-impact USD news lockdown still applies.'
                      : (lockdown.reasons || []).includes('NEWS_CALENDAR_UNAVAILABLE') ? `The independent economic-calendar feed could not be verified, so trading remains paused. ${lockdown.news?.refreshError || lockdown.news?.error || 'Check the calendar feed connection and its last successful update.'} ${lockdown.news?.generatedAt ? `Last calendar update: ${new Date(lockdown.news.generatedAt).toLocaleString()}.` : ''} This safety check is separate from Gemini and Render health.`
                      : lockdown.news?.locked && lockdown.news?.reason === 'HIGH_IMPACT_NEWS_PRELOCK'
                        ? `High-impact USD news is within its 30-minute pre-release blackout. New analysis, signal generation and backtesting are paused until the scheduled release; they resume at release time. ${lockdown.news.events?.length ? `Upcoming release(s): ${lockdown.news.events.map(e => `${e.title} (${e.currency}, ${new Date(e.ts).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' })} WAT)`).join('; ')}.` : ''}`
                        : 'New analysis, signal generation and backtesting are paused. Existing position monitoring and trade management remain available.'}
                  </p>
                  <p className="mt-2 text-[11px] text-rose-200">
                    {(lockdown.reasons || []).map(r => r.replaceAll('_', ' ')).join(' • ') || 'Lockdown status unavailable'} · Africa/Lagos (WAT)
                    {lockdown.news?.calendarStatus ? ` · Calendar: ${lockdown.news.calendarStatus}` : ''}
                    {lockdown.news?.generatedAt ? ` · Updated ${new Date(lockdown.news.generatedAt).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' })} WAT` : ''}
                    {lockdown.statusError ? ` · ${lockdown.statusError}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-rose-800 px-3 py-2 text-xs font-bold whitespace-nowrap">{'ANALYSIS PAUSED'}</span>
                  <span className="text-[11px] font-mono text-rose-100 tabular" aria-live="off">Unlocks at news release in {lockdownCountdown}</span>
                </div>
              </div>
            </section>
          )}

          <main id="smc-main-content" tabIndex="-1" className="smc-main p-3 sm:p-5 lg:p-8 pb-24 lg:pb-8 max-w-[1600px] mx-auto space-y-6 min-w-0">
            <div className="smc-page-heading">
              <div>
                <p className="smc-eyebrow">WORKSPACE / {NAV.find(n => n.id === page)?.label || 'Command Center'}</p>
                <p className="smc-page-context">Independent Engine + Gemini · Paper-analysis environment</p>
              </div>
              <div className="smc-context-chip">
                <span className="smc-context-dot" />
                {session.label}
              </div>
            </div>

            {page === 'overview' && (
              <>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h1 className="text-[26px] sm:text-[30px] font-bold tracking-tight leading-none">{greetingFor(now)}, Victor</h1>
                    <p className="text-zinc-500 text-[13.5px] mt-2">Compare the independent SMC Engine and Gemini systems across your markets.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone="violet">ENG {engineConfirmedCount} Live</Badge>
                    <Badge tone="gold">GEM {geminiConfirmedCount} Live</Badge>
                    <Badge tone={live ? 'green' : 'amber'}>{live ? '● Live Feed' : '● Mock Feed'}</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                  {stats.map(([l, v, s, target, Icon, grad]) => (
                    <button
                      key={l}
                      onClick={() => go(target)}
                      className="bg-white border border-[#EDE6D6] rounded-[14px] p-4 sm:p-5 min-w-0 overflow-hidden text-left hover:border-[#C9A227]/60 hover:shadow-[0_8px_30px_rgba(201,162,39,0.10)] transition cursor-pointer group relative"
                    >
                      <div className={`absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r ${grad}`} />
                      <div className="flex justify-between items-start">
                        <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-400 font-bold truncate">{l}</p>
                        <Icon size={15} className="text-zinc-400 shrink-0" />
                      </div>
                      <p className="text-[26px] sm:text-[28px] font-bold tracking-tight mt-3 tabular whitespace-nowrap text-[#1A1815]">{v}</p>
                      <p className="text-[12px] text-zinc-500 mt-1 truncate flex items-center gap-1">
                        {s} <ArrowUpRight size={12} className="opacity-0 group-hover:opacity-100 transition" />
                      </p>
                    </button>
                  ))}
                </div>

                <div className="grid lg:grid-cols-2 gap-4">
                  <section className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                    <div className="flex justify-between items-center">
                      <h2 className="font-bold text-[16px] tracking-tight">Top Signal</h2>
                      <button onClick={() => go('signals')} className="text-[12px] font-bold text-sky-600 hover:text-sky-700 underline underline-offset-4">
                        All signals ({signalsLive.length}) →
                      </button>
                    </div>
                    {topSignal ? (
                      <div className="mt-4">
                        <SignalCard s={topSignal} onOpen={setOpenSignal} />
                      </div>
                    ) : (
                      <p className="text-[13px] text-zinc-500 mt-4 leading-relaxed">Neither system has published a confirmed setup yet.</p>
                    )}
                  </section>

                  <section className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                    <div className="flex justify-between items-center">
                      <h2 className="font-bold text-[16px] tracking-tight">Top Scanner</h2>
                      <button onClick={() => go('scanner')} className="text-[12px] font-bold text-sky-600 hover:text-sky-700 underline underline-offset-4">
                        Full scanner →
                      </button>
                    </div>
                    <div className="mt-4 space-y-2">
                      {topScanner.map(r => (
                        <button
                          key={r.symbol}
                          onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })}
                          className="w-full flex items-center justify-between gap-2 bg-[#FBF9F6] border border-[#EDE6D6] rounded-xl px-3.5 py-3 text-left hover:bg-white hover:border-[#C9A227]/40 transition"
                        >
                          <span className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="font-bold text-[13.5px] text-[#1A1815]">{r.symbol}</span>
                            <Badge tone={r.systems?.engine?.status === 'CONFIRMED' ? 'green' : r.systems?.engine?.status === 'TESTING' ? 'amber' : 'violet'}>
                              ENG {r.systems?.engine?.validatedStatus || r.systems?.engine?.status || 'WAIT'}
                            </Badge>
                            <Badge tone={r.systems?.gemini?.status === 'CONFIRMED' ? 'green' : r.systems?.gemini?.status === 'TESTING' ? 'amber' : 'gold'}>
                              GEM {r.systems?.gemini?.validatedStatus || r.systems?.gemini?.status || 'WAIT'}
                            </Badge>
                          </span>
                          <span className="flex items-center gap-2 shrink-0">
                            <span className="font-mono tabular text-[12px] text-zinc-500">{fmt(r.symbol, r.price ?? r.currentPrice)}</span>
                            <span className="font-mono tabular text-[12px] font-bold text-[#1A1815]">
                              {Math.max(Number(r.systems?.engine?.score20) || 0, Number(r.systems?.gemini?.score20) || 0)}/20
                            </span>
                            <ChevronRight size={14} className="text-zinc-400" />
                          </span>
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => handleSelect(selected)}
                      className="mt-4 w-full py-3 rounded-lg bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12.5px] font-bold shadow-[0_4px_16px_rgba(201,162,39,0.35)] hover:brightness-[1.03] transition"
                    >
                      Open Live Analysis — {selected.symbol} →
                    </button>
                  </section>
                </div>

                <section className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="font-bold text-[16px] tracking-tight">Quick Pick</h2>
                    <span className="text-[11px] text-zinc-400 font-medium">6 Monitored Instruments</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {displayRows.map(r => (
                      <button
                        key={r.symbol}
                        onClick={() => handleSelect({ symbol: r.symbol, price: r.price ?? r.currentPrice })}
                        className={`px-4 py-2.5 rounded-lg border text-[12.5px] font-bold transition ${
                          selected.symbol === r.symbol
                            ? 'bg-[#1A1815] text-white border-[#1A1815] shadow'
                            : 'bg-[#FBF9F6] border-[#EDE6D6] text-zinc-600 hover:border-[#C9A227]/50 hover:text-black'
                        }`}
                      >
                        {r.symbol} • <span className="font-mono tabular">{fmt(r.symbol, r.price ?? r.currentPrice)}</span>
                      </button>
                    ))}
                  </div>
                  {!scannerRows.length && (
                    <p className="text-[11px] text-[#A68A2E] mt-2">Scanner offline — showing all 6 instruments. Tap one to open Live anyway.</p>
                  )}
                </section>
              </>
            )}

            {page === 'news' && <NewsPage />}
            {page === 'ai-chat' && <AIChatPage initialContext={chatContext} symbol={selected.symbol} timeframe={tf} onContextConsumed={() => setChatContext(null)} />}
            {page === 'scanner' && (
              <>
                <div className="flex items-center justify-between">
                  <h1 className="font-bold text-[22px] tracking-tight">Market Scanner</h1>
                  <p className="text-[12px] text-zinc-500 hidden sm:block">Tap a row → Live Analysis</p>
                </div>
                <Scanner onSelect={handleSelect} selected={selected} />
              </>
            )}

            {page === 'live' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-wrap">
                    <div>
                      <h1 className="font-bold text-[22px] tracking-tight">Live Analysis — {selected.symbol}</h1>
                      <p className="font-mono text-[13px] text-zinc-500 mt-1 tabular">{fmt(selected.symbol, selected.price)}</p>
                    </div>
                    <div className="flex gap-1.5 flex-wrap">
                      {FALLBACK_SYMBOLS.map(sym => (
                        <button
                          key={sym}
                          onClick={() => {
                            const row = displayRows.find(r => r.symbol === sym);
                            selectMarket(sym, Number(row?.price ?? row?.currentPrice ?? 0));
                            setTf('4H');
                          }}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition ${
                            selected.symbol === sym
                              ? 'bg-[#1A1815] text-white border-[#1A1815]'
                              : 'bg-white text-zinc-500 border-[#EDE6D6] hover:text-black'
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-1 bg-white border border-[#EDE6D6] rounded-lg p-1 shadow-sm">
                    {['15m', '30m', '1H', '2H', '4H'].map(t => (
                      <button
                        key={t}
                        onClick={() => setTf(t)}
                        className={`px-4 py-1.5 text-[12px] font-bold rounded-md transition ${
                          t === tf ? 'bg-[#1A1815] text-white shadow' : 'text-zinc-500 hover:text-black'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid lg:grid-cols-[1fr_340px] gap-4">
                  <div className="min-w-0">
                    {!liveData && loading ? (
                      <div className="bg-white border border-[#EDE6D6] rounded-[16px] h-[360px] sm:h-[460px] flex items-center justify-center text-zinc-500 text-[13px] px-4 text-center">
                        Loading live candles from {selected.symbol}...
                      </div>
                    ) : (
                      <ChartPanel symbol={selected.symbol} tf={tf} onTfChange={setTf} analysis={liveData} />
                    )}

                    {(liveData?.contextualPlan || liveData?.systems?.gemini?.contextualPlan) && (() => { const plan = liveData.contextualPlan || liveData.systems.gemini.contextualPlan; return (
                      <section className="bg-white border border-[#DCCB9A] rounded-[16px] p-5 mt-4 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-[15px] tracking-tight">Gemini Contextual Trading Plan</h3><Badge tone="gold">CONDITIONAL SCENARIOS</Badge></div>
                        <p className="text-[12px] text-zinc-600 mt-2 leading-relaxed">{plan.marketOutlook || 'Gemini is evaluating conditional paths from the observed market structure and reaction zones.'}</p>
                        <p className="text-[11px] text-zinc-500 mt-2">Preferred path: <strong className="text-[#1A1815]">{plan.preferredScenario || 'WAIT'}</strong>. Scenario probabilities are model estimates for the stated conditional path, not backtested win rates or confirmed-entry probabilities.</p>
                        <div className="grid md:grid-cols-2 gap-3 mt-3">{(plan.scenarios || []).map((sc, i) => <div key={`${sc.side}-${i}`} className="rounded-xl border border-[#EDE6D6] bg-[#FBF9F6] p-3"><div className="flex justify-between gap-2"><strong className={sc.side === 'BUY' ? 'text-emerald-700' : 'text-rose-700'}>{sc.side} SCENARIO</strong><Badge tone={sc.side === 'BUY' ? 'green' : 'red'}>{sc.state || 'WATCHING'}</Badge></div><div className="text-[12px] font-semibold mt-2">Estimated conditional probability: {Number.isFinite(Number(sc.probability)) ? `${sc.probability}%` : 'Not estimated'}</div><p className="text-[12px] text-zinc-600 mt-1 leading-relaxed">{sc.thesis}</p>{sc.zone && <p className="text-[11px] mt-2">Primary 4H reaction zone: <strong>{sc.zone.low ?? '—'} – {sc.zone.high ?? '—'}</strong></p>}<p className="text-[12px] mt-2"><strong>Expected path:</strong> {sc.expectedPath || '—'}</p><div className="mt-2"><strong className="text-[11px] uppercase tracking-wide text-zinc-500">Entry conditions</strong><ul className="list-disc pl-4 mt-1 space-y-1 text-[12px] text-zinc-700">{(sc.activationConditions || []).map((x,j)=><li key={j}>{x}</li>)}</ul></div><div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">{[['Entry',sc.entryPlan?.entry],['SL',sc.entryPlan?.sl],['TP1',sc.entryPlan?.tp1],['TP2',sc.entryPlan?.tp2],['R:R',sc.entryPlan?.rr]].map(([k,v])=><div key={k} className="rounded-md bg-white border border-[#EDE6D6] p-2">{k}: <strong>{v ?? 'Pending trigger'}</strong></div>)}</div><p className="text-[11px] text-rose-700 mt-2"><strong>Invalidation:</strong> {sc.invalidation || 'Not specified'}</p>{sc.risksAgainst?.length > 0 && <p className="text-[11px] text-zinc-500 mt-1"><strong>Risks:</strong> {sc.risksAgainst.join('; ')}</p>}</div>)}</div>
                        {(plan.breakoutContingencies || []).length > 0 && <div className="mt-4 border-t border-[#EDE6D6] pt-3"><h4 className="font-bold text-[12px]">4H Breakout / Zone-Break Contingencies</h4><div className="grid md:grid-cols-2 gap-2 mt-2">{plan.breakoutContingencies.map((b,i)=><div key={i} className="rounded-lg bg-[#FBF9F6] border border-[#EDE6D6] p-3 text-[12px]"><strong>{b.breakDirection} {b.breakLevel ?? '4H zone boundary'} · {b.zoneTimeframe || '4H'}</strong><p className="text-zinc-600 mt-1">{b.breakAcceptance}</p><p className="mt-2"><strong>Action:</strong> {b.action || 'WAIT_FOR_REANALYSIS'}</p><p className="text-zinc-600 mt-1">{b.retestScenario}</p></div>)}</div></div>}
                        <p className="text-[10.5px] text-zinc-400 mt-3">Planning only. These conditional scenarios do not confirm trades or restrict Gemini's independent confirmation pathway.</p>
                      </section>
                    ); })()}

                    {liveData?.reactionZones?.length > 0 && (
                      <details className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 mt-4 group shadow-sm" open>
                        <summary className="flex justify-between items-center cursor-pointer list-none">
                          <span className="font-bold text-[15px] tracking-tight">Reaction Zones — Live</span>
                          {liveData?.alertType && liveData.alertType !== 'NO ALERT' && (
                            <Badge tone={liveData.alertType.includes('BULLISH') || liveData.alertType === 'BUY SIGNAL' ? 'green' : 'amber'}>
                              {liveData.alertType}
                            </Badge>
                          )}
                        </summary>
                        {liveData?.alertReason && <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">{liveData.alertReason}</p>}
                        <p className="text-[10.5px] text-zinc-400 mt-2">
                          Zone location is not a trade signal. Wait for directional price-action confirmation and a valid risk/reward setup.
                        </p>
                        <div className="mt-3 rounded-lg border border-[#EDE6D6] bg-[#FBF9F6] px-3 py-2.5">
                          <p className="text-[10px] font-bold tracking-wider text-zinc-500">ZONE CONFIRMATION SEQUENCE</p>
                          <p className="text-[11px] text-zinc-700 mt-1 leading-relaxed">
                            30M is the primary rejection check. If no valid completed rejection candle forms, Gemini escalates to 1H, then 2H. 15M is excluded to reduce false rejection triggers. A zone touch alone never confirms a trade.
                          </p>
                        </div>
                        <div className="mt-3 space-y-2">
                          {liveData.reactionZones.map(z => (
                            <div
                              key={z.id}
                              className={`flex justify-between gap-3 border rounded-xl p-3.5 text-[12px] ${
                                liveData.activeZone?.id === z.id ? 'border-[#C9A227]/60 bg-[#FEF9E7]' : 'border-[#EDE6D6] bg-[#FBF9F6]'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-[#1A1815] truncate">
                                  {z.name} <span className="text-zinc-400 font-normal">• {z.timeframe}</span>
                                </p>
                                <p className="text-zinc-500 mt-0.5 truncate">{z.whyItMatters}</p>
                                <p className="text-[11px] text-zinc-400 mt-0.5">
                                  Touches: {z.touches ?? 0} • {z.freshness || 'Freshness unknown'} • Edge distance: {fmt(selected.symbol, z.distanceToPrice)}
                                  {z.distanceATR != null ? ` (${z.distanceATR} ATR)` : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <Badge tone={z.direction === 'Bullish' ? 'green' : z.direction === 'Bearish' ? 'red' : 'gray'}>{z.status}</Badge>
                                <p className="font-mono tabular mt-1.5 text-[#1A1815]">
                                  {fmt(selected.symbol, z.low)} — {fmt(selected.symbol, z.high)}
                                </p>
                                <p className="text-[11px] text-zinc-400">
                                  {z.quality || (z.qualityScore != null ? `Zone quality ${z.qualityScore}/12` : 'Quality not scored')} • Mid {fmt(selected.symbol, z.midpoint)}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>

                  <div className="space-y-4">
                    <div className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-sm">
                      <h3 className="font-bold text-[15px] tracking-tight">
                        Multi-Timeframe {isGeminiMTF && <span className="text-[11px] text-violet-600 font-bold">• Gemini Vision</span>}
                      </h3>
                      <div className="mt-4 space-y-2.5">
                        {mtfData ? (
                          Object.entries(mtfData).map(([tfName, r]) => (
                            <div key={tfName} className="border border-[#EDE6D6] rounded-xl p-3.5 bg-[#FBF9F6]">
                              <div className="flex justify-between items-center">
                                <span className="font-bold text-[13px] text-[#1A1815]">{tfName}</span>
                                <Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>
                                  {r.direction || '—'}
                                </Badge>
                              </div>
                              <p className="text-[12px] text-zinc-500 mt-1.5">
                                {r.trend || '—'} • {r.structure || '—'}
                              </p>
                              {r.note ? (
                                <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{r.note}</p>
                              ) : (
                                <p className="text-[11px] text-zinc-400 mt-1 tabular">
                                  {isGeminiMTF ? 'Gemini — from chart' : `Engine hint — Score: ${r.score ?? 0}/20`}
                                </p>
                              )}
                            </div>
                          ))
                        ) : (
                          <p className="text-[12px] text-zinc-500 mt-3">Gemini is reading the chart...</p>
                        )}
                      </div>
                    </div>

                    <div className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-sm">
                      <h3 className="font-bold text-[15px] tracking-tight">Support / Resistance — Independent Systems</h3>
                      {isLegit && liveData?.htfSRBlocked && (
                        <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-[12px] text-rose-700 font-medium">
                          ⛔ {liveData.srWarning || 'HTF SR blocks TP - DO NOT TAKE'}
                        </div>
                      )}
                      {isLegit && liveData?.srConfluence?.atSR && (
                        <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[12px] text-emerald-700 font-medium">
                          ★ SR + OB Confluence: {liveData.srConfluence.type} {fmt(selected.symbol, liveData.srConfluence.zone?.price)} ({liveData.srConfluence.touches}x {liveData.srConfluence.strength})
                        </div>
                      )}
                      <div className="mt-4 space-y-3">
                        <section className="rounded-xl border border-violet-200 bg-violet-50/40 p-3">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="text-[12px] font-extrabold text-violet-800">SMC Engine S/R</h4>
                            <span className="text-[10px] font-bold text-violet-600">ENGINE-CALCULATED</span>
                          </div>
                          {uniqueEngineSR.length ? (
                            uniqueEngineSR.map((z, i) => (
                              <div key={`e-${z.tf || 'sr'}-${z.type}-${z.price}-${i}`} className="flex justify-between gap-2 py-1.5 border-t border-violet-100 text-[12px]">
                                <span className={z.type === 'RESISTANCE' ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold'}>
                                  {z.tf || '1H'} {z.type || 'LEVEL'} <span className="text-zinc-400 font-normal">{z.status || 'ACTIVE'}</span>
                                </span>
                                <span className="font-mono tabular text-zinc-700 text-right">
                                  {fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || '—'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <p className="text-[11px] text-zinc-500">No Engine S/R levels returned for this symbol/timeframe.</p>
                          )}
                        </section>

                        <section className="rounded-xl border border-fuchsia-200 bg-fuchsia-50/40 p-3">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="text-[12px] font-extrabold text-fuchsia-800">Gemini S/R</h4>
                            <span className="text-[10px] font-bold text-fuchsia-600">GEMINI-IDENTIFIED</span>
                          </div>
                          {isGeminiSR ? (
                            srData.map((z, i) => (
                              <div key={`g-${i}`} className="flex justify-between gap-2 py-1.5 border-t border-fuchsia-100 text-[12px]">
                                <span className={z.type === 'RESISTANCE' ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold'}>
                                  {z.tf || ''} {z.type}
                                </span>
                                <span className="font-mono tabular text-zinc-700 text-right">
                                  {fmt(selected.symbol, z.price)} • {z.touches || 0}x • {z.strength || '—'}
                                </span>
                              </div>
                            ))
                          ) : (
                            <p className="text-[11px] text-zinc-500">Gemini S/R is unavailable for this analysis.</p>
                          )}
                        </section>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid lg:grid-cols-[1fr_1.15fr] gap-4 items-start">
                  <div className="space-y-3 min-w-0">
                    {liveData && <QualityScore result={liveData} onRefresh={refreshLiveAnalysis} refreshing={analysisRefreshing} refreshError={analysisRefreshError} />}
                    {showTesting && (
                      <div className="bg-[#FEF9E7] border border-[#F3D97A]/60 rounded-xl p-4 text-[12px] text-[#8A6D1B] font-medium">
                        Gemini's independent result: {liveData.status}. The SMC engine is evaluated separately in the comparison panels.
                      </div>
                    )}
                    <div className="flex gap-2 p-3.5 bg-sky-50 border border-sky-200 rounded-xl text-[11.5px] text-sky-800 leading-relaxed">
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <span>The SMC Engine and Gemini are separate traders. Neither receives the other's proposed direction or trade levels.</span>
                    </div>
                  </div>

                  <div className="grid md:grid-cols-2 gap-4 items-start">
                    <div className="bg-white border border-violet-200 rounded-[16px] p-5 h-fit shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-[15px] tracking-tight">SMC Engine Breakdown</h3>
                        <span className="text-[9px] font-extrabold tracking-wider text-violet-700 bg-violet-50 px-2 py-1 rounded-full">DETERMINISTIC</span>
                      </div>
                      {engineSMC ? (
                        engineSMCGroups.map(group => (
                          <div key={group.title} className="mt-5">
                            <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold">{group.title}</p>
                            <div className="mt-2.5 space-y-2">
                              {group.items.map(i => (
                                <div key={i.label} className="flex items-center gap-2 text-[12px]">
                                  {i.ok ? <Check size={14} className="text-emerald-600 shrink-0" /> : <X size={14} className="text-zinc-300 shrink-0" />}
                                  <span className={i.ok ? 'text-zinc-700' : 'text-zinc-400'}>{i.label}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-[12px] text-zinc-500 mt-3">Engine SMC evidence is not available for this analysis yet.</p>
                      )}
                      <p className="mt-4 text-[10px] text-zinc-400">
                        Calculated from the SMC Engine's own candle, structure, liquidity and zone analysis. No Gemini interpretation is used.
                      </p>
                    </div>

                    <div className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 h-fit shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-[15px] tracking-tight">Gemini SMC Breakdown</h3>
                        <span className="text-[9px] font-extrabold tracking-wider text-[#8A6D1B] bg-[#FEF9E7] px-2 py-1 rounded-full">VISION AI</span>
                      </div>
                      {isGeminiSMC ? (
                        smcData.map(group => (
                          <div key={group.title} className="mt-5">
                            <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold">{group.title}</p>
                            <div className="mt-2.5 space-y-2">
                              {(group.items || []).map(i => (
                                <div key={i.label} className="flex items-center gap-2 text-[12px]">
                                  {i.ok ? <Check size={14} className="text-emerald-600 shrink-0" /> : <X size={14} className="text-zinc-300 shrink-0" />}
                                  <span className={i.ok ? 'text-zinc-700' : 'text-zinc-400'}>{i.label}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      ) : (
                        <p className="text-[12px] text-zinc-500 mt-3">Gemini has not returned its independent SMC breakdown yet.</p>
                      )}
                    </div>
                  </div>
                </div>

                <details className="bg-white border border-[#EDE6D6] rounded-[16px] p-5 shadow-sm">
                  <summary className="cursor-pointer font-bold text-[15px] tracking-tight list-none flex justify-between">
                    Independent Systems — SMC Engine vs Gemini <span className="text-[12px] font-sans font-medium text-zinc-400">Tap to expand ↓</span>
                  </summary>
                  <div className="mt-4">
                    <QualityScoreList
                      items={displayRows}
                      selected={selected.symbol}
                      onSelect={(symbol) => {
                        const row = displayRows.find(r => r.symbol === symbol);
                        handleSelect({ symbol, price: row?.price ?? row?.currentPrice ?? 0 });
                      }}
                    />
                  </div>
                </details>
              </>
            )}

            {page === 'signals' && (
              <>
                <div className="flex flex-wrap justify-between gap-2 items-center">
                  <h1 className="font-bold text-[22px] tracking-tight">Independent System Signals</h1>
                  <p className="text-[12px] text-zinc-500">Independent Gemini and SMC Engine signals, full 12-section reports, and advisory confluence.</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex gap-1.5 flex-wrap">
                    {[
                      { key: 'LIVE', label: `Live • ${signalsLive.length}` },
                      { key: 'PREVIOUSLY_CONFIRMED', label: `Previously Confirmed • ${signalsPrev.length}` },
                      { key: 'PREVIOUSLY_INVALIDATED', label: `Previously Invalidated • ${signalsInv.length}` },
                    ].map(t => (
                      <button
                        key={t.key}
                        onClick={() => setSignalsTab(t.key)}
                        className={`px-3.5 py-2 text-[12px] font-bold rounded-lg border whitespace-nowrap transition ${
                          signalsTab === t.key ? 'bg-[#1A1815] text-white border-[#1A1815] shadow' : 'bg-white text-zinc-500 border-[#EDE6D6] hover:text-black'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 bg-white border border-[#EDE6D6] rounded-lg p-1 shadow-sm">
                    {[
                      { key: 'ALL', label: 'All Systems' },
                      { key: 'ENGINE', label: 'SMC Engine' },
                      { key: 'GEMINI', label: 'Gemini' },
                    ].map(f => (
                      <button
                        key={f.key}
                        onClick={() => setOriginFilter(f.key)}
                        className={`px-3 py-1.5 text-[11.5px] font-bold rounded-md transition ${
                          originFilter === f.key ? 'bg-[#1A1815] text-white' : 'text-zinc-500 hover:text-black'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[11px] text-zinc-400">
                  {signalsTab === 'PREVIOUSLY_CONFIRMED'
                    ? 'TP1_HIT only — TP1 closed, tracking TP2.'
                    : signalsTab === 'LIVE'
                    ? 'Live CONFIRMED and TESTING results from either independent system.'
                    : 'SL hit / TP2 hit / Expired. History only.'}
                </p>

                {!signals.length ? (
                  <div className="bg-white border border-[#EDE6D6] rounded-[16px] p-8 text-center shadow-sm">
                    <p className="font-bold text-[16px] tracking-tight">
                      {signalsTab === 'PREVIOUSLY_CONFIRMED'
                        ? 'No TP1_HIT yet.'
                        : signalsTab === 'LIVE'
                        ? 'No Live setups matching this filter.'
                        : 'No Previously Invalidated yet.'}
                    </p>
                    <p className="text-[12px] text-zinc-500 mt-2 leading-relaxed">
                      {liveData?.reason || 'Both systems scan the same raw market candles independently. One system does not approve the other.'}
                    </p>
                    {liveData?.reasoningFor && <p className="text-[12px] mt-2 leading-relaxed text-[#A68A2E] font-medium">{liveData.reasoningFor}</p>}
                    {liveData?.reasoningAgainst && <p className="text-[12px] mt-1 leading-relaxed text-rose-700/80">Against: {liveData.reasoningAgainst}</p>}
                    {liveData?.missingConditions?.length > 0 && (
                      <div className="max-w-[560px] mx-auto text-left mt-4">
                        <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold text-center">Missing for Confirmed</p>
                        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-zinc-700">
                          {liveData.missingConditions.map((m, i) => (
                            <li key={i} className="flex gap-2">
                              <span className="text-zinc-400">•</span>
                              <span>{m}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="text-[11px] text-zinc-400 mt-4 tabular">
                      Status: {liveData?.status} • Score: {scoreLabel(liveData)} • Decision: {liveData?.finalDecision || '—'} • Source: {liveData?.source || '—'}
                    </p>
                  </div>
                ) : signalsTab === 'LIVE' ? (
                  <div className="space-y-3">
                    {signals.map(s => {
                      const st = String(s.validatedStatus || s.status || '').toUpperCase();
                      const isTest = st === 'TESTING';
                      if (isTest) {
                        return (
                          <div key={`${s.signalOrigin}-${s.symbol}-${s.entry}-${st}`} className="bg-white border border-[#EDE6D6] rounded-[14px] p-5">
                            <div className="flex flex-wrap gap-2 items-center">
                              <span className="font-bold">{s.symbol}</span>
                              <Badge tone={s.signalOrigin === 'ENGINE' ? 'violet' : 'gold'}>{s.signalOrigin === 'ENGINE' ? 'SMC ENGINE' : 'GEMINI'}</Badge>
                              <Badge tone="amber">TESTING — idea only</Badge>
                              <Badge tone="gray">{scoreLabel(s)}</Badge>
                              {s.confluence?.classification && <Badge tone={s.confluence.classification === 'HIGH CONFLUENCE' ? 'green' : 'sky'}>{s.confluence.classification}</Badge>}
                            </div>
                            <p className="text-[13px] text-zinc-600 mt-3 leading-relaxed">{s.aiExplanation || s.explanation || 'Watching its own validation conditions.'}</p>
                            {s.confluence?.note && <p className="text-[11px] text-zinc-500 mt-2">{s.confluence.note}</p>}
                            <div className="flex flex-wrap gap-3 mt-3">
                              <button onClick={() => setOpenSignal(s)} className="text-[12px] font-bold text-violet-600 underline underline-offset-4">Inspect full analysis →</button>
                              <button
                                onClick={() => handleSelect({ symbol: s.symbol, price: s.price ?? s.currentPrice })}
                                className="text-[12px] font-bold text-sky-600 underline underline-offset-4"
                              >Open in Live Analysis →</button>
                            </div>
                          </div>
                        );
                      }
                      return <SignalCard key={`${s.signalOrigin}-${s.symbol}-${s.entry}-${st}`} s={s} onOpen={setOpenSignal} />;
                    })}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {signals.map(s => (
                      <SignalCard key={`${s.signalOrigin}-${s.symbol}-${s.entry}-${s.isPending ? 'pending' : s.validatedStatus || s.status}`} s={s} onOpen={setOpenSignal} />
                    ))}
                  </div>
                )}
              </>
            )}

            {page === 'tracker' && <TradeTracker onAskAI={askAboutTrade} />}
            {page === 'history' && <HistoryPage />}
            {page === 'settings' && <SettingsPage />}
            {page === 'analytics' && <Analytics />}
            {page === 'dual-lab' && <DualSystemDashboard />}
            {page === 'backtest' && <BacktestPage />}

            <p className="text-center text-[11px] text-zinc-400 pb-4">SMC V7 • Independent Engine + Gemini • Paper-analysis mode</p>
          </main>
        </div>
      </div>

      <nav className="smc-mobile-nav fixed bottom-0 left-0 right-0 z-40 lg:hidden px-2 py-2 flex justify-around">
        {[
          { id: 'overview', label: 'Home', icon: LayoutDashboard },
          { id: 'scanner', label: 'Scan', icon: ScanSearch },
          { id: 'live', label: 'Market', icon: CandlestickChart },
          { id: 'signals', label: 'Signals', icon: Zap },
        ].map(n => {
          const Icon = n.icon;
          const active = page === n.id;
          return (
            <button
              key={n.id}
              onClick={() => go(n.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[10px] font-bold ${
                active ? 'text-[#1A1815] bg-[#FEF9E7]' : 'text-zinc-400'
              }`}
            >
              <Icon size={19} />
              {n.label}
            </button>
          );
        })}
        <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-lg text-[10px] font-bold text-zinc-400">
          <Menu size={20} />
          More
        </button>
      </nav>

      {openSignal && (
        <>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50" onClick={() => setOpenSignal(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${openSignal.symbol} Signal Details`}
            className="fixed inset-x-3 top-[5vh] bottom-[5vh] sm:left-1/2 sm:-translate-x-1/2 sm:w-[640px] bg-white border border-[#EDE6D6] z-50 rounded-[16px] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
            <div className="flex justify-between items-center p-4 border-b border-[#F3EEE2]">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-[16px] text-[#1A1815]">{openSignal.symbol}</span>
                <Badge tone={signalSide(openSignal) === 'LONG' ? 'green' : signalSide(openSignal) === 'SHORT' ? 'red' : 'gray'}>
                  {signalSide(openSignal) === 'LONG' ? 'LONG' : signalSide(openSignal) === 'SHORT' ? 'SHORT' : '—'}
                </Badge>
                <Badge tone={openSignal.signalOrigin === 'ENGINE' ? 'violet' : 'gold'}>
                  {openSignal.signalOrigin === 'ENGINE' ? 'SMC ENGINE' : 'GEMINI'}
                </Badge>
                <Badge tone={isPendingStatus(openSignal) ? 'amber' : 'green'}>
                  {isPendingStatus(openSignal)
                    ? `⏳ ${String(openSignal.validatedStatus || openSignal.status).replace('PENDING_', 'PENDING ')}`
                    : (openSignal.validatedStatus || openSignal.status)}
                </Badge>
              </div>
              <button onClick={() => setOpenSignal(null)} aria-label="Close modal" className="p-2 rounded-lg hover:bg-[#FBF9F6] text-zinc-400">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 break-words">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                {[
                  ['Entry', fmt(openSignal.symbol, openSignal.entry)],
                  ['SL', fmt(openSignal.symbol, openSignal.sl)],
                  ['TP1 / TP2', `${fmt(openSignal.symbol, openSignal.tp1)} / ${fmt(openSignal.symbol, openSignal.tp2)}`],
                  ['R:R • Score', `${openSignal.rr ?? '—'}R • ${scoreLabel(openSignal)}`],
                ].map(([l, v]) => (
                  <div key={l} className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-lg px-3 py-3">
                    <p className="text-zinc-400 text-[10px] uppercase tracking-wider font-bold">{l}</p>
                    <p className="font-mono font-bold tabular text-[#1A1815] mt-1">{v}</p>
                  </div>
                ))}
              </div>
              <SignalDeskConfluence confluence={openSignal.confluence} engineReport={openSignal.engineReport} geminiReport={openSignal.geminiReport} />
              <div className="rounded-xl border border-[#EDE6D6] p-3.5 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <h3 className="font-extrabold text-[12px] uppercase tracking-wider text-[#1A1815]">{openSignal.signalOrigin === 'ENGINE' ? 'SMC Engine' : 'Gemini'} — 12-section analysis</h3>
                  <Badge tone={openSignal.signalOrigin === 'ENGINE' ? 'violet' : 'gold'}>{openSignal.analyticalReport?.version || 'STRUCTURED REPORT'}</Badge>
                </div>
                <AnalystFramework report={openSignal.analyticalReport} origin={openSignal.signalOrigin === 'ENGINE' ? 'SMC Engine' : 'Gemini'} />
              </div>
              <details className="rounded-xl border border-[#EDE6D6] p-3.5">
                <summary className="cursor-pointer text-[12px] font-bold text-zinc-600">View the other analyst's independent report</summary>
                <div className="mt-3"><AnalystFramework report={openSignal.signalOrigin === 'ENGINE' ? openSignal.geminiReport : openSignal.engineReport} origin={openSignal.signalOrigin === 'ENGINE' ? 'Gemini' : 'SMC Engine'} /></div>
              </details>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words text-zinc-700">
                {openSignal.aiExplanation || openSignal.explanation || openSignal.reason}
              </p>
              {openSignal.reasoningFor && (
                <p className="text-[12px] text-emerald-700">
                  <b>For:</b> <span className="text-zinc-600">{openSignal.reasoningFor}</span>
                </p>
              )}
              {openSignal.reasoningAgainst && (
                <p className="text-[12px] text-rose-700">
                  <b>Against:</b> <span className="text-zinc-600">{openSignal.reasoningAgainst}</span>
                </p>
              )}
              {openSignal.invalidation && (
                <p className="text-[12px] text-zinc-500">
                  <b>Invalidation:</b> {openSignal.invalidation}
                </p>
              )}
              {openSignal.finalDecision && (
                <p className="text-[12px] font-bold text-[#1A1815]">
                  Final Decision: {openSignal.finalDecision} • Model: {openSignal.entryModel || '—'}
                </p>
              )}
              {openSignal.activeZone && (
                <p className="text-[12px] text-zinc-500">
                  <b>Zone:</b> {openSignal.activeZone.name} ({openSignal.activeZone.id}) • {openSignal.signalType || ''}
                </p>
              )}
              <p className="text-[11px] text-zinc-400">Analysis only, not a recommendation.</p>
              <button
                onClick={() => askAboutSignal(openSignal)}
                className="w-full py-3 rounded-lg border border-[var(--smc-border)] text-[var(--smc-text)] text-[12.5px] font-bold hover:border-[var(--smc-accent)]"
              >
                Ask AI about this analysis ↗
              </button>
              <button
                onClick={() => {
                  selectMarket(openSignal.symbol, openSignal.entry);
                  setOpenSignal(null);
                  setPage('live', openSignal.symbol);
                }}
                className="w-full py-3 rounded-lg bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12.5px] font-bold shadow"
              >
                Open in Live Analysis →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
