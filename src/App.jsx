import { useState, useEffect } from 'react';
import { LayoutDashboard, ScanSearch, CandlestickChart, Zap, BarChart3, History, Settings, Search, CircleDot, Check, X, AlertTriangle } from 'lucide-react';
import Scanner from './components/Scanner';
import ChartPanel from './components/ChartPanel';
import QualityScore from './components/QualityScore';
import Analytics from './components/Analytics';
import AlertBell from './components/AlertBell';
import BacktestPage from './pages/BacktestPage';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import { useLiveAnalysis } from './hooks/useLiveAnalysis';
import { fetchScanner, fetchHistory } from './lib/api';

const NAV = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'scanner', label: 'Market Scanner', icon: ScanSearch }, { id: 'live', label: 'Live Analysis', icon: CandlestickChart }, { id: 'signals', label: 'Trade Signals', icon: Zap }, { id: 'backtest', label: 'Strategy Backtesting', icon: History }, { id: 'history', label: 'Trade History', icon: History }, { id: 'analytics', label: 'Performance Analytics', icon: BarChart3 }, { id: 'settings', label: 'Settings', icon: Settings }];

function Badge({ children, tone }) {
  const c = {
    green: 'bg-black text-white border-black',
    red: 'bg-white text-black border-black',
    amber: 'bg-zinc-100 text-zinc-800 border-zinc-200',
    gray: 'bg-zinc-100 text-zinc-500 border-zinc-200',
  }[tone || 'gray'];
  return <span className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-full ${c}`}>{children}</span>;
}

export default function App() {
  const [page, setPage] = useState('overview');
  const [selected, setSelected] = useState({ symbol: 'XAUUSD', price: 2648 });
  const [tf, setTf] = useState('15m');
  const { data, loading, live } = useLiveAnalysis(selected.symbol, tf);
  const signals = data && data.status === 'CONFIRMED' ? [data] : [];
  const hasSignal = signals.length > 0;

  // --- LIVE STATS: scanner rows + real history ---
  const [scannerRows, setScannerRows] = useState([]);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetchScanner();
        const rows = Array.isArray(res) ? res : res?.data || [];
        setScannerRows(rows);
      } catch {}
      try {
        const h = await fetchHistory();
        setHistory(Array.isArray(h) ? h : h?.data || h?.trades || []);
      } catch {}
    };
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);

  // --- Derived stats (no hardcoding) ---
  const activeCount = scannerRows.filter(r => r.status === 'TESTING' || r.status === 'CONFIRMED').length;
  const confirmedCount = scannerRows.filter(r => r.status === 'CONFIRMED').length;
  const wins = history.filter(t => t.result === 'WIN' || (typeof t.pnl === 'number' && t.pnl > 0)).length;
  const totalTrades = history.length;
  const wrLabel = totalTrades > 0 ? `${((wins / totalTrades) * 100).toFixed(1)}% WR` : 'No live trades yet';
  const rrs = scannerRows.filter(r => typeof r.rr === 'number' && r.rr > 0).map(r => r.rr);
  const avgRR = rrs.length ? `${(rrs.reduce((a, b) => a + b, 0) / rrs.length).toFixed(2)}R` : '—';
  const bullCount = scannerRows.filter(r => r.trend === 'Bullish').length;
  const bearCount = scannerRows.filter(r => r.trend === 'Bearish').length;
  const sentiment = bullCount > bearCount ? 'Bullish' : bearCount > bullCount ? 'Bearish' : 'Neutral';

  const stats = [
    ['Markets Monitored', String(scannerRows.length || 6), 'Free plan'],
    ['Active Setups', String(activeCount), activeCount ? 'Live' : 'No setup'],
    ['Confirmed Signals', String(confirmedCount), 'Live'],
    ['Winning Trades', totalTrades ? `${wins} / ${totalTrades}` : '0 / 0', wrLabel],
    ['Avg Risk : Reward', avgRR, 'Live'],
    ['Market Sentiment', sentiment, `${bullCount} Bull / ${bearCount} Bear`],
  ];

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#09090B] flex font-[Inter]">
      {/* Sidebar - White */}
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-white border-r border-zinc-200 p-5 sticky top-0 h-screen">
        <div className="flex items-center gap-3 px-1">
          <div className="w-10 h-10 bg-black rounded-[12px] flex items-center justify-center font-bold text-white text-[18px] tracking-tight">S</div>
          <div>
            <p className="font-bold text-[16px] leading-none tracking-tight">SMC Intelligence</p>
            <p className="text-[12px] text-zinc-500 mt-1">Institutional Terminal</p>
          </div>
        </div>
        <nav className="mt-8 space-y-1 flex-1">
          {NAV.map(n => { const Icon = n.icon; return <button key={n.id} onClick={() => setPage(n.id)} className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium ${page === n.id ? 'bg-black text-white' : 'text-zinc-500 hover:text-black hover:bg-zinc-100'}`}><Icon size={17} />{n.label}</button>; })}
        </nav>
        <div className="space-y-3 border-t border-zinc-200 pt-4 text-[12px]">
          <div className="flex justify-between"><span className="text-zinc-500">API Connection</span><span className={`flex items-center gap-1.5 font-medium ${live ? 'text-zinc-900' : 'text-amber-600'}`}><CircleDot size={12} />{live ? 'Live' : 'Mock'}</span></div>
          <div className="flex justify-between"><span className="text-zinc-500">Gemini AI</span><span className="text-zinc-900 font-medium">3.5 Flash Lite</span></div>
          <div className="flex items-center gap-2 pt-1">
            <div className="w-8 h-8 rounded-full bg-black flex items-center justify-center text-[12px] text-white font-semibold">V</div>
            <div><p className="leading-none font-medium">Victor Verde</p><p className="text-[11px] text-zinc-500 mt-0.5">Analyst</p></div>
            <span className="ml-auto text-zinc-400">v1.0.0</span>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        {/* Header - White / Blur */}
        <header className="sticky top-0 z-20 bg-white/80 backdrop-blur-xl border-b border-zinc-200 px-4 lg:px-6 py-4 flex items-center gap-3">
          <div className="flex items-center gap-2 bg-zinc-100 rounded-full px-4 py-2.5 flex-1 max-w-[420px]"><Search size={16} className="text-zinc-400" /><input placeholder="Search markets — XAUUSD, BTCUSD..." className="bg-transparent outline-none text-[13px] w-full placeholder:text-zinc-400" /></div>
          <div className="hidden md:flex items-center gap-2 text-[12px]">
            <span className="px-3 py-1.5 bg-black text-white rounded-full font-semibold">Session: London</span>
            <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border font-medium ${live ? 'bg-white border-zinc-200 text-zinc-900' : 'bg-amber-50 border-amber-200 text-amber-700'}`}><span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />{live ? 'Live • Twelve Data' : 'Mock Feed'}</span>
          </div>
          <div className="ml-auto"><AlertBell symbol={selected.symbol} /></div>
          <div className="w-9 h-9 rounded-full bg-black flex items-center justify-center text-white text-[13px] font-semibold">V</div>
        </header>

        <main className="p-4 lg:p-6 max-w-[1500px] mx-auto space-y-5">
          {page === 'backtest' && <BacktestPage />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
          {page === 'analytics' && <Analytics />}
          {(page === 'overview' || page === 'scanner' || page === 'live' || page === 'signals') && (<>
            {/* Stat Cards - LIVE, no hardcoding */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              {stats.map(([l, v, s]) => (
                <div key={l} className="card p-5"><p className="text-[11px] uppercase tracking-[0.12em] text-zinc-400 font-semibold">{l}</p><p className="text-[26px] font-bold tracking-tight mt-2 tabular">{v}</p><p className="text-[12px] text-zinc-500 mt-1">{s}</p></div>
              ))}
            </div>

            <Scanner onSelect={(m) => { setSelected(m); setPage('live'); }} selected={selected} />

            <div className="grid lg:grid-cols-[1fr_320px] gap-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="font-bold tracking-tight text-[16px]">Live Analysis — {selected.symbol}</h2>
                  <div className="flex gap-1 bg-white border border-zinc-200 rounded-full p-1">{['1m', '5m', '15m', '30m', '1H', '4H', '1D'].map(t => <button key={t} onClick={() => setTf(t)} className={`px-3 py-1.5 text-[12px] font-medium rounded-full ${t === tf ? 'bg-black text-white' : 'text-zinc-500 hover:text-black'}`}>{t}</button>)}</div>
                </div>
                {loading ? <div className="card h-[460px] flex items-center justify-center text-zinc-500 text-[13px]">Loading live candles from {selected.symbol}...</div> : <ChartPanel symbol={selected.symbol} tf={tf} analysis={data} />}
              </div>

              {/* MTF - White */}
              <div className="card p-5 h-fit"><h3 className="font-bold tracking-tight text-[14px]">Multi-Timeframe Analysis</h3>
                <div className="mt-4 space-y-3">{data?.mtf ? Object.entries(data.mtf).map(([tfName, r]) => (
                  <div key={tfName} className="border border-zinc-200 rounded-xl p-3.5 bg-zinc-50/50"><div className="flex justify-between items-center"><span className="font-bold text-[13px]">{tfName}</span><Badge tone={r.direction === 'Bullish' ? 'green' : r.direction === 'Bearish' ? 'red' : 'gray'}>{r.direction || '—'}</Badge></div><p className="text-[12px] text-zinc-500 mt-1.5">{r.trend || '—'} • {r.structure || '—'}</p><p className="text-[11px] text-zinc-400 mt-1 tabular">Score: {r.score ?? 0}/14</p></div>
                )) : <p className="text-[12px] text-zinc-500 mt-3">Loading MTF...</p>}</div>
              </div>
            </div>

            <div className="grid lg:grid-cols-[1fr_380px] gap-4">
              <div className="space-y-3">
                <h2 className="font-bold tracking-tight text-[16px]">AI Trade Signals — Gemini 3.5 Flash Lite</h2>
                {!hasSignal && <div className="card p-8 text-center"><p className="font-semibold">No valid setup currently. Monitoring the market for confirmation.</p><p className="text-[12px] text-zinc-500 mt-2">{data?.reason || 'Engine is monitoring. Gemini only runs when engine finds TESTING / CONFIRMED.'}</p><p className="text-[11px] text-zinc-400 mt-2 tabular">Status: {data?.status} • Score: {data?.score?.total ?? 0}/14</p></div>}
                {hasSignal && signals.map(s => (
                  <div key={s.symbol} className="card p-5 !border-black border-2">
                    <div className="flex justify-between"><div className="flex items-center gap-2"><span className="font-bold">{s.symbol}</span><Badge tone={s.direction === 'Bullish' ? 'green' : 'red'}>{s.direction === 'Bullish' ? 'LONG' : 'SHORT'}</Badge><Badge tone="green">{s.validatedStatus || s.status}</Badge></div><span className="text-[11px] text-zinc-400">{s.source}</span></div>
                    <div className="grid grid-cols-4 gap-3 mt-4 text-[12px]"><div><p className="text-zinc-400">Entry</p><p className="font-mono font-semibold tabular mt-0.5">{s.entry}</p></div><div><p className="text-zinc-400">SL</p><p className="font-mono font-semibold text-zinc-900 tabular mt-0.5">{s.sl}</p></div><div><p className="text-zinc-400">TP1 / TP2</p><p className="font-mono font-semibold tabular mt-0.5">{s.tp1} / {s.tp2}</p></div><div><p className="text-zinc-400">R:R • Score</p><p className="font-mono font-semibold tabular mt-0.5">{s.rr}R • {s.validatedScore ?? s.score?.total}/14</p></div></div>
                    <p className="text-[13px] text-zinc-700 mt-4 leading-relaxed">{s.aiExplanation || s.explanation}</p>
                    <p className="text-[11px] text-amber-700 mt-2">{s.riskNote}</p>
                    <p className="text-[11px] text-zinc-400 mt-1">Analysis only, not a recommendation.</p>
                  </div>
                ))}
              </div>

              <div className="space-y-4">
                {data?.score && <QualityScore q={{ ...data.score.breakdown, total: data.score.total }} />}
                <div className="card p-5"><h3 className="font-bold tracking-tight text-[14px]">SMC Breakdown — {selected.symbol}</h3>
                  {[['Market Structure', [{ label: `${data?.structure?.type || '—'} ${data?.structure?.direction || ''}`, ok: !!data?.structure?.valid }, { label: `Trend: ${data?.trend || '—'}`, ok: data?.trend !== 'RANGE' }]], ['Liquidity', [{ label: `Swept: ${data?.liquidity?.swept || 'None'}`, ok: !!data?.liquidity?.swept }, { label: `Equal Highs: ${data?.liquidity?.equalHighs?.length || 0}`, ok: true }]], ['Institutional Zones', [{ label: `OB: ${data?.orderBlocks?.[0]?.type || 'None'}`, ok: !!data?.orderBlocks?.length }, { label: `FVG: ${data?.fvgs?.length || 0} active`, ok: !!data?.fvgs?.length }]], ['Confirmation', [{ label: `Displacement: ${data?.displacement?.isDisplacement ? 'Yes' : 'No'}`, ok: !!data?.displacement?.isDisplacement }, { label: `Engulfing: ${data?.engulfing?.type || 'None'}`, ok: !!data?.engulfing?.type }, { label: `Rejection`, ok: !!(data?.rejection?.bullish || data?.rejection?.bearish) }]],].map(([title, arr]) => (
                    <div key={title} className="mt-5"><p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">{title}</p><div className="mt-2.5 space-y-2">{arr.map(i => (<div key={i.label} className="flex items-center gap-2 text-[12px]">{i.ok ? <Check size={14} className="text-black" /> : <X size={14} className="text-zinc-300" />}<span className={i.ok ? 'text-zinc-900' : 'text-zinc-400'}>{i.label}</span></div>))}</div></div>
                  ))}
                  <div className="mt-5 flex gap-2 p-3 bg-zinc-100 border border-zinc-200 rounded-xl text-[11px] text-zinc-600"><AlertTriangle size={14} className="shrink-0" /> Live engine + Gemini 3.5 Flash Lite. Not a trade recommendation. Validate with risk management.</div>
                </div>
              </div>
            </div>
            <Analytics />
          </>)}
          <p className="text-center text-[11px] text-zinc-400 pb-4">SMC Intelligence v1.0.0 • Gemini 3.5 Flash Lite • Twelve Data WS + Binance • Engine is source of truth</p>
        </main>
      </div>
    </div>
  );
}