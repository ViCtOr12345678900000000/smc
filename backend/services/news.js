import { persistGet, persistSet } from './persist.js';
import { sendTelegram } from './telegram.js';

const CALENDAR_URL = 'https://showmytrades.com/api/public/calendar/v1';
const CACHE_KEY = 'smc:high-impact-news:v2';
const ALERT_KEY = 'smc:news-alerts:v1';
const CACHE_MS = 15 * 60 * 1000;
const CURRENCIES = 'USD,EUR,GBP,JPY,AUD,NZD,CAD,CHF,CNY';
const INSTRUMENTS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','AUDUSD','USDJPY'];
let memoryCache = null;
let inflight = null;

function dateInLagos() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function withLean(x, reason, pending) {
  const leanBias = ['BULLISH','BEARISH','NEUTRAL'].includes(String(x?.leanBias).toUpperCase()) ? String(x.leanBias).toUpperCase() : 'NEUTRAL';
  const leanPct = Math.min(70, Math.max(50, Math.round(Number(x?.leanPct) || 50)));
  if (!pending || (leanBias === 'NEUTRAL' && leanPct === 50)) return reason;
  return `Pre-release lean: ${leanBias} ${leanPct}% (model estimate from forecast vs previous, not an institutional read). ${reason}`;
}
function normalizeEventImpacts(raw, events) {
  const byId = new Map((Array.isArray(raw) ? raw : []).map(x => [String(x?.eventId || ''), x]));
  return events.map(e => {
    const list = Array.isArray(byId.get(e.id)?.instruments) ? byId.get(e.id).instruments : [];
    const instruments = INSTRUMENTS.map(symbol => {
      const x = list.find(i => String(i?.symbol || '').toUpperCase() === symbol) || {};
      const bias = ['BULLISH','BEARISH','MIXED','NEUTRAL'].includes(String(x.bias).toUpperCase()) ? String(x.bias).toUpperCase() : 'NEUTRAL';
      const confidence = ['LOW','MEDIUM','HIGH'].includes(String(x.confidence).toUpperCase()) ? String(x.confidence).toUpperCase() : 'LOW';
      return { symbol, bias, confidence, reason: withLean(x, String(x.reason || 'No direct catalyst for this instrument.'), !e.actual) };
    });
    return { eventId: e.id, instruments };
  });
}
function instrumentExposure(symbol) {
  const map = {
    XAUUSD: 'Gold: USD and real-yield sensitivity, central-bank demand and risk sentiment. Explain that geopolitical risk can have competing effects; do not assume war automatically means bullish gold.',
    XAGUSD: 'Silver: USD and real-yield sensitivity plus industrial-demand/growth sensitivity; explain mixed drivers.',
    BTCUSD: 'Bitcoin: USD/liquidity/rates plus risk appetite and crypto-specific context. Do not claim a direct mechanical reaction to every macro release.',
    ETHUSD: 'Ether: USD/liquidity/rates plus broader crypto risk appetite and network/sector context.',
    EURUSD: 'EUR versus USD: compare relevant Eurozone and US event implications.',
    GBPUSD: 'GBP versus USD: compare relevant UK and US event implications.',
    AUDUSD: 'AUD versus USD: compare Australian, Chinese-growth-sensitive and US event implications.',
    USDJPY: 'USD versus JPY: compare US and Japanese rates/yields and risk sentiment; note safe-haven dynamics.'
  };
  return map[symbol] || 'Assess only clearly relevant macro drivers.';
}

async function fetchCalendar() {
  const url = `${CALENDAR_URL}?currency=${CURRENCIES}&impact=high&days=2&format=json`;
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Economic calendar HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data.events)) throw new Error('Economic calendar returned an invalid events payload');
  const events = data.events.map(e => ({
    id: String(e.id || ''), time: e.time || null, ts: Number(e.ts) || null,
    currency: String(e.currency || '').toUpperCase(), impact: String(e.impact || '').toLowerCase(),
    title: String(e.title || 'Untitled event'), forecast: e.forecast || '', previous: e.previous || '', actual: e.actual || '',
    status: e.status || 'scheduled', movedFrom: e.moved_from || '', confidence: e.confidence || 'unknown', period: e.period || ''
  })).filter(e => e.impact === 'high' && e.time).sort((a,b) => new Date(a.time)-new Date(b.time));
  return { events, serverTime: data.server_time_iso || new Date().toISOString(), generatedAt: data.generated_at || new Date().toISOString(), source: 'ShowMyTrades economic calendar', attribution: data.attribution || { text: 'Economic calendar by ShowMyTrades', url: 'https://showmytrades.com/tools/economic-calendar' } };
}

async function analyzeWithGemini(calendar) {
  const key = process.env.GEMINI_API_KEY_NEWS || process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Gemini news key missing. Set GEMINI_API_KEY_NEWS or reuse an existing Gemini key in Render.');
  const today = dateInLagos();
  const prompt = `You are the macro-news analyst for an SMC trading terminal. Analyze ONLY the supplied verified high-impact economic calendar events for Lagos date ${today}. Do not invent headlines, results, forecasts, central-bank comments or market pricing. Return JSON only. For each instrument, state bias as BULLISH, BEARISH, MIXED or NEUTRAL, confidence LOW/MEDIUM/HIGH, and concise reasoning linked to specific events. Use the forecast and previous values in the payload to judge what the market already expects, and label that as expectation, never as outcome. (1) If an event HAS an actual value: compare actual with forecast, and use previous for trend. If actual is above forecast, state the direction it pushes each instrument (for example a stronger USD print is usually BULLISH USDJPY and BEARISH XAUUSD). If actual is below forecast, state the reverse. If actual is in line with forecast, say so and rate NEUTRAL. Confidence is MEDIUM at most unless the surprise is large. (2) If an event has NO actual value: the current bias is NEUTRAL with LOW confidence, because the result is not out. Also give a pre-release lean for each instrument: leanBias BULLISH, BEARISH or NEUTRAL, and leanPct from 50 to 70, meaning your estimated chance the instrument moves that way on the print. Base it only on the forecast versus previous values, the previous trend, and the instrument exposure guide. Stay near 50 when the data gives no clear edge, and never go above 70. Say in the reason that this is a model estimate, not an institutional or positioning read. In the reason, also give the conditional read for each outcome, such as 'If actual beats forecast: XAUUSD BEARISH, USDJPY BULLISH. If it misses: the reverse.' (3) Distinguish scheduled catalysts from released data. Mention competing drivers and uncertainty. Include event IDs in relatedEventIds. Instruments and exposure guides: ${INSTRUMENTS.map(s=>`${s}: ${instrumentExposure(s)}`).join('\n')}
Calendar timezone UTC; display event times to user in Africa/Lagos (WAT, UTC+1). Calendar payload: ${JSON.stringify(calendar.events)}
Return schema: {"date":"${today}","summary":"...","instrumentBias":[{"symbol":"XAUUSD","bias":"MIXED","confidence":"LOW","reason":"...","leanBias":"BULLISH","leanPct":58,"relatedEventIds":[]}],"watchItems":["..."],"eventImpacts":[{"eventId":"<calendar event id>","instruments":[{"symbol":"XAUUSD","bias":"MIXED","confidence":"LOW","reason":"...","leanBias":"BULLISH","leanPct":58}]}]}. Include all eight instruments exactly once in instrumentBias. In eventImpacts, give one entry for EVERY calendar event id in the payload, each with all eight instruments, stating the direction that specific event would most plausibly push each instrument (BULLISH, BEARISH, MIXED or NEUTRAL) and why, in one sentence. Scheduled events are expectations, not known outcomes. If no relevant events for an instrument, mark NEUTRAL/LOW and say no direct high-impact catalyst is listed.`;
  const models = ['gemini-3.5-flash','gemini-3.5-flash-lite'];
  let lastError;
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(35000),
        body: JSON.stringify({ system_instruction: { parts: [{ text: 'Be a cautious, evidence-grounded macro analyst. Never fabricate current events or imply certainty.' }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } })
      });
      if (!res.ok) throw new Error(`Gemini ${res.status} [${model}]: ${(await res.text()).slice(0,220)}`);
      const raw = (await res.json())?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) throw new Error(`Gemini returned no news analysis [${model}]`);
      const parsed = JSON.parse(raw.replace(/```json|```/g,'').trim());
      const bySymbol = new Map((Array.isArray(parsed.instrumentBias) ? parsed.instrumentBias : []).map(x => [String(x.symbol).toUpperCase(), x]));
      parsed.instrumentBias = INSTRUMENTS.map(symbol => {
        const x = bySymbol.get(symbol) || {};
        const bias = ['BULLISH','BEARISH','MIXED','NEUTRAL'].includes(String(x.bias).toUpperCase()) ? String(x.bias).toUpperCase() : 'NEUTRAL';
        return { symbol, bias, confidence: ['LOW','MEDIUM','HIGH'].includes(String(x.confidence).toUpperCase()) ? String(x.confidence).toUpperCase() : 'LOW', reason: withLean(x, String(x.reason || 'No supported instrument-specific assessment returned.'), calendar.events.some(e => !e.actual)), relatedEventIds: Array.isArray(x.relatedEventIds) ? x.relatedEventIds : [] };
      });
      parsed.eventImpacts = normalizeEventImpacts(parsed.eventImpacts, calendar.events);
      parsed.model = model; parsed.analyzedAt = new Date().toISOString();
      return parsed;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('All Gemini news models failed');
}

export async function getDailyNews({ force = false } = {}) {
  if (!force && memoryCache && Date.now() - memoryCache.cachedAt < CACHE_MS) return memoryCache.value;
  if (!force && inflight) return inflight;
  inflight = (async () => {
    let calendar;
    try { calendar = await fetchCalendar(); }
    catch (error) {
      const old = await persistGet(CACHE_KEY).catch(() => null);
      if (old?.value) return { ...old.value, stale: true, refreshError: error.message };
      throw error;
    }
    const today = dateInLagos();
    const todayEvents = calendar.events.filter(e => new Intl.DateTimeFormat('en-CA', { timeZone:'Africa/Lagos', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(e.time)) === today);
    const analysis = await analyzeWithGemini({ ...calendar, events: todayEvents });
    const value = { date: today, timezone: 'Africa/Lagos', calendar: { ...calendar, events: todayEvents }, analysis, stale: false, fetchedAt: new Date().toISOString() };
    memoryCache = { value, cachedAt: Date.now() };
    await persistSet(CACHE_KEY, { value, cachedAt: Date.now() }).catch(e => console.error('[News] Supabase cache save failed:', e.message));
    return value;
  })().finally(() => { inflight = null; });
  return inflight;
}

// Sends one Telegram heads-up per high-impact event, once it is within the lead window.
export async function checkUpcomingNewsAlerts({ leadMinutes = 30 } = {}) {
  const data = await getDailyNews();
  const alerted = (await persistGet(ALERT_KEY).catch(() => null))?.value || {};
  const now = Date.now();
  let changed = false;
  for (const e of data.calendar?.events || []) {
    const delta = new Date(e.time).getTime() - now;
    if (!(delta > 0 && delta <= leadMinutes * 60_000) || alerted[e.id]) continue;
    const impacts = (data.analysis?.eventImpacts || []).find(x => x.eventId === e.id)?.instruments || [];
    const lines = impacts.filter(x => x.bias !== 'NEUTRAL').map(x => `${x.symbol}: ${x.bias} (${x.confidence}) - ${x.reason}`);
    const message = `HIGH-IMPACT NEWS in ${Math.max(1, Math.round(delta / 60_000))} min\n${e.currency} - ${e.title}\nForecast ${e.forecast || '-'} | Previous ${e.previous || '-'}\n\nExpected direction:\n${lines.join('\n') || 'No clear directional read from Gemini.'}\n\nScheduled event, not a released result.`;
    try {
      await sendTelegram(message);
      alerted[e.id] = now;
      changed = true;
    } catch (error) { console.error('[News] alert send failed:', error.message); }
  }
  if (changed) {
    const cutoff = now - 24 * 60 * 60_000;
    for (const id of Object.keys(alerted)) if (alerted[id] < cutoff) delete alerted[id];
    await persistSet(ALERT_KEY, { value: alerted }).catch(e => console.error('[News] alert save failed:', e.message));
  }
  return { checked: true, alerted: Object.keys(alerted).length };
}

export async function getNewsSnapshot() {
  if (memoryCache?.value) return memoryCache.value;
  const saved = await persistGet(CACHE_KEY).catch(() => null);
  return saved?.value || null;
}
