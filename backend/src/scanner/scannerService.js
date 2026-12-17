import { discoverOpportunities } from '../core/opportunities.js';
import { classifyMarketRegime } from '../core/regime.js';
import { analyzeMarketStructure } from '../core/structure.js';
import { calculateATR } from '../core/candles.js';
import { validateStrategyCandidate } from '../services/strategyValidation.js';
import { reviewCandidateForPublication } from '../services/candidateReviewPipeline.js';

export const SETUP_TIMEFRAMES = Object.freeze(['30m', '1h', '2h', '4h', '1d']);
const eligibleTimeframes = values => [...new Set((values || []).filter(value => SETUP_TIMEFRAMES.includes(value)))];

const TF_ORDER = Object.freeze(['30m','1h','2h','4h','1d']);
const directionalBias = regime => ['BULLISH','BEARISH'].includes(regime?.directionalBias) ? regime.directionalBias : 'NEUTRAL';

/** Continuous scanner. Discovery, MTF context and evidence validation are separate stages; no inferred evidence authorizes a trade. */
export class AutonomousScanner {
  constructor({ marketData, store, instruments = [], timeframes = SETUP_TIMEFRAMES, intervalMs = 30_000, onError = () => {}, onOpportunityEvent = async () => {}, reviewPipeline = {}, now = () => Date.now(), maxMarketsPerCycle = 6 }) {
    this.marketData = marketData; this.store = store; this.instruments = instruments; this.requestedTimeframes = [...timeframes]; this.timeframes = eligibleTimeframes(timeframes); this.onOpportunityEvent = onOpportunityEvent; this.reviewPipeline = reviewPipeline;
    this.intervalMs = intervalMs; this.onError = onError; this.now = now; this.timer = null; this.running = false; this.cycleInProgress = false;
    this.maxMarketsPerCycle = Math.max(1, Number(maxMarketsPerCycle) || 6); this.lastEvaluatedCandle = new Map(); this.marketQueue = []; this.queueSet = new Set();
    this.metrics = { snapshots: 0, unchangedSkipped: 0, analyses: 0, queueCoalesced: 0, scanErrors: 0, lastSnapshotLatencyMs: null }; this.scanCursor = 0;
    this.lastCycleAt = null; this.lastCycleSummary = null; this.errors = []; this.marketState = new Map();
  }
  status() { return { running: this.running, cycleInProgress: this.cycleInProgress, intervalMs: this.intervalMs, instruments: this.instruments, timeframes: this.timeframes, lastCycleAt: this.lastCycleAt, lastCycleSummary: this.lastCycleSummary, metrics: { ...this.metrics, queuedMarkets: this.marketQueue.length, cachedMarkets: this.lastEvaluatedCandle.size }, recentErrors: this.errors.slice(-10), trackedMarkets: [...this.marketState.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol)||TF_ORDER.indexOf(a.timeframe)-TF_ORDER.indexOf(b.timeframe)), mode: 'OPTION_A_SIGNAL_ONLY_PAPER_EVALUATION', brokerExecution: false, publicationPolicy: 'CONFIRMED_AUTHORIZED_SETUPS_ONLY', candidateNotifications: false }; }
  start() {
    if (!this.marketData || !this.store) throw new Error('SCANNER_DEPENDENCIES_NOT_CONFIGURED');
    if (!this.instruments.length || !this.timeframes.length) throw new Error(this.requestedTimeframes.length ? 'NO_ELIGIBLE_SETUP_TIMEFRAMES_CONFIGURED_USE_30M_1H_2H_4H_1D' : 'SCANNER_UNIVERSE_EMPTY');
    if (this.running) return this.status();
    this.running = true;
    this.timer = setInterval(() => this.runCycle().catch(e => this.recordError(e)), this.intervalMs);
    this.timer.unref?.();
    this.runCycle().catch(e => this.recordError(e));
    return this.status();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.running = false; return this.status(); }
  recordError(error) { const item = { at: new Date(this.now()).toISOString(), message: error?.message ?? String(error) }; this.errors.push(item); this.errors = this.errors.slice(-50); /* Scanner faults are diagnostics, never trading alerts. */ }
  enqueueMarket({ symbol, timeframe }) {
    if (!this.timeframes.includes(timeframe)) return false;
    const key = `${symbol}:${timeframe}`;
    if (this.queueSet.has(key)) { this.metrics.queueCoalesced += 1; return false; }
    this.queueSet.add(key); this.marketQueue.push({ symbol, timeframe, key }); return true;
  }
  async runMarket({ symbol, timeframe, force = false } = {}) {
    if (!this.timeframes.includes(timeframe)) return { symbol, timeframe, status: 'REJECTED_INELIGIBLE_SETUP_TIMEFRAME', eligibleTimeframes: this.timeframes };
    const started = this.now();
    const snapshot = await this.marketData.snapshot({ symbol, timeframe });
    this.metrics.snapshots += 1; this.metrics.lastSnapshotLatencyMs = Math.max(0, this.now() - started);
    const latestObserved = (snapshot.candles ?? []).at(-1);
    const marketKey = `${symbol}:${timeframe}`;
    const previousMarketState = this.marketState.get(marketKey);
    const pipelineStages = [
      {stage:'MARKET_DATA',status:'COMPLETED'},
      {stage:'FEED_INTEGRITY',status:snapshot.feed?.healthy?'COMPLETED':'BLOCKED',reason:snapshot.feed?.reason??null},
      {stage:'QUOTE_CHECK',status:snapshot.quote?.healthy?'COMPLETED':'BLOCKED',reason:snapshot.quote?.reason??null},
      {stage:'MULTI_TIMEFRAME',status:'NOT_RUN',reason:'AWAITING_HIGHER_TIMEFRAME_CONTEXT'},
      {stage:'STRUCTURE_AND_LIQUIDITY',status:'NOT_RUN'},
      {stage:'REGIME',status:'NOT_RUN'},
      {stage:'OPPORTUNITY_DISCOVERY',status:'NOT_RUN'},
      {stage:'STRATEGY_VALIDATION',status:'NOT_RUN',reason:'NO_CANDIDATE_VALIDATION_YET',validated:0,waiting:0,rejected:0},
      {stage:'STRATEGY_FAMILY_COVERAGE',status:'NOT_RUN',families:[],candidateFamilies:[],notDetected:[]},
      {stage:'PROBABILITY_RESEARCH',status:'BLOCKED',reason:'REQUIRES_VALIDATED_OUT_OF_SAMPLE_COHORT'},
      {stage:'GEMINI_REVIEW',status:'NOT_RUN',reason:'INDEPENDENT_REVIEW_NOT_IN_SCANNER_PIPELINE'},
      {stage:'AUTHORIZATION',status:'BLOCKED',reason:'FINAL_AUTHORIZATION_PIPELINE_NOT_CONNECTED'}
    ];
    const state = { symbol, timeframe, provider: snapshot.provider, observedAt: snapshot.observedAt ?? new Date(this.now()).toISOString(), pipelineStages, structureSummary:null, price: snapshot.quote?.bid != null && snapshot.quote?.ask != null ? (Number(snapshot.quote.bid)+Number(snapshot.quote.ask))/2 : latestObserved?.close ?? null, bid: snapshot.quote?.bid ?? null, ask: snapshot.quote?.ask ?? null, feedHealthy: Boolean(snapshot.feed?.healthy), quoteHealthy: Boolean(snapshot.quote?.healthy), feedReason: snapshot.feed?.reason ?? null, quoteReason: snapshot.quote?.reason ?? null, status: snapshot.publicationAllowed ? 'MONITORING' : 'DATA_GATED', candidatesFound:0, lastEvaluatedCandle:null, publicationAllowed:false };
    this.marketState.set(marketKey, state);
    if (!snapshot.publicationAllowed || !snapshot.feed?.healthy || !snapshot.quote?.healthy) { state.status='DATA_GATED'; return { symbol, timeframe, status: 'SUSPENDED_UNHEALTHY_FEED', reason: snapshot.feed?.reason || snapshot.quote?.reason || 'PUBLICATION_NOT_ALLOWED' }; }
    const candles = (snapshot.candles ?? []).filter(c => c.complete !== false);
    const latest = candles.filter(c => c.complete !== false).at(-1);
    if (!latest) return { symbol, timeframe, status: 'WAITING_NO_COMPLETED_CANDLE' };
    const key = `${symbol}:${timeframe}`, candleKey = `${latest.time}:${latest.open}:${latest.high}:${latest.low}:${latest.close}`;
    if (!force && this.lastEvaluatedCandle.get(key) === candleKey) { this.metrics.unchangedSkipped += 1; const state=this.marketState.get(marketKey); if(state){state.status='MONITORING_NO_NEW_CANDLE'; if(previousMarketState?.pipelineStages) state.pipelineStages=previousMarketState.pipelineStages; if(previousMarketState?.structureSummary) state.structureSummary=previousMarketState.structureSummary;}  return { symbol, timeframe, status: 'SKIPPED_UNCHANGED_CANDLE' }; }
    const structure = analyzeMarketStructure(candles, { calculateATR });
    const regime = classifyMarketRegime(candles);
    if(state){
      state.pipelineStages=state.pipelineStages.map(x=>({...x}));
      const stage = name => state.pipelineStages.find(x=>x.stage===name);
      stage('STRUCTURE_AND_LIQUIDITY').status=structure.status==='ANALYZED'?'COMPLETED':'BLOCKED';
      stage('STRUCTURE_AND_LIQUIDITY').reason=structure.reason||null;
      state.structureSummary=structure.status==='ANALYZED'?{bias:structure.structure?.bias,breakEvent:structure.structure?.event,fvgCount:structure.fairValueGaps?.length||0,liquidityPoolCount:structure.liquidity?.length||0,bullishZoneCount:structure.reactionZones?.bullish?.length||0,bearishZoneCount:structure.reactionZones?.bearish?.length||0}:null;
      stage('REGIME').status=regime?.status==='OK'?'COMPLETED':'BLOCKED';
      state.regime=regime?.regime??null; state.status='ANALYSING';
    }
    const result = discoverOpportunities(candles, { regime });
    this.metrics.analyses += 1;
    const evaluatedFamilies = result.diagnostics?.strategyFamiliesEvaluated ?? [];
    const candidateFamilies = [...new Set((result.candidates ?? []).map(item => item.strategy))];
    if (state) {
      const coverage = state.pipelineStages.find(x => x.stage === 'STRATEGY_FAMILY_COVERAGE');
      coverage.status = evaluatedFamilies.length === 8 ? 'COMPLETED' : 'PARTIAL';
      coverage.families = evaluatedFamilies;
      coverage.candidateFamilies = candidateFamilies;
      coverage.notDetected = evaluatedFamilies.filter(name => !candidateFamilies.includes(name));
      coverage.reason = evaluatedFamilies.length === 8 ? 'ALL_CONFIGURED_STRATEGY_FAMILIES_EVALUATED; ABSENCE_MEANS_NO_DETECTOR_MATCH_NOT_A_VALIDATED_NEGATIVE' : 'ONE_OR_MORE_STRATEGY_FAMILIES_NOT_REPORTED_BY_DISCOVERY_ENGINE';
      state.strategyFamilyCoverage = coverage;
      state.discoveryDiagnostics = result.diagnostics ?? null;
    }
    let newOpportunities = 0, duplicatesUpdated = 0;
    let strategyValidatedCount = 0, strategyWaitingCount = 0, strategyRejectedCount = 0;
    let mtf = { status: 'NOT_REQUIRED_NO_CANDIDATES', contexts: [], aligned: null, conflict: false };
    if ((result.candidates ?? []).length) {
      // Context is fetched only after a setup candidate exists, avoiding a five-fold API cost on empty scans.
      const setupIndex = TF_ORDER.indexOf(timeframe);
      const contextFrames = TF_ORDER.slice(setupIndex + 1);
      const contextResults = await Promise.all(contextFrames.map(async tf => {
        try {
          const snap = await this.marketData.snapshot({ symbol, timeframe: tf });
          const complete = (snap.candles ?? []).filter(c => c.complete !== false);
          if (!snap.publicationAllowed || !snap.feed?.healthy || !snap.quote?.healthy || complete.length < 42) return { timeframe: tf, status: 'UNAVAILABLE', reason: snap.feed?.reason || snap.quote?.reason || 'INSUFFICIENT_OR_UNHEALTHY_CONTEXT', bias: 'UNKNOWN' };
          const contextRegime = classifyMarketRegime(complete);
          return { timeframe: tf, status: contextRegime.status === 'OK' ? 'COMPLETED' : 'UNAVAILABLE', bias: directionalBias(contextRegime), regime: contextRegime.regime, candleTime: complete.at(-1)?.time ?? null };
        } catch (error) { return { timeframe: tf, status: 'UNAVAILABLE', reason: error.message, bias: 'UNKNOWN' }; }
      }));
      const known = contextResults.filter(x => x.status === 'COMPLETED' && x.bias !== 'NEUTRAL');
      const opposing = direction => known.filter(x => x.bias !== direction).length;
      mtf = { status: contextResults.length && contextResults.every(x=>x.status==='COMPLETED') ? 'COMPLETED' : 'PARTIAL', contexts: contextResults, aligned: null, conflict: false };
      if (state) { const st=state.pipelineStages.find(x=>x.stage==='MULTI_TIMEFRAME'); st.status=mtf.status; st.reason=mtf.status==='PARTIAL'?'ONE_OR_MORE_HIGHER_TIMEFRAMES_UNAVAILABLE':null; state.mtfContext=mtf; }
    }
    if(state){
      const st=state.pipelineStages.find(x=>x.stage==='OPPORTUNITY_DISCOVERY'); st.status='COMPLETED';
      state.status=result.candidates?.length?'CANDIDATES_FOUND':'MONITORING_NO_CANDIDATE'; state.lastEvaluatedCandle=latest.time; state.candidatesFound=result.candidates?.length??0;
    }
    for (const candidate of result.candidates ?? []) {
      const knownContexts = mtf.contexts.filter(x=>x.status==='COMPLETED' && x.bias!=='NEUTRAL');
      const opposing = knownContexts.filter(x=>x.bias!==candidate.direction).length;
      const aligned = knownContexts.length > 0 && opposing === 0;
      const evidence = {
        completedCandles: true,
        feedHealthy: true,
        timeframeSynchronized: mtf.status === 'COMPLETED' || contextFrames.length === 0,
        directionalConflict: knownContexts.length >= 2 && opposing >= 2,
        // Strategy-specific evidence is deliberately left unknown until independently measured.
      };
      const validation = validateStrategyCandidate(candidate, evidence);
      if (validation.status === 'VALIDATED_FOR_FURTHER_REVIEW') strategyValidatedCount += 1;
      else if (validation.status === 'REJECTED') strategyRejectedCount += 1;
      else strategyWaitingCount += 1;
      const enriched = { ...candidate, strategyValidation: validation, higherTimeframeContext: mtf.contexts, mtfAlignment: aligned ? 'ALIGNED' : knownContexts.length ? 'MIXED_OR_OPPOSED' : 'UNAVAILABLE' };
      const metadata = { symbol, timeframe, provider: snapshot.provider, session: snapshot.session, regime: regime?.regime ?? null, candleTime: latest.time, mtf, strategyValidation: validation };
      const stored = await this.store.upsert(enriched, metadata);
      if (stored.created) newOpportunities += 1; else duplicatesUpdated += 1;
      await this.store.transition(candidate.id, validation.status === 'REJECTED' ? 'REJECTED' : 'WAITING_FOR_CONFIRMATION', validation.reasons.join(';') || 'STRATEGY_VALIDATION_INCOMPLETE');
      const review = await reviewCandidateForPublication({ candidate: enriched, market: { symbol, timeframe, dataHealth: snapshot.feed?.healthy && snapshot.quote?.healthy ? 'HEALTHY' : 'UNHEALTHY', latestCandleComplete: latest.complete !== false, stale: snapshot.feed?.stale === true, spread: snapshot.quote?.bid != null && snapshot.quote?.ask != null ? Number(snapshot.quote.ask) - Number(snapshot.quote.bid) : null }, strategyValidation: validation, evidenceRegister: [] }, this.reviewPipeline);
      if (state) { state.pipelineStages.find(x=>x.stage==='PROBABILITY_RESEARCH').status = review.stages.probability; state.pipelineStages.find(x=>x.stage==='PROBABILITY_RESEARCH').reason = review.reasons?.[0] ?? null; state.pipelineStages.find(x=>x.stage==='GEMINI_REVIEW').status = review.stages.gemini; state.pipelineStages.find(x=>x.stage==='GEMINI_REVIEW').reason = review.reasons?.[0] ?? null; state.pipelineStages.find(x=>x.stage==='AUTHORIZATION').status = review.stages.authorization; state.pipelineStages.find(x=>x.stage==='AUTHORIZATION').reason = review.reasons?.[0] ?? null; }
      if (review.published) { await this.store.transition(candidate.id, 'AUTHORIZED_FOR_PAPER_PUBLICATION', 'ALL_REVIEW_GATES_PASSED_AND_TELEGRAM_DELIVERED'); await this.onOpportunityEvent({ type: 'CONFIRMED_SETUP_AUTHORIZED', candidate, review }); }
    }
    if (state) {
      const stage = name => state.pipelineStages.find(x=>x.stage===name);
      stage('STRATEGY_VALIDATION').status=result.candidates?.length?(strategyWaitingCount || strategyRejectedCount ? 'BLOCKED' : 'COMPLETED'):'NOT_RUN';
      stage('STRATEGY_VALIDATION').validated=strategyValidatedCount; stage('STRATEGY_VALIDATION').waiting=strategyWaitingCount; stage('STRATEGY_VALIDATION').rejected=strategyRejectedCount;
      stage('STRATEGY_VALIDATION').reason=result.candidates?.length?(strategyWaitingCount || strategyRejectedCount ? 'ONE_OR_MORE_CANDIDATES_NOT_FULLY_VALIDATED; CANNOT_ADVANCE_TO_PROBABILITY_OR_GEMINI' : 'ALL_DISCOVERED_CANDIDATES_PASSED_STRATEGY_EVIDENCE'):'NO_CANDIDATES_TO_VALIDATE';
      stage('PROBABILITY_RESEARCH').status='BLOCKED'; stage('PROBABILITY_RESEARCH').reason='NO_LINKED_OUT_OF_SAMPLE_CALIBRATED_COHORT_FOR_THIS_SETUP';
      stage('GEMINI_REVIEW').status='NOT_RUN'; stage('GEMINI_REVIEW').reason='INDEPENDENT_REVIEW_REQUIRES_EVIDENCE_BUNDLE_AND_CHART_IMAGE_PIPELINE';
      stage('AUTHORIZATION').status='BLOCKED'; stage('AUTHORIZATION').reason='PROBABILITY_AND_GEMINI_REVIEW_NOT_COMPLETED';
      state.status=result.candidates?.length?'CANDIDATES_HELD_FOR_VALIDATION':'MONITORING_NO_CANDIDATE';
      state.candidatesFound=result.candidates?.length??0;
      state.publicationAllowed=false;
    }
    this.lastEvaluatedCandle.set(key, candleKey);
    return { symbol, timeframe, status: result.status, candidatesFound: result.candidates?.length ?? 0, strategyFamiliesEvaluated: evaluatedFamilies, candidateFamilies, strategyValidation: { validated: strategyValidatedCount, waiting: strategyWaitingCount, rejected: strategyRejectedCount }, newOpportunities, duplicatesUpdated, mtf, evaluatedCandle: latest.time };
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
