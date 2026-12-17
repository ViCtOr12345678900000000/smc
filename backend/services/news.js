import { persistGet, persistSet } from './persist.js';

const CALENDAR_URL = 'https://showmytrades.com/api/public/calendar/v1';
const CACHE_KEY = 'smc:high-impact-news:v2';
const CALENDAR_CACHE_KEY = 'smc:usd-calendar:v1';
const CACHE_MS = 15 * 60 * 1000;
const CURRENCIES = 'USD';
const INSTRUMENTS = ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','EURUSD','GBPUSD','AUDUSD','USDJPY'];
let memoryCache = null;
let calendarMemoryCache = null;
let calendarInflight = null;
let inflight = null;

function dateInLagos() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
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
  const key = process.env.GEMINI_API_KEY_NEWS || process.env.GEMINI_API_KEY_ANALYSIS || process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Gemini news key missing. Set GEMINI_API_KEY_NEWS or reuse an existing Gemini key in Render.');
  const today = dateInLagos();
  const prompt = `You are the macro-news analyst for an SMC trading terminal. Analyze ONLY the supplied verified high-impact economic calendar events for Lagos date ${today}. Do not invent headlines, results, forecasts, central-bank comments or market pricing. Return JSON only. For every instrument provide current bias BULLISH/BEARISH/MIXED/NEUTRAL, confidence LOW/MEDIUM/HIGH with an honest explanation, a plain-language baseCase, bullishIf and bearishIf conditional scenarios, instrument-specific drivers, and related event IDs. A scheduled event with no actual is not a known surprise: do NOT pretend the market direction is certain. Instead explain both sides conditionally (for example, hotter-than-forecast US inflation may support USD and weigh on gold/EURUSD, while softer inflation may do the reverse, subject to yields and risk sentiment). Do not use the same generic sentence for every instrument; apply each exposure guide. Distinguish direct USD sensitivity from indirect/risk-sensitive effects for crypto and commodities. When actual and forecast exist, compare them cautiously and explain the likely directional implication. Confidence measures conviction in the CURRENT directional bias, not confidence that a conditional scenario is possible; low confidence is appropriate when data is unreleased or drivers conflict, but do not default every instrument to LOW without explaining why. Include event IDs in relatedEventIds. Instruments and exposure guides: ${INSTRUMENTS.map(s=>`${s}: ${instrumentExposure(s)}`).join('\n')}\nCalendar timezone UTC; display event times to user in Africa/Lagos (WAT, UTC+1). Calendar payload: ${JSON.stringify(calendar.events)}\nReturn schema: {"date":"${today}","summary":"...","instrumentBias":[{"symbol":"XAUUSD","bias":"MIXED","confidence":"LOW","reason":"...","baseCase":"...","bullishIf":"...","bearishIf":"...","drivers":["..."],"relatedEventIds":[]}],"watchItems":["..."]}. Include all eight instruments exactly once. If no relevant high-impact catalyst is listed for an instrument, say so explicitly and give conditional scenarios only where a defensible macro link exists.`;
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
        return { symbol, bias, confidence: ['LOW','MEDIUM','HIGH'].includes(String(x.confidence).toUpperCase()) ? String(x.confidence).toUpperCase() : 'LOW', reason: String(x.reason || 'No supported instrument-specific assessment returned.'), baseCase: String(x.baseCase || x.reason || 'No defensible directional base case is available from the supplied events.'), bullishIf: String(x.bullishIf || 'A bullish reaction requires a supportive event surprise and confirmation from price/yields.'), bearishIf: String(x.bearishIf || 'A bearish reaction requires an adverse event surprise and confirmation from price/yields.'), drivers: Array.isArray(x.drivers) ? x.drivers.map(String) : [], relatedEventIds: Array.isArray(x.relatedEventIds) ? x.relatedEventIds : [] };
      });
      parsed.model = model; parsed.analyzedAt = new Date().toISOString();
      return parsed;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('All Gemini news models failed');
}

// Calendar retrieval is deliberately independent of Gemini. The lockdown must
// still work when Gemini is rate-limited or temporarily unavailable.
export async function getEconomicCalendar({ force = false } = {}) {
  if (!force && calendarMemoryCache && Date.now() - calendarMemoryCache.cachedAt < CACHE_MS) return calendarMemoryCache.value;
  if (!force && calendarInflight) return calendarInflight;
  calendarInflight = (async () => {
    try {
      const value = await fetchCalendar();
      const cachedAt = Date.now();
      calendarMemoryCache = { value, cachedAt };
      await persistSet(CALENDAR_CACHE_KEY, { value, cachedAt }).catch(e => console.error('[News] Calendar cache save failed:', e.message));
      return value;
    } catch (error) {
      const old = await persistGet(CALENDAR_CACHE_KEY).catch(() => null);
      if (old?.value) return { ...old.value, stale: true, fetchedAt: new Date(old.cachedAt || 0).toISOString(), refreshError: error.message };
      throw error;
    }
  })().finally(() => { calendarInflight = null; });
  return calendarInflight;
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

export async function getNewsSnapshot() {
  if (memoryCache?.value) return memoryCache.value;
  const saved = await persistGet(CACHE_KEY).catch(() => null);
  return saved?.value || null;
}
