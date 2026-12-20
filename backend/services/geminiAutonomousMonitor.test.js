import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiAutonomousMonitor } from './geminiAutonomousMonitor.js';

test('monitor scans configured symbols through the analysis endpoint and extracts Gemini decisions', async () => {
  const urls = [];
  const monitor = createGeminiAutonomousMonitor({
    baseUrl: 'http://localhost:3001', symbols: ['XAUUSD', 'EURUSD'], timeframe: '1H',
    fetchImpl: async url => {
      urls.push(url);
      return { ok: true, json: async () => ({ livePrice: 2345, systemResults: { GEMINI: { validatedStatus: 'TESTING', side: 'BUY', score20: 16, setupCategory: 'TREND_PULLBACK_CONTINUATION', entry: 2340, sl: 2330, tp1: 2360, rr: 2 } } }) };
    },
    now: () => 1_700_000_000_000,
  });
  const result = await monitor.runOnce();
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].status, 'TESTING');
  assert.equal(result.results[0].score20, 16);
  assert.match(urls[0], /api\/analysis\/XAUUSD\?tf=1H&monitor=1/);
  assert.equal(monitor.getStatus().running, false);
});

test('monitor records one-symbol failures without aborting the remaining scan', async () => {
  let count = 0;
  const monitor = createGeminiAutonomousMonitor({
    symbols: ['XAUUSD', 'EURUSD'],
    fetchImpl: async () => {
      count += 1;
      if (count === 1) throw new Error('feed timeout');
      return { ok: true, json: async () => ({ systems: { gemini: { status: 'WAITING' } } }) };
    },
  });
  const result = await monitor.runOnce();
  assert.equal(result.results[0].status, 'UNAVAILABLE');
  assert.equal(result.results[1].status, 'WAITING');
});

test('monitor prevents overlapping scan batches', async () => {
  let release;
  let calls = 0;
  const monitor = createGeminiAutonomousMonitor({
    symbols: ['XAUUSD'],
    fetchImpl: async () => { calls += 1; await new Promise(resolve => { release = resolve; }); return { ok: true, json: async () => ({}) }; },
  });
  const first = monitor.runOnce();
  const second = monitor.runOnce();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await second, await first);
});

test('monitor advances candidate lifecycle and never confirms without a closed candle', async () => {
  const candidate = {
    model: 'FVG_RETRACEMENT', side: 'BUY', state: 'CONFIRMED', triggerConfirmed: true, executionValid: true,
    entryZone: { low: 99, high: 101 }, invalidationPrice: 95,
    scoreBreakdown: { htfAlignment:3, regimeSuitability:2, structure:2, liquiditySweep:0, zoneQuality:2, fvgConfluence:2, displacement:2, entryConfirmation:2, targetSpace:1, riskReward:2 },
  };
  const monitor = createGeminiAutonomousMonitor({
    symbols: ['XAUUSD'], baseUrl: 'http://x', now: () => 1_700_000_000_000,
    fetchImpl: async () => ({ ok: true, json: async () => ({ livePrice: 100, candleClosed: false,
      systemResults: { GEMINI: { validatedStatus: 'TESTING', side: 'BUY', score20: 18, setupCandidates: [candidate] } } }) }),
  });
  const result = await monitor.runOnce();
  const tracked = result.results[0].trackedCandidates;
  assert.equal(tracked.length, 1);
  assert.notEqual(tracked[0].state, 'CONFIRMED');
  assert.equal(tracked[0].state, 'TESTING');
  assert.equal(monitor.getStatus().candidates[tracked[0].key].score20, 18);
});

test('monitor confirms only when the analysis payload supplies a closed candle that passes all gates', async () => {
  const candidate = {
    model: 'OB_MITIGATION', side: 'BUY', state: 'TESTING', triggerConfirmed: true, executionValid: true,
    entryZone: { low: 99, high: 101 }, invalidationPrice: 95, calculatedRR: 2,
    scoreBreakdown: { htfAlignment:3, regimeSuitability:2, structure:2, liquiditySweep:0, zoneQuality:2, fvgConfluence:2, displacement:2, entryConfirmation:2, targetSpace:1, riskReward:2 },
  };
  const monitor = createGeminiAutonomousMonitor({
    symbols: ['XAUUSD'], baseUrl: 'http://x', now: () => 1_700_000_000_000,
    fetchImpl: async () => ({ ok: true, json: async () => ({ livePrice: 100, candleClosed: true, closedCandleClose: 100,
      systemResults: { GEMINI: { validatedStatus: 'CONFIRMED', side: 'BUY', score20: 18, setupCandidates: [candidate] } } }) }),
  });
  const result = await monitor.runOnce();
  assert.equal(result.results[0].trackedCandidates[0].state, 'CONFIRMED');
  assert.equal(result.adaptiveRanking[0].adaptiveEligible, true);
});

test('monitor drops candidates Gemini no longer reports for that symbol', async () => {
  let payload = [{ model: 'SR_REJECTION', side: 'SELL', state: 'WATCHING', entryZone: { low: 1, high: 2 }, scoreBreakdown: {} }];
  const monitor = createGeminiAutonomousMonitor({
    symbols: ['EURUSD'], baseUrl: 'http://x', now: () => 1_700_000_000_000,
    fetchImpl: async () => ({ ok: true, json: async () => ({ livePrice: 1.5, systemResults: { GEMINI: { setupCandidates: payload } } }) }),
  });
  await monitor.runOnce();
  assert.equal(Object.keys(monitor.getStatus().candidates).length, 1);
  payload = [];
  await monitor.runOnce();
  assert.equal(Object.keys(monitor.getStatus().candidates).length, 0);
});

test('a candidate with a missing or null closed-candle close never confirms', async () => {
  const bd = { htfAlignment:3, regimeSuitability:2, structure:2, liquiditySweep:0, zoneQuality:2, fvgConfluence:2, displacement:2, entryConfirmation:2, targetSpace:1, riskReward:2 };
  const { monitorGeminiCandidate } = await import('./geminiCandidateLifecycle.js');
  const cand = { model:'OB_MITIGATION', side:'BUY', state:'TESTING', triggerConfirmed:true, executionValid:true, entryZone:{low:99,high:101}, scoreBreakdown:bd };
  assert.notEqual(monitorGeminiCandidate({}, cand, { currentPrice:100, candleClosed:true, closedCandleClose:null, timestamp:1e12 }).state, 'CONFIRMED');
  assert.notEqual(monitorGeminiCandidate({}, cand, { currentPrice:100, candleClosed:true, timestamp:1e12 }).state, 'CONFIRMED');
  assert.notEqual(monitorGeminiCandidate({}, cand, { currentPrice:100, candleClosed:true, closedCandleClose:'', timestamp:1e12 }).state, 'CONFIRMED');
});

test('terminal candidates are retained for 24 hours after Gemini stops reporting them', async () => {
  let payload = [{ model:'SR_REJECTION', side:'SELL', state:'NO_TRADE', entryZone:{low:1,high:2}, scoreBreakdown:{} }];
  let clock = 1_700_000_000_000;
  const monitor = createGeminiAutonomousMonitor({
    symbols:['EURUSD'], baseUrl:'http://x', now:() => clock,
    fetchImpl: async () => ({ ok:true, json: async () => ({ livePrice:1.5, systemResults:{ GEMINI:{ setupCandidates: payload } } }) }),
  });
  await monitor.runOnce();
  payload = [];
  await monitor.runOnce();
  assert.equal(Object.keys(monitor.getStatus().candidates).length, 1, 'NO_TRADE must survive the first drop');
  clock += 23 * 60 * 60 * 1000;
  await monitor.runOnce();
  assert.equal(Object.keys(monitor.getStatus().candidates).length, 1, 'still retained at 23h');
  clock += 2 * 60 * 60 * 1000;
  await monitor.runOnce();
  assert.equal(Object.keys(monitor.getStatus().candidates).length, 0, 'pruned after 24h');
});
