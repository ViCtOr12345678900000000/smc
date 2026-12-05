import { useEffect, useState, useCallback } from 'react';
import { fetchHistory, closeHistoryTrade, beHistoryTrade, cancelHistoryTrade, deleteHistoryTrade, cleanHistoryDuplicates } from '../lib/api';

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
function fmt(symbol, price) {
  if (price === null || price === undefined || price === '' || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function geminiStatus(t) { return t?.validatedStatus || t?.status || '—'; }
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
  const beTrade=async(id)=>{ setBusyId(id); try { await beHistoryTrade(id); await load(); } catch(e){ setError(e.message); } setBusyId(null); };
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
    try { const r=await cleanHistoryDuplicates(); alert(`Removed ${r.removed ?? 0} duplicates`); await load(); }
    catch(e){ setError(e.message); }
  };
  const norm = (t)=>{
    const scoreObj = (t.score && typeof t.score === 'object') ? t.score : null;
    const scoreTotal = t.score20 ?? (scoreObj ? (scoreObj.total ?? 0) : (Number(t.score) || Number(t.scoreTotal) || 0));
    const scoreMax = t.score20 != null ? 20 : 16;
    const grade = scoreObj ? (scoreObj.grade || t.grade || '') : (t.grade || '');
    const rawResult = (t.result || '').toUpperCase();
    const isOpen = !rawResult || rawResult === 'OPEN';
    const resultLabel = isOpen ? 'OPEN' : rawResult;
    const side = signalSide(t);
    const direction = side;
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
      {error && <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-[13px] text-rose-700 font-medium">{error} — Check VITE_API_URL / Render backend is up.</div>}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[['Total',data.stats.total??trades.length,'from-[#C9A227] to-[#E7C95C]'],['Open',data.stats.open??openCount,'from-sky-400 to-sky-300'],['Closed',data.stats.closed??closedCount,'from-violet-400 to-violet-300'],['Win Rate',`${data.stats.winRate??0}%`,'from-emerald-400 to-emerald-300'],['Total R',`${data.stats.totalR??0}R`,'from-[#C9A227] to-violet-400']].map(([l,v,grad])=>(
          <div key={l} className="bg-white border border-[#EDE6D6] rounded-[20px] p-5 shadow-[0_2px_16px_rgba(201,162,39,0.06)] overflow-hidden relative">
            <div className={`absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r ${grad}`} />
            <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-400 font-bold">{l}</p>
            <p className="text-[24px] font-bold tracking-tight mt-1.5 tabular text-[#1A1815]">{v}</p>
          </div>
        ))}
      </div>
      <div className="bg-white border border-[#EDE6D6] rounded-[22px] overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.04)]">
        <div className="px-5 py-4 border-b border-[#F3EEE2] flex justify-between items-center gap-3 flex-wrap">
          <div><h2 className="font-bold tracking-tight text-[18px] text-[#1A1815]">Trade History — Persisted</h2><p className="text-[11px] text-zinc-500 mt-0.5">Saved to Supabase. Survives refresh + deploy. Only Gemini CONFIRMED trades auto-save.</p></div>
          <div className="flex gap-2 shrink-0">
            <button onClick={load} className="px-3.5 py-2 bg-[#FBF9F6] border border-[#EDE6D6] rounded-full text-[11px] font-bold hover:border-[#C9A227]/40 transition">Refresh</button>
            <button onClick={cleanDuplicates} className="px-3.5 py-2 bg-rose-50 text-rose-700 border border-rose-200 rounded-full text-[11px] font-bold">Clean Duplicates</button>
          </div>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-[12px] min-w-[980px]"><thead><tr className="text-left text-zinc-400 border-b border-[#F3EEE2] bg-[#FBF9F6]">{['Symbol','Dir','Entry','SL','TP1','Score (Gemini)','Status (Gemini)','Result','Action'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-bold whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>{trades.map(t=>(
          <tr key={t.id} className="border-b border-[#F3EEE2] hover:bg-[#FBF9F6] transition">
            <td className="px-5 py-3.5 font-bold whitespace-nowrap text-[#1A1815]">{t.symbol}</td>
            <td className="px-5 py-3.5 whitespace-nowrap"><span className={`text-[11px] px-2.5 py-1 rounded-full font-bold ${t.side === 'SHORT' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>{t.side}</span></td>
            <td className="px-5 py-3.5 font-mono tabular whitespace-nowrap">{fmt(t.symbol, t.entry)}</td>
            <td className="px-5 py-3.5 font-mono tabular whitespace-nowrap">{fmt(t.symbol, t.sl)}{t.beAt ? <span className="ml-1.5 text-[10px] px-2 py-0.5 bg-sky-100 text-sky-700 rounded-full font-bold">BE</span> : null}</td>
            <td className="px-5 py-3.5 font-mono tabular whitespace-nowrap">{fmt(t.symbol, t.tp1)}</td>
            <td className="px-5 py-3.5 tabular whitespace-nowrap" title={t.activeZone ? `Zone: ${t.activeZone.name} • ${t.signalType || ''} • ${t.alertType || ''} • ${t.alertReason || ''}` : ''}>
              {t.scoreTotal}/{t.scoreMax} {t.grade && <span className="ml-1.5 text-[10px] px-2 py-0.5 bg-violet-100 text-violet-700 border border-violet-200 rounded-full font-bold">{t.grade}</span>}
              {t.activeZone ? <span className="block text-[10px] text-zinc-400 mt-0.5">{t.activeZone.name}{t.signalType ? ` • ${t.signalType}` : ''}</span> : null}
              {t.alertType && t.alertType !== 'NO ALERT' ? <span className="block text-[10px] text-[#A68A2E] font-medium">{t.alertType}</span> : null}
            </td>
            <td className="px-5 py-3.5 whitespace-nowrap"><span className="px-2.5 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-bold">{t.status}</span></td>
            <td className="px-5 py-3.5 whitespace-nowrap"><span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${t.resultLabel === 'WIN' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : t.resultLabel === 'LOSS' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-sky-50 text-sky-700 border border-sky-200'}`}>{t.resultLabel}</span></td>
            <td className="px-5 py-3.5 flex gap-1.5 flex-wrap">{t.isOpen && <><button disabled={busyId===t.id} onClick={()=>closeTrade(t,'WIN')} className="px-3.5 py-1.5 bg-emerald-600 text-white rounded-full text-[11px] font-bold disabled:opacity-50 hover:bg-emerald-700 transition">Win</button><button disabled={busyId===t.id} onClick={()=>closeTrade(t,'LOSS')} className="px-3.5 py-1.5 bg-white text-rose-700 border border-rose-200 rounded-full text-[11px] font-bold disabled:opacity-50">Loss</button>{!t.beAt && <button disabled={busyId===t.id} onClick={()=>beTrade(t.id)} className="px-3.5 py-1.5 bg-sky-500 text-white rounded-full text-[11px] font-bold disabled:opacity-50">BE</button>}<button disabled={busyId===t.id} onClick={()=>cancelTrade(t.id)} className="px-3.5 py-1.5 bg-[#FBF9F6] text-zinc-500 border border-[#EDE6D6] rounded-full text-[11px] font-bold disabled:opacity-50">Cancel</button></>}<button disabled={busyId===t.id} onClick={()=>deleteOne(t.id)} className="px-2 py-1 text-zinc-400 text-[11px] font-bold disabled:opacity-50 hover:text-rose-600">🗑️</button></td>
          </tr>
        ))}{!loading && trades.length===0 && <tr><td colSpan={9} className="px-5 py-10 text-center text-zinc-500">No trades yet. Wait for a Gemini CONFIRMED signal — it will auto-save here.</td></tr>}{loading && <tr><td colSpan={9} className="px-5 py-10 text-center text-zinc-500">Loading history…</td></tr>}</tbody></table>
        </div>
      </div>
    </div>
  );
}