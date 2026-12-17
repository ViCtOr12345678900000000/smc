import { discoverOpportunities } from '../core/opportunities.js';
import { classifyMarketRegime } from '../core/regime.js';

/** Continuous scanner orchestrator. It discovers and tracks candidates; it does not invent probability or authorize trades. */
export class AutonomousScanner {
  constructor({ marketData, store, instruments = [], timeframes = ['15m'], intervalMs = 30_000, onError = () => {}, onOpportunityEvent = async () => {}, now = () => Date.now(), maxMarketsPerCycle = 6 }) {
    this.marketData = marketData; this.store = store; this.instruments = instruments; this.timeframes = timeframes; this.onOpportunityEvent = onOpportunityEvent;
    this.intervalMs = intervalMs; this.onError = onError; this.now = now; this.timer = null; this.running = false; this.cycleInProgress = false;
    this.maxMarketsPerCycle = Math.max(1, Number(maxMarketsPerCycle) || 6); this.lastEvaluatedCandle = new Map(); this.marketQueue = []; this.queueSet = new Set();
    this.metrics = { snapshots: 0, unchangedSkipped: 0, analyses: 0, queueCoalesced: 0, scanErrors: 0, lastSnapshotLatencyMs: null }; this.scanCursor = 0;
    this.lastCycleAt = null; this.lastCycleSummary = null; this.errors = [];
  }
  status() { return { running: this.running, cycleInProgress: this.cycleInProgress, intervalMs: this.intervalMs, instruments: this.instruments, timeframes: this.timeframes, lastCycleAt: this.lastCycleAt, lastCycleSummary: this.lastCycleSummary, metrics: { ...this.metrics, queuedMarkets: this.marketQueue.length, cachedMarkets: this.lastEvaluatedCandle.size }, recentErrors: this.errors.slice(-10), mode: 'OPTION_A_SIGNAL_ONLY_PAPER_EVALUATION', brokerExecution: false }; }
  start() {
    if (!this.marketData || !this.store) throw new Error('SCANNER_DEPENDENCIES_NOT_CONFIGURED');
    if (!this.instruments.length || !this.timeframes.length) throw new Error('SCANNER_UNIVERSE_EMPTY');
    if (this.running) return this.status();
    this.running = true;
    this.timer = setInterval(() => this.runCycle().catch(e => this.recordError(e)), this.intervalMs);
    this.timer.unref?.();
    this.runCycle().catch(e => this.recordError(e));
    return this.status();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.running = false; return this.status(); }
  recordError(error) { const item = { at: new Date(this.now()).toISOString(), message: error?.message ?? String(error) }; this.errors.push(item); this.errors = this.errors.slice(-50); this.onError(item); }
  enqueueMarket({ symbol, timeframe }) {
    const key = `${symbol}:${timeframe}`;
    if (this.queueSet.has(key)) { this.metrics.queueCoalesced += 1; return false; }
    this.queueSet.add(key); this.marketQueue.push({ symbol, timeframe, key }); return true;
  }
  async runMarket({ symbol, timeframe, force = false } = {}) {
    const started = this.now();
    const snapshot = await this.marketData.snapshot({ symbol, timeframe });
    this.metrics.snapshots += 1; this.metrics.lastSnapshotLatencyMs = Math.max(0, this.now() - started);
    if (!snapshot.publicationAllowed || !snapshot.feed?.healthy || !snapshot.quote?.healthy) return { symbol, timeframe, status: 'SUSPENDED_UNHEALTHY_FEED' };
    const candles = (snapshot.candles ?? []).filter(c => c.complete !== false);
    const latest = candles.filter(c => c.complete !== false).at(-1);
    if (!latest) return { symbol, timeframe, status: 'WAITING_NO_COMPLETED_CANDLE' };
    const key = `${symbol}:${timeframe}`, candleKey = `${latest.time}:${latest.open}:${latest.high}:${latest.low}:${latest.close}`;
    if (!force && this.lastEvaluatedCandle.get(key) === candleKey) { this.metrics.unchangedSkipped += 1; return { symbol, timeframe, status: 'SKIPPED_UNCHANGED_CANDLE' }; }
    const regime = classifyMarketRegime(candles);
    const result = discoverOpportunities(candles, { regime });
    this.metrics.analyses += 1;
    let newOpportunities = 0, duplicatesUpdated = 0;
    for (const candidate of result.candidates ?? []) {
      const stored = await this.store.upsert(candidate, { symbol, timeframe, provider: snapshot.provider, session: snapshot.session, regime: regime?.regime ?? null, candleTime: latest.time });
      if (stored.created) { newOpportunities += 1; await this.onOpportunityEvent({ type: 'OPPORTUNITY_DISCOVERED', opportunityId: candidate.id, symbol, timeframe, state: 'DISCOVERED' }); await this.store.transition(candidate.id, 'WAITING_FOR_CONFIRMATION', 'DISCOVERED_CANDIDATE_REQUIRES_STRATEGY_EVIDENCE_AND_EXPLICIT_TRADE_LEVELS'); await this.onOpportunityEvent({ type: 'OPPORTUNITY_WAITING_FOR_CONFIRMATION', opportunityId: candidate.id, symbol, timeframe, state: 'WAITING_FOR_CONFIRMATION', reason: 'Strategy evidence and explicit trade levels are required.' }); } else duplicatesUpdated += 1;
    }
    this.lastEvaluatedCandle.set(key, candleKey);
    return { symbol, timeframe, status: result.status, candidatesFound: result.candidates?.length ?? 0, newOpportunities, duplicatesUpdated, evaluatedCandle: latest.time };
  }
  async runCycle() {
    if (!this.marketData || !this.store) throw new Error('SCANNER_DEPENDENCIES_NOT_CONFIGURED');
    if (this.cycleInProgress) return { skipped: true, reason: 'CYCLE_ALREADY_RUNNING' };
    this.cycleInProgress = true;
    const summary = { startedAt: new Date(this.now()).toISOString(), marketsChecked: 0, candidatesFound: 0, newOpportunities: 0, duplicatesUpdated: 0, unchangedSkipped: 0, unhealthyMarkets: 0, errors: 0, results: [] };
    try {
      const configured = this.instruments.flatMap(symbol => this.timeframes.map(timeframe => ({ symbol, timeframe })));
      const queued = this.marketQueue.splice(0, this.maxMarketsPerCycle);
      for (const item of queued) this.queueSet.delete(item.key);
      let work = queued;
      if (!work.length && configured.length) { work = Array.from({ length: Math.min(this.maxMarketsPerCycle, configured.length) }, (_, i) => configured[(this.scanCursor + i) % configured.length]); this.scanCursor = (this.scanCursor + work.length) % configured.length; }
      for (const market of work) {
        try {
          const before = this.metrics.analyses;
          const result = await this.runMarket(market);
          summary.marketsChecked += 1; summary.results.push(result);
          if (result.status === 'SKIPPED_UNCHANGED_CANDLE') summary.unchangedSkipped += 1;
          if (result.status === 'SUSPENDED_UNHEALTHY_FEED') summary.unhealthyMarkets += 1;
          if (this.metrics.analyses > before) { summary.candidatesFound += result.candidatesFound ?? 0; summary.newOpportunities += result.newOpportunities ?? 0; summary.duplicatesUpdated += result.duplicatesUpdated ?? 0; }
        } catch (error) { summary.errors += 1; this.metrics.scanErrors += 1; this.recordError(error); }
      }
      summary.finishedAt = new Date(this.now()).toISOString(); this.lastCycleAt = summary.finishedAt; this.lastCycleSummary = summary; return summary;
    } finally { this.cycleInProgress = false; }
  }
  async runQueuedMarket(event) {
    this.enqueueMarket(event);
    if (this.cycleInProgress) return { queued: true, coalesced: false };
    return this.runCycle();
  }
}
