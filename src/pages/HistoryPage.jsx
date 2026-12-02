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
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[['Total',data.stats.total??0],['Open',data.stats.open??0],['Closed',data.stats.closed??0],['Win Rate',`${data.stats.winRate??0}%`],['Total R',`${data.stats.totalR??0}R`]].map(([l,v])=>(<div key={l} className="card p-5"><p className="text-[11px] uppercase tracking-[0.12em] text-[#A8A094] font-semibold">{l}</p><p className="font-serif text-[24px] font-semibold tracking-tight mt-1 tabular">{v}</p></div>))}</div>
      <div className="card overflow-hidden !p-0">
        <div className="px-5 py-4 border-b border-[#E8E0D3]"><h2 className="font-serif font-semibold tracking-tight text-[18px]">Trade History — Persisted</h2><p className="text-[11px] text-[#6B655A] mt-0.5">Saved to backend/data/history.json. Survives refresh.</p></div>
        <table className="w-full text-[12px]"><thead><tr className="text-left text-[#A8A094] border-b border-[#E8E0D3] bg-[#FAF7F2]">{['Symbol','Dir','Entry','SL','TP1','Score','Status','Result','Action'].map(h=><th key={h} className="px-5 py-3 text-[11px] uppercase tracking-wider font-semibold">{h}</th>)}</tr></thead>
        <tbody>{data.trades.map(t=>(<tr key={t.id} className="border-b border-[#E8E0D3] hover:bg-[#FAF7F2]"><td className="px-5 py-3 font-serif font-semibold">{t.symbol}</td><td className="px-5 py-3">{t.direction}</td><td className="px-5 py-3 font-mono tabular">{t.entry}</td><td className="px-5 py-3 font-mono tabular">{t.sl}</td><td className="px-5 py-3 font-mono tabular">{t.tp1}</td><td className="px-5 py-3 tabular">{t.score}/14</td><td className="px-5 py-3">{t.status}</td><td className="px-5 py-3">{t.result}</td><td className="px-5 py-3 flex gap-1">{t.result==='OPEN' && <><button onClick={()=>closeTrade(t.id,'WIN',t.tp1,t.rr)} className="px-3 py-1 bg-[#5A7A5A] text-white rounded-full text-[11px] font-semibold">Win</button><button onClick={()=>closeTrade(t.id,'LOSS',t.sl,-1)} className="px-3 py-1 bg-white text-[#8E3B3B] border border-[#E8E0D3] rounded-full text-[11px] font-semibold">Loss</button></>}</td></tr>))}{data.trades.length===0 && <tr><td colSpan={9} className="px-5 py-8 text-center text-[#6B655A]">No trades yet. Wait for a CONFIRMED signal — it will auto-save here.</td></tr>}</tbody></table>
      </div>
    </div>
  );
}