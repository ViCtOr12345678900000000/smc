// Engine regression tests. Run from backend: npm test
import { runSMCEngine } from './index.js';
import { findOrderBlocks, findFVG } from './zones.js';
import { detectBOS_CHOCH, detectBreakoutRetest } from './structure.js';
import { buildScore, gradeFromScore, scoreSetup } from './scoring.js';
import { getSessionContext } from './utils.js';
import { getATR } from './liquidity.js';
import { analyzePriceAction } from './priceAction.js';
import { findLiquidity } from './liquidity.js';
import { updateLifecycle, splitScannerSignals, deriveLifecycleState } from './signalLifecycle.js';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function candle(time, open, high, low, close) { return { time, open, high, low, close, complete: true }; }
function sideways(base = 100, n = 40) {
  const out = []; let p = base;
  for (let i = 0; i < n; i++) {
    const open = p; const close = open + Math.sin(i) * 0.3;
    out.push(candle(i, open, Math.max(open, close) + 0.4, Math.min(open, close) - 0.4, close));
    p = close;
  }
  return out;
}

console.log('\nSMC / Price Action regression suite');

// 1. Low-quality/ranging market must not propose an executable trade.
const rangeResult = runSMCEngine(sideways(), 'TEST', 'Bullish');
check('Range market is marked noTrade', rangeResult.noTrade === true);
check('Range market has no executable entry', rangeResult.entry == null && rangeResult.sl == null);
check('Range score stays below proposal threshold', (rangeResult.score?.total ?? 99) < 75);
check('Score breakdown sums to the reported score', Math.abs(Object.values(rangeResult.score?.breakdown || {}).reduce((a,b)=>a+Number(b||0),0) - Number(rangeResult.score?.total||0)) < 0.02);
check('Directional score excludes duplicate local support/resistance category', !Object.hasOwn(rangeResult.score?.breakdown || {}, 'supportResistance'));
check('Directional score is explicitly distinguished from execution readiness', String(rangeResult.analysis?.score?.meaning || '').includes('not an executable-trade') && !!rangeResult.analysis?.executionReadiness);
const withLiveCandle = [...sideways(100, 40), { ...candle(40, 100, 999, 1, 900), complete: false }];
const closedOnlyResult = runSMCEngine(withLiveCandle, 'TEST', 'Neutral');
check('Incomplete candle is excluded from Engine decision', closedOnlyResult.price === sideways(100, 40).at(-1).close);

// 2. Wick-only breach must not be promoted to a valid structure break.
const wickOnly = sideways(100, 35);
wickOnly.push(candle(35, 100, 105, 100, 100.2));
const wickResult = runSMCEngine(wickOnly, 'TEST', 'Bullish');
check('Wick-only event is not a valid BOS', wickResult.structure?.valid !== true);

// 3. Order-block mitigation: a shallow wick test survives; a close through the far edge kills it.
const obCandles = [
  ...sideways(100, 20),
  candle(20, 100, 100.5, 99.5, 99.8),
  candle(21, 99.8, 101, 99.8, 100.8),
  candle(22, 100.8, 101, 100.2, 100.5),
];
const obs = findOrderBlocks(obCandles, { valid: true, direction: 'Bullish' });
check('OB survives shallow wick retest', obs.length > 0 && obs[0].mitigated === false);
const obsDead = findOrderBlocks([...obCandles, candle(23, 100.5, 100.6, 98.9, 99.2)], { valid: true, direction: 'Bullish' });
check('OB is removed after decisive close-through', obsDead.length === 0);

// 4. FVG mitigation is tested against the exact zone, not unrelated gaps elsewhere in the series.
const fvgBase = [
  candle(0, 100, 100.5, 99.5, 100),
  candle(1, 100, 100.2, 99.8, 100),
  candle(2, 101.5, 102, 101.2, 101.8),
];
const freshFvgs = findFVG(fvgBase);
const targetFvg = freshFvgs.find(f => Math.abs(f.bottom - 100.5) < 1e-8 && Math.abs(f.top - 101.2) < 1e-8);
check('Bullish FVG is detected', !!targetFvg);
const afterWick = findFVG([...fvgBase, candle(3, 101.8, 102, 100.8, 101.5)]);
check('FVG survives wick into zone', afterWick.some(f => Math.abs(f.bottom - 100.5) < 1e-8 && Math.abs(f.top - 101.2) < 1e-8));
const afterClose = findFVG([...fvgBase, candle(3, 101.5, 101.6, 100, 100.2)]);
check('FVG is removed after close through far edge', !afterClose.some(f => Math.abs(f.bottom - 100.5) < 1e-8 && Math.abs(f.top - 101.2) < 1e-8));

// 5. Liquidity sweep is based on wick beyond a pool and close back inside.
const liqCandles = sideways(100, 30);
liqCandles.push(candle(30, 104, 106, 103.5, 104));
const liquidity = findLiquidity(liqCandles, {
  highs: [{ index: 20, price: 105 }],
  lows: [{ index: 21, price: 95 }],
});
check('Buy-side liquidity sweep detected', liquidity.swept === 'Buy-side' && liquidity.liquiditySwept === true);

// 6. Structural helpers return explicit valid/invalid contracts.
const structure = detectBOS_CHOCH(sideways(100, 40));
check('No confirmed break returns valid=false', structure.valid === false);
check('No confirmed break returns NONE', structure.type === 'NONE');

// 7. Breakout retest: close above a range, then bullish retest near the broken boundary.
const breakoutCandles = [];
for (let i = 0; i < 20; i++) breakoutCandles.push(candle(i, 100, 101, 99, 100.2));
for (let i = 20; i < 25; i++) breakoutCandles.push(candle(i, 100.2, 100.8, 99.8, 100.3));
breakoutCandles.push(candle(25, 100.3, 102, 100.2, 101.8));
breakoutCandles.push(candle(26, 101.0, 102, 100.9, 101.5));
const breakout = detectBreakoutRetest(breakoutCandles, 20, 0.8);
check('ATR-tolerant breakout retest detected', breakout.isRetest === true && breakout.direction === 'Bullish', JSON.stringify(breakout));

// 8. Score contract and bounded component values.
check('Grade 95 = A+', gradeFromScore(95) === 'A+');
check('Grade 75 = A', gradeFromScore(75) === 'A');
check('Grade 65 = B', gradeFromScore(65) === 'B');
check('Grade 45 = C', gradeFromScore(45) === 'C');
check('Grade 25 = D', gradeFromScore(25) === 'D');

const constrainedScore = scoreSetup({ htfContext: 2, srLocation: 2, structure: 2, liquidity: 2, obFvg: 2, displacement: 2, candleConfirmation: 2, ltfConfirmation: 2, targetSpace: 2, rrQuality: 2, injectedBonus: 2 });
check('Scoring ignores unrecognised keys and remains capped at 100', constrainedScore.total === 100 && Object.keys(constrainedScore.breakdown).length === 10);
const opposingStructureScore = buildScore({ structure: { bos: true, direction: 'Bullish', trend: 'UPTREND' }, direction: 'SELL' });
check('Opposing BOS does not earn directional structure points', opposingStructureScore.breakdown.structure === 0);
const winterSession = getSessionContext(Date.parse('2026-01-15T12:30:00Z'));
const summerSession = getSessionContext(Date.parse('2026-07-15T12:30:00Z'));
check('Session classification uses supplied historical timestamp', winterSession.name === 'LONDON' && summerSession.name === 'LONDON_NY_OVERLAP');
const atrCandles = [
  { high: 11, low: 9, close: 10 }, { high: 12, low: 10, close: 11 },
  { high: 20, low: 10, close: 19 }, { high: 20, low: 19, close: 19.5 },
];
check('ATR honours requested lookback period', Math.abs(getATR(atrCandles, 1) - 1) < 1e-8 && Math.abs(getATR(atrCandles, 2) - 5.5) < 1e-8);
const weakScore = buildScore({ inZone: true, displacement: true, htfAligned: true, roomToTarget: true });
check('Boolean displacement is partial evidence', weakScore.breakdown.displacement === 5);
const strongScore = buildScore({ inZone: true, displacement: { isDisplacement: true, confirmed: true }, htfAligned: true, roomToTarget: true, rr: 2.5 });
check('Confirmed displacement earns full evidence', strongScore.breakdown.displacement === 10);
check('RR >= 2 receives full RR score', strongScore.breakdown.rrQuality === 10);
const lowRR = buildScore({ inZone: true, rr: 1.1 });
check('RR above 1R receives base RR-quality points', lowRR.breakdown.rrQuality === 5);
const mitigatedScore = buildScore({ fvg: { hasFVG: true, mitigated: true }, orderBlock: { hasOB: true, mitigated: true } });
check('Mitigated OB/FVG do not score as fresh confluence', mitigatedScore.breakdown.obFvg === 0);

// 9. PA analyzer and lifecycle state contracts.
const pa = analyzePriceAction(sideways(100, 40), { isForex: true });
check('Price Action analyzer returns structure result', !!pa && typeof pa === 'object' && 'structure' in pa);
const pendingSl = updateLifecycle({ side: 'BUY', entry: 100, sl: 95, tp1: 110, tp2: 115, status: 'CONFIRMED' }, 94, { candleClosed: false });
check('Intrabar SL wick is pending, not invalidated', pendingSl.status === 'PENDING_SL' && pendingSl.lifecycle === 'LIVE');
const closedSl = updateLifecycle({ side: 'BUY', entry: 100, sl: 95, tp1: 110, tp2: 115, status: 'CONFIRMED' }, 94, { candleClosed: true, closedCandleClose: 94 });
check('Closed candle beyond SL invalidates signal', closedSl.status === 'INVALIDATED');
const split = splitScannerSignals([{ status: 'PENDING_SL' }, { status: 'TP1_HIT', lifecycle: 'PREVIOUSLY_CONFIRMED' }]);
check('Pending states stay in live scanner', split.live.length === 1 && split.prevConfirmed.length === 1);
check('Lifecycle identifies approaching locations', deriveLifecycleState({ hasLocation: true }) === 'APPROACHING');
check('Lifecycle identifies a touched but unconfirmed location', deriveLifecycleState({ hasLocation: true, touched: true }) === 'TESTING');
check('Lifecycle prioritises invalidation', deriveLifecycleState({ confirmed: true, invalidated: true }) === 'INVALIDATED');

console.log(`\n${failed ? `${failed} FAILED / ${passed} passed` : `All ${passed} tests passed`}`);
process.exitCode = failed ? 1 : 0;
