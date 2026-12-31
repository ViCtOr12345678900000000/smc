import { useEffect, useState } from 'react';
import NewsPage from './NewsPage';
import NewsProtectionBanner from '../components/NewsProtectionBanner';
import { fetchDailyNews } from '../lib/api';
import { saveNewsSeen } from '../lib/attention';

const INSTRUMENTS = ['BTCUSD', 'ETHUSD', 'XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];
const CRYPTO = new Set(['BTCUSD', 'ETHUSD']);
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Same rule as the server: crypto 24/7; other instruments closed Friday 22:00 to Sunday 23:00 London time.
function marketState(symbol, now) {
  if (CRYPTO.has(symbol)) return { open: true, note: 'Trades 24/7' };
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(now);
  const weekday = DAYS[parts.find(p => p.type === 'weekday').value];
  const hour = Number(parts.find(p => p.type === 'hour').value) % 24;
  if (weekday === 6) return { open: false, note: 'Closed until Sunday 23:00 London' };
  if (weekday === 5 && hour >= 22) return { open: false, note: 'Closed until Sunday 23:00 London' };
  if (weekday === 0 && hour < 23) return { open: false, note: 'Closed until Sunday 23:00 London' };
  return { open: true, note: 'Open' };
}

export default function AttentionPage() {
  useEffect(() => { fetchDailyNews(false).then(saveNewsSeen).catch(() => {}); }, []);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  return (
    <div className="space-y-6">
      <section className="rounded-[24px] border border-slate-200 bg-[var(--smc-surface)] p-5 shadow-sm">
        <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Attention Center</p>
        <h2 className="text-[20px] font-extrabold mt-1">Protection, calendar and market hours</h2>
        <p className="text-[12px] text-zinc-500 mt-1">Analysis for non-crypto instruments pauses over the weekend to save API usage.</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          {INSTRUMENTS.map(sym => {
            const st = marketState(sym, now);
            return (
              <div key={sym} className="rounded-xl border border-slate-200 p-3">
                <p className="text-[13px] font-extrabold">{sym}</p>
                <p className={`text-[11px] font-semibold ${st.open ? 'text-[var(--smc-accent-text)]' : 'text-amber-700'}`}>{st.note}</p>
              </div>
            );
          })}
        </div>
      </section>
      <NewsProtectionBanner onOpenNews={() => {}} />
      <NewsPage />
    </div>
  );
}
