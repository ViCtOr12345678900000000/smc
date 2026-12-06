// engine/test.js
// Run: node backend/engine/test.js
// Guards the fixes in zones.js / structure.js / scoring.js / priceAction.js
import { runSMCEngine } from './index.js';
import { findOrderBlocks, findFVG } from './zones.js';
import { detectBOS_CHOCH, detectBreakoutRetest } from './structure.js';
import { buildScore, gradeFromScore } from './scoring.js';
import { analyzePriceAction } from './priceAction.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ FAIL: ${name} ${detail}`); }
}

function candle(time, o, h, l, c) { return { time, open: o, high: h, low: l, close: c }; }
function sideways(base = 100, n = 40) {
  const out = []; let p = base;
  for (let i = 0; i < n; i++) {
    const o = p; const c = o + (Math.sin(i) * 0.3);
    out.push(candle(i, o, Math.max(o, c) + 0.4, Math.min(o, c) - 0.4, c));
    p = c;
  }
  return out;
}
function run(name, candles, htf = 'Bullish') {
  const r = runSMCEngine(candles, 'TEST', htf);
  console.log(`\n=== ${name} ===\nStatus: ${r.status} | Score: ${r.score?.total}/20 | Trend: ${r.trend} | Dir: ${r.direction || '-'}\nReason: ${r.reason}`);
  return r;
}

// --- 1. Sideways must not trade ---
const t1 = run('TEST 1 — Sideways', sideways(100, 40));
check('Sideways = noTrade', t1.noTrade === true, `got noTrade=${t1.noTrade} status=${t1.status}`);
check('Sideways score < 12', (t1.score?.total ?? 99) < 12, `got ${t1.score?.total}`);

// --- 2. Wick only = NOT a break, NOT mitigation ---
const wick = sideways(100, 35);
wick.push(candle(35, 100, 105, 100, 100.2));
const t2 = run('TEST 2 — Wick Only', wick);
check('Wick only = no BOS/CHoCH', !t2.structure || t2.structure.valid === false, `got ${t2.structure?.type}`);

// Wick into OB = test, NOT mitigated (zones.js fix)
const obCandles = [
  ...sideways(100, 20),
  candle(20, 100, 100.5, 99.5, 99.8), // bearish OB candle
  candle(21, 99.8, 101, 99.8, 100.8), // bullish next
  candle(22, 100.8, 101, 100.2, 100.5), // wick dips into OB, close holds above OB low
];
const obs = findOrderBlocks(obCandles, { valid: true, direction: 'Bullish' });
check('OB survives wick touch', obs.length > 0 && !obs[0].mitigated, `got ${obs.length} obs, mitigated=${obs[0]?.mitigated}`);

// Close through OB = mitigated (zones.js fix)
const obDead = [...obCandles, candle(23, 100.5, 100.6, 99, 99.2)]; // close below OB low
const obsDead = findOrderBlocks(obDead, { valid: true, direction: 'Bullish' });
check('OB dies on close-through', obsDead.length === 0, `got ${obsDead.length} obs`);

// --- 3. Sweep + BOS ---
const sweep = sideways(100, 30);
sweep.push(candle(30, 100, 100.5, 97, 100.2));
sweep.push(candle(31, 100.2, 103, 100, 102.8));
sweep.push(candle(32, 102.8, 104, 102, 103.5));
const t3 = run('TEST 3 — Sweep + BOS', sweep);
check('Sweep detected', !!t3.liquidity?.swept || !!t3.liquidity?.liquiditySwept, `got ${JSON.stringify(t3.liquidity)}`);

// --- 4. FVG — wick touch survives, close-through dies ---
const fvgBase = [...sideways(100, 30), candle(30, 100, 100.5, 99, 100.2), candle(31, 100.2, 101, 100, 100.8), candle(32, 101.5, 102, 101.2, 101.8)];
const t4 = run('TEST 4 — FVG', fvgBase);
check('FVG found', (t4.fvgs?.length ?? 0) > 0, `got ${t4.fvgs?.length}`);

const fvgCandles = [
  candle(0, 100, 100.5, 99.5, 100),
  candle(1, 100, 100.2, 99.8, 100),
  candle(2, 101.5, 102, 101.2, 101.8), // gap: FVG 100.5 - 101.2
  candle(3, 101.8, 102, 100.8, 101.5), // wick into FVG, close holds above bottom
];
check('FVG survives wick touch', findFVG(fvgCandles).length > 0, `got ${findFVG(fvgCandles).length}`);
const fvgDead = [...fvgCandles, candle(4, 101.5, 101.6, 100, 100.2)]; // close below FVG bottom
check('FVG dies on close-through', findFVG(fvgDead).length === 0, `got ${findFVG(fvgDead).length}`);

// --- 5. BOS 3 candles ago still counts (structure.js fix) ---
const bosOld = [
  ...sideways(100, 30),
  candle(30, 100, 101, 99.5, 100.5),
  candle(31, 100.5, 102, 100, 101.8), // BOS close above swing high
  candle(32, 101.8, 102, 101, 101.5), // pullback, still above
  candle(33, 101.5, 101.8, 101.2, 101.4),
  candle(34, 101.4, 101.6, 101, 101.3),
];
const bosRes = detectBOS_CHOCH(bosOld);
check('BOS 3 candles ago still valid', bosRes.valid === true && bosRes.type.includes('BOS'), `got ${bosRes.type} valid=${bosRes.valid}`);

// --- 6. CHoCH vs BOS — break AGAINST trend = CHoCH, WITH trend = BOS ---
const downtrend = [];
let p = 110;
for (let i = 0; i < 30; i++) { const o = p; const c = o - 0.4; downtrend.push(candle(i, o, o + 0.3, c - 0.3, c)); p = c; }
downtrend.push(candle(30, p, p + 3, p - 0.2, p + 2.5)); // break up against downtrend
const choch = detectBOS_CHOCH(downtrend);
check('Break against trend = CHoCH', choch.type === 'CHOCH_BULLISH', `got ${choch.type}`);

// --- 7. Breakout-Retest — ATR-based, not fixed % ---
const brCandles = [...sideways(100, 20)];
for (let i = 20; i < 25; i++) brCandles.push(candle(i, 100 + i * 0.1, 101, 99, 100.5));
brCandles.push(candle(25, 100.5, 102, 100.4, 101.8)); // break
brCandles.push(candle(26, 101.8, 102, 100.9, 101.5)); // retest, hold
const br = detectBreakoutRetest(brCandles, 20, 0.8);
check('Breakout-Retest detected', br.isRetest === true, `got ${JSON.stringify(br)}`);

// --- 8. Scoring is now 20-point, not 16 ---
check('Grade 19 = A+', gradeFromScore(19) === 'A+', `got ${gradeFromScore(19)}`);
check('Grade 15 = A (not A+)', gradeFromScore(15) === 'A', `got ${gradeFromScore(15)}`);
check('Grade 13 = B', gradeFromScore(13) === 'B', `got ${gradeFromScore(13)}`);
check('Grade 9 = C', gradeFromScore(9) === 'C', `got ${gradeFromScore(9)}`);
check('Grade 5 = D', gradeFromScore(5) === 'D', `got ${gradeFromScore(5)}`);

// Weak displacement = 1, not 2 (scoring.js fix)
const weakScore = buildScore({ inZone: true, displacement: true, htfAligned: true, roomToTarget: true });
check('Weak displacement (bool) = 1, not 2', weakScore.breakdown.displacement === 1, `got ${weakScore.breakdown.displacement}`);
// Confirmed displacement = 2
const strongScore = buildScore({ inZone: true, displacement: { isDisplacement: true, confirmed: true }, htfAligned: true, roomToTarget: true, rr: 2.5 });
check('Confirmed displacement = 2', strongScore.breakdown.displacement === 2, `got ${strongScore.breakdown.displacement}`);
check('RR >= 2 = 2', strongScore.breakdown.rrQuality === 2, `got ${strongScore.breakdown.rrQuality}`);
// Low RR = 0
const lowRR = buildScore({ inZone: true, rr: 1.1 });
check('RR 1.1 = 0', lowRR.breakdown.rrQuality === 0, `got ${lowRR.breakdown.rrQuality}`);

// Mitigated OB/FVG = 0 (scoring.js fix)
const mitScore = buildScore({ fvg: { hasFVG: true, mitigated: true }, orderBlock: { hasOB: true, mitigated: true } });
check('Mitigated FVG+OB = 0', mitScore.breakdown.obFvg === 0, `got ${mitScore.breakdown.obFvg}`);

// --- 9. PriceAction feeds FVG/OB/displacement ---
const pa = analyzePriceAction(bosOld, { isForex: true });
check('PA returns structure', !!pa.structure, `got ${JSON.stringify(pa.structure)}`);

console.log(`\n${failed === 0 ? '✅ All tests passed' : `❌ ${failed} FAILED / ${passed} passed`}`);
process.exit(failed === 0 ? 0 : 1);
