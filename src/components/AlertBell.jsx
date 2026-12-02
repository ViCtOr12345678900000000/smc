import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { WS_URL } from '../lib/api';
export default function AlertBell({ symbol }){
  const [alerts,setAlerts]=useState([]); const [open,setOpen]=useState(false);
  useEffect(()=>{
    const ws=new WebSocket(`${WS_URL}/ws`);
    ws.onopen=()=>ws.send(JSON.stringify({type:'subscribe',symbol}));
    ws.onmessage=(e)=>{ const m=JSON.parse(e.data); if(m.type==='alert'){ setAlerts(prev=>[m,...prev].slice(0,20)); } };
    return ()=>ws.close();
  },[symbol]);
  return (
    <div className="relative">
      <button onClick={()=>setOpen(!open)} className="relative p-1"><Bell size={18} className="text-zinc-400"/>{alerts.length>0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-rose-500 text-white text-[10px] rounded-full flex items-center justify-center">{alerts.length}</span>}</button>
      {open && <div className="absolute right-0 top-8 w-[340px] bg-[#12161B] border border-[#23262D] rounded-lg shadow-xl z-50 max-h-[400px] overflow-auto">{alerts.length===0 ? <p className="p-4 text-[12px] text-zinc-500">No alerts yet. Alerts appear when status changes.</p> : alerts.map((a,i)=>(<div key={i} className="p-3 border-b border-[#1E2228]"><p className="text-[12px] font-semibold">{a.symbol} → {a.status}</p><p className="text-[11px] text-zinc-400 mt-1 whitespace-pre-wrap">{a.message}</p><p className="text-[10px] text-zinc-600 mt-1">{new Date(a.time).toLocaleString()}</p></div>))}</div>}
    </div>
  );
}