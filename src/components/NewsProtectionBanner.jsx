import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertOctagon, AlertTriangle, Clock3, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { fetchDailyNews, fetchSettings } from '../lib/api';

const currencySymbols = {
  USD: ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','AUDUSD','USDJPY'],
  EUR: ['EURUSD'], GBP: ['GBPUSD'], AUD: ['AUDUSD'], JPY: ['USDJPY'], XAU: ['XAUUSD'],
  CAD: [], CHF: [], NZD: [],
};
const countdown = ms => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${d ? `${d}d ` : ''}${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
};
const eventDate = e => { const raw=e?.time||e?.datetime||e?.dateTime||e?.timestamp||e?.ts; if(!raw)return null; const d=new Date(raw); return Number.isNaN(d.getTime())?null:d; };
const isHigh = e => String(e?.impact||e?.importance||'HIGH').toUpperCase().includes('HIGH');

export default function NewsProtectionBanner({ onOpenNews }) {
  const [calendar,setCalendar]=useState(null),[settings,setSettings]=useState(null),[error,setError]=useState(''),[now,setNow]=useState(Date.now()),[refreshing,setRefreshing]=useState(false);
  const refresh=useCallback(async()=>{setRefreshing(true);try{const [news,config]=await Promise.all([fetchDailyNews(false),fetchSettings()]);if(!news?.calendar||!Array.isArray(news.calendar.events))throw new Error('Economic calendar response is incomplete.');setCalendar(news.calendar);setSettings(config||{});setError('');}catch(e){setError(e?.message||'Unable to verify the economic calendar.');}finally{setRefreshing(false);}},[]);
  useEffect(()=>{refresh();const poll=setInterval(refresh,60_000),tick=setInterval(()=>setNow(Date.now()),1000);return()=>{clearInterval(poll);clearInterval(tick);};},[refresh]);
  const state=useMemo(()=>{
    if(!calendar||error)return {kind:'unknown'};
    const minutes=Math.max(0,Math.min(180,Number(settings?.blockNewsMinutes??30))),windowMs=minutes*60_000;
    const events=calendar.events.filter(isHigh).map(event=>({event,at:eventDate(event)})).filter(x=>x.at).map(x=>({...x,delta:x.at.getTime()-now})).sort((a,b)=>a.delta-b.delta);
    const active=events.filter(x=>x.delta<=windowMs&&x.delta>=-windowMs).sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta))[0];
    const next=events.find(x=>x.delta>0);
    if(active)return {kind:'lockdown',item:active,minutes,lockRemaining:Math.max(0,windowMs+active.delta),eventCountdown:Math.max(0,active.delta)};
    if(next&&next.delta<=10*60_000)return {kind:'warning',item:next,minutes};
    if(next&&next.delta<=windowMs)return {kind:'prelock',item:next,minutes};
    return {kind:'clear',next,minutes};
  },[calendar,error,settings,now]);
  const base='news-protection-banner';
  if(state.kind==='unknown')return <section className={`${base} news-protection-unknown`} role="status" aria-live="polite"><div className="news-protection-icon"><AlertTriangle size={21}/></div><div className="news-protection-copy"><div className="news-protection-kicker">NEWS PROTECTION · STATUS UNKNOWN</div><h2>Calendar connection needs attention</h2><p>{error||'Loading calendar and protection settings…'} Do not interpret this state as protection being clear.</p></div><button className="news-protection-action" onClick={refresh} disabled={refreshing}><RefreshCw size={15} className={refreshing?'animate-spin':''}/> Retry</button></section>;
  const item=state.item;
  if(state.kind==='lockdown')return <section className={`${base} news-protection-active`} role="alert" aria-live="assertive"><div className="news-protection-icon"><ShieldAlert size={22}/></div><div className="news-protection-copy"><div className="news-protection-kicker">HIGH-IMPACT NEWS · LOCKDOWN WINDOW</div><h2>Protection window active <span className="news-countdown">{countdown(state.lockRemaining)}</span></h2><p><strong>{item.event.title||item.event.name||'High-impact release'}</strong> · {item.event.currency||item.event.country||'—'} · {item.delta>0?`event in ${countdown(item.delta)}`:`released ${countdown(-item.delta)} ago`} · configured ±{state.minutes} min.</p><div className="news-protection-tags">{(currencySymbols[item.event.currency||item.event.country]||[]).map(s=><span key={s}>{s}</span>)}<span>LOCKDOWN ENDS IN {countdown(state.lockRemaining)}</span>{item.delta>0&&item.delta<=10*60_000?<span>10-MINUTE EVENT WARNING</span>:null}</div><small>Calendar-derived frontend status. Backend signal enforcement must be independently confirmed.</small></div><button className="news-protection-action" onClick={onOpenNews}><Clock3 size={15}/> Details</button></section>;
  if(state.kind==='warning')return <section className={`${base} news-protection-upcoming news-protection-imminent`} role="alert" aria-live="assertive"><div className="news-protection-icon"><AlertOctagon size={22}/></div><div className="news-protection-copy"><div className="news-protection-kicker">HIGH-IMPACT NEWS · 10-MINUTE WARNING</div><h2>News approaching <span className="news-countdown">{countdown(item.delta)}</span></h2><p><strong>{item.event.title||item.event.name||'High-impact release'}</strong> · {item.event.currency||item.event.country||'—'} · protection window configured to ±{state.minutes} min.</p><div className="news-protection-tags"><span>EVENT COUNTDOWN {countdown(item.delta)}</span><span>LOCKDOWN STARTS IN {countdown(Math.max(0,item.delta-state.minutes*60_000))}</span></div></div><button className="news-protection-action" onClick={onOpenNews}>View event</button></section>;
  if(state.kind==='prelock')return <section className={`${base} news-protection-upcoming`} role="status" aria-live="polite"><div className="news-protection-icon"><Clock3 size={21}/></div><div className="news-protection-copy"><div className="news-protection-kicker">HIGH-IMPACT NEWS · UPCOMING</div><h2>Protection window starts in <span className="news-countdown">{countdown(Math.max(0,item.delta-state.minutes*60_000))}</span></h2><p><strong>{item.event.title||item.event.name||'High-impact release'}</strong> · {item.event.currency||item.event.country||'—'} · event in {countdown(item.delta)}.</p></div><button className="news-protection-action" onClick={onOpenNews}>Details</button></section>;
  return <section className={`${base} news-protection-clear`} role="status" aria-live="polite"><div className="news-protection-icon"><ShieldCheck size={20}/></div><div className="news-protection-copy"><div className="news-protection-kicker">NEWS PROTECTION · CALENDAR CHECKED</div><h2>No high-impact event inside the protection window</h2><p>Configured window: ±{state.minutes} minutes. {state.next?`Next event: ${state.next.event.title||state.next.event.name||'High-impact release'} in ${countdown(state.next.delta)}.`:'No upcoming high-impact event is currently listed.'} Automatically checked every 60 seconds.</p></div><button className="news-protection-action" onClick={onOpenNews}>View calendar</button></section>;
}
