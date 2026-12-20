/**
 * Controlled live-market monitoring for the existing analysis pipeline.
 * This worker refreshes the same analysis endpoint used by the application and
 * advances Gemini candidate lifecycles (WATCHING -> TESTING -> CONFIRMED/INVALIDATED).
 * It does not place broker orders or bypass the existing scoring/publication gates.
 * Lifecycle CONFIRMED requires a closed candle supplied by the analysis payload;
 * without one the monitor stays conservative and never confirms.
 */
import { monitorGeminiCandidate } from './geminiCandidateLifecycle.js';
import { compareAdaptiveOpportunities, rankAdaptiveZones } from './geminiAdaptiveIntelligence.js';
import { normalizeInstitutionalScoreBreakdown } from '../engine/scoring.js';

const DEFAULT_SYMBOLS = ['XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'BTCUSD', 'ETHUSD'];
const TERMINAL_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_CANDIDATES_PER_SYMBOL = 8;

function parseSymbols(value) {
  const symbols = String(value || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  return [...new Set(symbols.length ? symbols : DEFAULT_SYMBOLS)];
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

export function createGeminiAutonomousMonitor({
  fetchImpl = globalThis.fetch,
  baseUrl = process.env.GEMINI_MONITOR_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3001}`,
  symbols = parseSymbols(process.env.GEMINI_MONITOR_SYMBOLS),
  timeframe = process.env.GEMINI_MONITOR_TF || '1H',
  intervalMs = Math.max(60_000, Number(process.env.GEMINI_MONITOR_INTERVAL_MS) || 300_000),
  requestTimeoutMs = Math.max(5_000, Number(process.env.GEMINI_MONITOR_TIMEOUT_MS) || 90_000),
  now = () => Date.now(),
} = {}) {
  let timer = null;
  let inFlight = null;
  const state = {
    enabled: false, running: false, startedAt: null, lastRunAt: null, nextRunAt: null,
    lastError: null, symbols: [...symbols], results: {},
    candidates: {}, adaptiveRanking: [],
  };

  // Identity of a candidate across polls: model + side + rounded entry-zone midpoint.
  function candidateKey(symbol, raw) {
    const low = num(raw.entryZone?.low), high = num(raw.entryZone?.high);
    const mid = low !== null && high !== null ? Math.round(((low + high) / 2) * 10_000) / 10_000 : 'na';
    return `${symbol}|${String(raw.model || 'UNKNOWN').toUpperCase()}|${String(raw.side || '').toUpperCase()}|${mid}`;
  }

  function trackCandidates(symbol, rawCandidates, data, price) {
    const market = {
      currentPrice: price,
      candleClosed: data?.candleClosed === true,
      closedCandleClose: num(data?.closedCandleClose),
      timestamp: now(),
    };
    const seen = new Set();
    for (const raw of rawCandidates.slice(0, MAX_CANDIDATES_PER_SYMBOL)) {
      if (!raw || typeof raw !== 'object') continue;
      const key = candidateKey(symbol, raw);
      seen.add(key);
      const previous = state.candidates[key] || {};
      const next = monitorGeminiCandidate(previous, raw, market);
      const breakdown = normalizeInstitutionalScoreBreakdown(raw.scoreBreakdown || {});
      state.candidates[key] = {
        ...next,
        key, symbol,
        lastSeenAt: market.timestamp,
        score20: breakdown.total,
        calculatedRR: num(raw.calculatedRR) ?? num(raw.rr),
      };
    }
    // Drop this symbol's candidates that Gemini no longer reports. Terminal states
    // are kept for TERMINAL_RETENTION_MS so an invalidated setup is not re-promoted
    // by the next poll; after that they are pruned.
    for (const [key, candidate] of Object.entries(state.candidates)) {
      if (candidate.symbol !== symbol || seen.has(key)) continue;
      const terminal = candidate.state === 'INVALIDATED' || candidate.state === 'NO_TRADE';
      const lastSeen = num(candidate.lastSeenAt) ?? num(candidate.monitoring?.lastCheckedAt) ?? now();
      if (!terminal || now() - lastSeen > TERMINAL_RETENTION_MS) delete state.candidates[key];
    }
  }

  async function scanSymbol(symbol) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const url = `${baseUrl.replace(/\/$/, '')}/api/analysis/${encodeURIComponent(symbol)}?tf=${encodeURIComponent(timeframe)}&monitor=1`;
      const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error(`Analysis request failed (${response.status})`);
      const data = await response.json();
      const gemini = data?.systemResults?.GEMINI || data?.systems?.gemini || null;
      const status = String(gemini?.validatedStatus || gemini?.status || 'UNKNOWN').toUpperCase();
      const price = num(data?.livePrice ?? data?.price);
      const rawCandidates = Array.isArray(gemini?.setupCandidates) ? gemini.setupCandidates : [];
      trackCandidates(symbol, rawCandidates, data, price);
      const zones = Array.isArray(data?.zones) ? rankAdaptiveZones(data.zones, gemini?.side || gemini?.direction || '') : [];
      const result = {
        symbol,
        status,
        side: gemini?.side || gemini?.direction || null,
        score20: num(gemini?.score20),
        setupCategory: gemini?.setupCategory || gemini?.entryModel || null,
        entry: gemini?.entry ?? null,
        sl: gemini?.sl ?? null,
        tp1: gemini?.tp1 ?? null,
        rr: gemini?.rr ?? null,
        price: data?.livePrice ?? data?.price ?? null,
        cached: data?.cached === true,
        checkedAt: new Date(now()).toISOString(),
        error: gemini?.error || gemini?.geminiError || null,
        trackedCandidates: Object.values(state.candidates).filter(c => c.symbol === symbol).map(c => ({
          key: c.key, model: c.model, side: c.side, state: c.state, score20: c.score20,
          event: c.monitoring?.event, notes: c.monitoring?.notes || [],
        })),
        rankedZones: zones.slice(0, 5),
      };
      state.results[symbol] = result;
      return result;
    } finally {
      clearTimeout(timeout);
    }
  }

  function refreshAdaptiveRanking() {
    state.adaptiveRanking = compareAdaptiveOpportunities(Object.values(state.candidates)).slice(0, 10).map(c => ({
      key: c.key, symbol: c.symbol, model: c.model, side: c.side, state: c.state,
      score20: c.score20, calculatedRR: c.calculatedRR, adaptiveEligible: c.adaptiveEligible,
    }));
  }

  async function runOnce() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      state.running = true;
      state.lastRunAt = new Date(now()).toISOString();
      state.lastError = null;
      const results = [];
      try {
        // Sequential scans avoid a burst of Gemini requests and market-data calls.
        for (const symbol of state.symbols) {
          try { results.push(await scanSymbol(symbol)); }
          catch (error) {
            const failed = { symbol, status: 'UNAVAILABLE', checkedAt: new Date(now()).toISOString(), error: error.message };
            state.results[symbol] = failed;
            results.push(failed);
          }
        }
        refreshAdaptiveRanking();
        return { generatedAt: state.lastRunAt, results, adaptiveRanking: state.adaptiveRanking };
      } catch (error) {
        state.lastError = error.message;
        throw error;
      } finally {
        state.running = false;
        state.nextRunAt = state.enabled ? new Date(now() + intervalMs).toISOString() : null;
      }
    })();
    try { return await inFlight; } finally { inFlight = null; }
  }

  function start() {
    if (timer) return getStatus();
    state.enabled = true;
    state.startedAt = new Date(now()).toISOString();
    state.nextRunAt = new Date(now()).toISOString();
    void runOnce().catch(error => { state.lastError = error.message; });
    timer = setInterval(() => { void runOnce().catch(error => { state.lastError = error.message; }); }, intervalMs);
    timer.unref?.();
    return getStatus();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    state.enabled = false;
    state.nextRunAt = null;
    return getStatus();
  }

  function getStatus() {
    return {
      ...state, symbols: [...state.symbols], results: { ...state.results },
      candidates: { ...state.candidates }, adaptiveRanking: [...state.adaptiveRanking],
      intervalMs, timeframe, inFlight: !!inFlight,
    };
  }

  return { start, stop, runOnce, getStatus };
}

const monitor = createGeminiAutonomousMonitor();
export const startGeminiAutonomousMonitor = () => monitor.start();
export const stopGeminiAutonomousMonitor = () => monitor.stop();
export const runGeminiMonitorOnce = () => monitor.runOnce();
export const getGeminiMonitorStatus = () => monitor.getStatus();
