import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { WS_URL, fetchTestSetup } from '../lib/api';
export default function AlertBell({ symbol }) {
  const [alerts, setAlerts] = useState([]); const [open, setOpen] = useState(false); const [sending, setSending] = useState(false);
  useEffect(() => { const ws = new WebSocket(`${WS_URL}/ws`); ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe', symbol })); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'alert') { setAlerts(prev => [m, ...prev].slice(0, 20)); } }; return () => ws.close(); }, [symbol]);
  const sendSample = async () => { setSending(true); try { const d = await fetchTestSetup(); alert(d.ok ? 'Sample sent! Check Telegram' : 'Failed: ' + (d.message || d.error || 'unknown')); } catch (e) { alert('Failed: ' + e.message); } finally { setSending(false); } };
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="relative p-1"><Bell size={18} className="text-zinc-400" />{alerts.length > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-rose-500 text-white text-[10px] rounded-full flex items-center justify-center">{alerts.length}</span>}</button>
      {open && <div className="absolute right-0 top-8 w-[340px] bg-[#12161B] border border-[#23262D] rounded-lg shadow-xl z-50 max-h-[400px] overflow-auto"><button onClick={sendSample} disabled={sending} className="w-full px-3 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[12px] font-medium">{sending ? 'Sending...' : 'Send Sample Setup'}</button>
        {alerts.length === 0 ? <p className="p-4 text-[12px] text-zinc-500">No alerts yet. Alerts appear when Gemini changes zone / status.</p> : alerts.map((a, i) => (
          <div key={i} className="p-3 border-b border-[#1E2228]">
            {/* INTEGRATED: Gemini-first — show alertType + alertReason, not engine status */}
            <p className="text-[12px] font-semibold">{a.symbol} → {a.alertType || a.status} {a.validatedStatus && a.alertType !== a.validatedStatus ? `• ${a.validatedStatus}` : ''}</p>
            <p className="text-[11px] text-zinc-400 mt-1 whitespace-pre-wrap">{a.alertReason || a.message}</p>
            {a.activeZone && <p className="text-[11px] text-zinc-500 mt-0.5">Zone: {a.activeZone.name} • {a.signalType || ''} • Score: {a.score20 ?? '—'}/20</p>}
            <p className="text-[10px] text-zinc-600 mt-1">{new Date(a.time).toLocaleString()}</p>
          </div>
        ))}
      </div>}
    </div>
  );
}