import { useEffect, useState, useCallback } from 'react';
import { fetchHistory, closeHistoryTrade, beHistoryTrade, cancelHistoryTrade, deleteHistoryTrade, cleanHistoryDuplicates } from '../lib/api';

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || price === '' || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
// INTEGRATED: Gemini status wins over engine status
function geminiStatus(t) { return t?.validatedStatus || t?.status || '—'; }

// SINGLE RULE FOR DIRECTION — same rule as App.jsx / Scanner.jsx / TradeTracker.jsx / backend
// Backend now sends side: BUY/SELL, but old trades / Gemini may still send Bullish/Bearish/BUY/SELL.
// Normalise ALL of them to LONG/SHORT.
function signalSide(t) {
  const v = String(t?.side || t?.direction || t?.finalDecision || t?.bias || '').toLowerCase();
  if (v.includes('buy') || v.includes('bull') || v.includes('long')) return 'LONG';
  if (v.includes('sell') || v.includes('bear') || v.includes('short')) return 'SHORT';
  return '—';
}

export default function HistoryPage(){
  const [data,setData]=useState({trades:[],stats:{}});
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [busyId,setBusyId]=useState(null);

  const load=useCallback(async()=>{
    try{
      setError('');
      const j=await fetchHistory();
      const trades = Array.isArray(j) ? j : (j.trades || []);
      const stats = Array.isArray(j) ? {} : (j.stats || {});
      setData({ trades, stats });
    }catch(e){ setError(e.message); }
    setLoading(false);
  },[]);

  useEffect(()=>{ load(); const t=setInterval(load, 30000); return ()=>clearInterval(t); },[load]);

  const closeTrade=async(t, result)=>{
    const rr = Number(t.rr) || 2;
    const exitPrice = result === 'WIN' ? (t.tp1 ?? t.entry) : (t.sl ?? t.entry);
    const pnlR = result === 'WIN' ? rr : -1;
    setBusyId(t.id);
    try { await closeHistoryTrade(t.id, { result, exitPrice, pnlR }); await load(); }
    catch(e){ setError(e.message); }
    setBusyId(null);
  };
  const beTrade=async(id)=>{
    setBusyId(id);
    try { await beHistoryTrade(id); await load(); } catch(e){ setError(e.message); }
    setBusyId(null);
  };
  const cancelTrade=async(id)=>{
    if(!confirm('Cancel this trade? It will not count as Win/Loss.')) return;
    setBusyId(id);
    try { await cancelHistoryTrade(id); await load(); } catch(e){ setError(e.message); }
    setBusyId(null);
  };
  const deleteOne=async(id)=>{
    if(!confirm('Delete this trade permanently?')) return;
    setBusyId(id);
    try { await deleteHistoryTrade(id); await load(); } catch(e){ setError(e.message); }
    setBusyId(null);
  };
  const cleanDuplicates=async()=>{
    try {
      const r=await cleanHistoryDuplicates();
      alert(`Removed ${r.removed ?? 0} duplicates`);
      await load();
    } catch(e){ setError(e.message); }
  };

  const norm = (t)=>{
    const scoreObj = (t.score && typeof t.score === 'object') ? t.score : null;
    // INTEGRATED FIX: was scoreTotal from engine score only, hard /16.
    // Now: prefer Gemini score20 (/20), fallback to old engine /16 for old trades.
    const scoreTotal = t.score20 ?? (scoreObj ? (scoreObj.total ?? 0) : (Number(t.score) || Number(t.scoreTotal) || 0));
    const scoreMax = t.score20 != null ? 20 : 16;
    const grade = scoreObj ? (scoreObj.grade || t.grade || '') : (t.grade || '');
    const rawResult = (t.result || '').toUpperCase();
    const isOpen = !rawResult || rawResult === 'OPEN';
    const resultLabel = isOpen ? 'OPEN' : rawResult;
    const side = signalSide(t);
    const direction = side;
    // INTEGRATED: keep Gemini zone / signal / alert so history shows WHY Gemini confirmed it
    const activeZone = t.activeZone || null;
    const signalType = t.signalType || '';
    const alertType = t.alertType || '';
    const alertReason = t.alertReason || '';
    const status = geminiStatus(t);
    return { ...t, scoreTotal, scoreMax, grade, isOpen, resultLabel, direction, side, activeZone, signalType, alertType, alertReason, status };
  };
  const trades = (data.trades || []).map(norm);
  const openCount = trades.filter(t=>t.isOpen).length;
  const closedCount = trades.filter(t=>!t.isOpen).length;

  return (
    <div className="space-y-4">
      {error && <div className="p-3 bg-[#8E3B3B]/10 border border-[#E8E0D3] rounded-xl text-[13px] text-[#8E3B3B] font-medium">{error} — Check VITE_API_URL / Render backend is up.</div>}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[['Total',data.stats.total??trades.length],['Open',data.stats.open??openCount],['Closed',data.stats.closed??closedCount],['Win Rate',`${data.stats.winRate??0}%`],['Total R',`${data.stats.totalR??0}R`]].map(([l,v])=>(<div key={l} className="card p-5"><p className="text-[11px] uppercase tracking-[0.12em] text-[#A8A094] font-semibold">{l}</p><p className="font-serif text-[24px] font-semibold tracking-tight mt-1 tabular">{v}</p></div>))}</div>
      <div className="card overflow-hidden !p-0">
        <div className="px-5 py-4 border-b border-[#E8E0D3] flex justify-between items-center gap-3">
          <div><h2 className="font-serif font-semibold tracking-tight text-[18px]">Trade History — Persisted</h2><p className="text-[11px] text-[#6B655A] mt-0.5">Saved to backend/data/history.json. Survives refresh. Only Gemini CONFIRMED trades auto-save.</p></div>
          <div className="flex gap-2 shrink-0">
            <button onClick={load} className="px-3 py-1.5 bg-white border border-[#E8E0D3] rounded-full text-[11px] font-semibold">Refresh</button>
            <button onClick={cleanDuplicates} className="px-3 py-1.5 bg-red-50 text-[#8E3B3B] border border-red-200 rounded-full text-[11px] font-semibold">Clean Duplicates</button>
          </div>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-[12px] min-w-[980px]"><thead><tr className="text-left text-[#A8A094] border-b border-[#E8E0D3] bg-[#FAF7F2]">{['Symbol','Dir','Entry','SL','TP1','Score (Gemini)','Status (Gemini)','Result','Action'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>{trades.map(t=>(
          <tr key={t.id} className="border-b border-[#E8E0D3] hover:bg-[#FAF7F2]">
            <td className="px-5 py-3 font-serif font-semibold whitespace-nowrap">{t.symbol}</td>
            <td className="px-5 py-3 whitespace-nowrap"><span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${t.side === 'SHORT' ? 'bg-[#8E3B3B]/10 text-[#8E3B3B]' : 'bg-[#5A7A5A]/10 text-[#5A7A5A]'}`}>{t.side}</span></td>
            <td className="px-5 py-3 font-mono tabular whitespace-nowrap" title={`Entry: ${t.entry}`}>{fmt(t.symbol, t.entry)}</td>
            <td className="px-5 py-3 font-mono tabular whitespace-nowrap" title={`SL: ${t.sl}`}>{fmt(t.symbol, t.sl)}{t.beAt ? <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-[#FEF3C7] text-[#92400E] rounded-full font-semibold">BE</span> : null}</td>
            <td className="px-5 py-3 font-mono tabular whitespace-nowrap" title={`TP1: ${t.tp1}`}>{fmt(t.symbol, t.tp1)}</td>
            {/* INTEGRATED FIX: was {t.scoreTotal}/16 — now /20 for Gemini trades, /16 only for old engine trades */}
            <td className="px-5 py-3 tabular whitespace-nowrap" title={t.activeZone ? `Zone: ${t.activeZone.name} • ${t.signalType || ''} • ${t.alertType || ''} • ${t.alertReason || ''}` : ''}>
              {t.scoreTotal}/{t.scoreMax} {t.grade && <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-[#FAF7F2] border border-[#E8E0D3] rounded-full font-semibold">{t.grade}</span>}
              {t.activeZone ? <span className="block text-[10px] text-[#A8A094]">{t.activeZone.name}{t.signalType ? ` • ${t.signalType}` : ''}</span> : null}
              {t.alertType && t.alertType !== 'NO ALERT' ? <span className="block text-[10px] text-[#A98A4A]">{t.alertType}</span> : null}
            </td>
            <td className="px-5 py-3 whitespace-nowrap">{t.status}</td>
            <td className="px-5 py-3 whitespace-nowrap">{t.resultLabel}</td>
            <td className="px-5 py-3 flex gap-1 flex-wrap">{t.isOpen && <><button disabled={busyId===t.id} onClick={()=>closeTrade(t,'WIN')} className="px-3 py-1 bg-[#5A7A5A] text-white rounded-full text-[11px] font-semibold disabled:opacity-50">Win</button><button disabled={busyId===t.id} onClick={()=>closeTrade(t,'LOSS')} className="px-3 py-1 bg-white text-[#8E3B3B] border border-[#E8E0D3] rounded-full text-[11px] font-semibold disabled:opacity-50">Loss</button>{!t.beAt && <button disabled={busyId===t.id} onClick={()=>beTrade(t.id)} className="px-3 py-1 bg-[#D9A441] text-white rounded-full text-[11px] font-semibold disabled:opacity-50">BE</button>}<button disabled={busyId===t.id} onClick={()=>cancelTrade(t.id)} className="px-3 py-1 bg-[#E8E0D3] text-[#6B655A] rounded-full text-[11px] font-semibold disabled:opacity-50">Cancel</button></>}<button disabled={busyId===t.id} onClick={()=>deleteOne(t.id)} className="px-2 py-1 text-[#A8A094] text-[11px] font-semibold disabled:opacity-50">🗑️</button></td>
          </tr>
        ))}{!loading && trades.length===0 && <tr><td colSpan={9} className="px-5 py-8 text-center text-[#6B655A]">No trades yet. Wait for a Gemini CONFIRMED signal — it will auto-save here.</td></tr>}{loading && <tr><td colSpan={9} className="px-5 py-8 text-center text-[#6B655A]">Loading history…</td></tr>}</tbody></table>
        </div>
      </div>
    </div>
  );
}
