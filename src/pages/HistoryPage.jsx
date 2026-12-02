import { useEffect, useState } from 'react';
import { API_URL } from '../lib/api';

export default function HistoryPage(){
  const [data,setData]=useState({trades:[],stats:{}});
  const load=()=>fetch(`${API_URL}/api/history`).then(r=>r.json()).then(setData);
  useEffect(()=>{ load(); },[]);
  const closeTrade=async(id, result, exitPrice, pnlR)=>{
    await fetch(`${API_URL}/api/history/${id}/close`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({result,exitPrice,pnlR})}); load();
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[['Total',data.stats.total??0],['Open',data.stats.open??0],['Closed',data.stats.closed??0],['Win Rate',`${data.stats.winRate??0}%`],['Total R',`${data.stats.totalR??0}R`]].map(([l,v])=>(<div key={l} className="card p-5"><p className="text-[11px] uppercase tracking-[0.12em] text-zinc-400 font-semibold">{l}</p><p className="text-[22px] font-bold tracking-tight mt-1 tabular">{v}</p></div>))}</div>
      <div className="card overflow-hidden !p-0">
        <div className="px-5 py-4 border-b border-zinc-200"><h2 className="font-bold tracking-tight">Trade History — Persisted</h2><p className="text-[11px] text-zinc-500 mt-0.5">Saved to backend/data/history.json. Survives refresh.</p></div>
        <table className="w-full text-[12px]"><thead><tr className="text-left text-zinc-400 border-b border-zinc-200 bg-zinc-50/80">{['Symbol','Dir','Entry','SL','TP1','Score','Status','Result','Action'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-semibold">{h}</th>)}</tr></thead>
        <tbody>{data.trades.map(t=>(<tr key={t.id} className="border-b border-zinc-100 hover:bg-zinc-50"><td className="px-5 py-3 font-bold">{t.symbol}</td><td className="px-5 py-3">{t.direction}</td><td className="px-5 py-3 font-mono tabular">{t.entry}</td><td className="px-5 py-3 font-mono tabular">{t.sl}</td><td className="px-5 py-3 font-mono tabular">{t.tp1}</td><td className="px-5 py-3 tabular">{t.score}/14</td><td className="px-5 py-3">{t.status}</td><td className="px-5 py-3">{t.result}</td><td className="px-5 py-3 flex gap-1">{t.result==='OPEN' && <><button onClick={()=>closeTrade(t.id,'WIN',t.tp1,t.rr)} className="px-3 py-1 bg-black text-white rounded-full text-[11px] font-semibold">Win</button><button onClick={()=>closeTrade(t.id,'LOSS',t.sl,-1)} className="px-3 py-1 bg-white text-black border border-black rounded-full text-[11px] font-semibold">Loss</button></>}</td></tr>))}{data.trades.length===0 && <tr><td colSpan={9} className="px-5 py-8 text-center text-zinc-500">No trades yet. Wait for a CONFIRMED signal — it will auto-save here.</td></tr>}</tbody></table>
      </div>
    </div>
  );
}