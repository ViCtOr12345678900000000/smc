import { useEffect, useState } from 'react';
import { API_URL } from '../lib/api';

export default function GeminiConnectionStatus() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch(`${API_URL}/api/gemini/status`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const next = await response.json();
        if (active) setData(next);
      } catch {
        if (active) setData({ status: 'UNKNOWN', note: 'Backend status endpoint unavailable.' });
      }
    };
    load();
    const timer = setInterval(load, 10000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const status = data?.status || 'UNKNOWN';
  const tone = status === 'ONLINE' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : status === 'OFFLINE' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-amber-50 border-amber-200 text-amber-800';
  const dot = status === 'ONLINE' ? 'bg-emerald-500' : status === 'OFFLINE' ? 'bg-rose-500' : 'bg-amber-500';
  const stamp = data?.checkedAt ? new Date(data.checkedAt).toLocaleTimeString() : 'No request yet';
  return <div title={`Analysis: ${data?.analysis?.status || 'UNKNOWN'}; Scanner: ${data?.scanner?.status || 'UNKNOWN'}\nLast check: ${stamp}\n${data?.analysis?.lastError || data?.scanner?.lastError || data?.note || ''}`} className={`flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-[10px] sm:text-[11px] font-bold whitespace-nowrap ${tone}`}>
    <span className={`h-2 w-2 rounded-full ${dot} ${status === 'ONLINE' ? 'animate-pulse' : ''}`} />
    GEMINI {status === 'ONLINE' ? 'ONLINE' : status === 'OFFLINE' ? 'OFFLINE' : status === 'PARTIAL' ? 'PARTIAL' : 'STATUS UNKNOWN'}
    <span className="hidden xl:inline font-medium opacity-70">· {stamp}</span>
  </div>;
}
