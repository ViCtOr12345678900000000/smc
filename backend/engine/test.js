import { runSMCEngine } from './index.js';
function candle(time,o,h,l,c){ return {time,open:o,high:h,low:l,close:c}; }
function sideways(base=100,n=40){ const out=[]; let p=base; for(let i=0;i<n;i++){ const o=p; const c=o+(Math.sin(i)*0.3); out.push(candle(i,o,Math.max(o,c)+0.4,Math.min(o,c)-0.4,c)); p=c; } return out; }
function run(name,candles,htf='Bullish'){ const r=runSMCEngine(candles,'TEST',htf); console.log(`\n=== ${name} ===\nStatus: ${r.status} | Score: ${r.score?.total}/14 | Trend: ${r.trend} | Dir: ${r.direction||'-'}\nReason: ${r.reason}`); return r; }
const t1=run('TEST 1 — Sideways', sideways(100,40)); console.assert(t1.noTrade===true,'FAIL 1');
const wick=sideways(100,35); wick.push(candle(35,100,105,100,100.2)); const t2=run('TEST 2 — Wick Only', wick); console.assert(!t2.structure||t2.structure.valid===false,'FAIL 2');
const sweep=sideways(100,30); sweep.push(candle(30,100,100.5,97,100.2)); sweep.push(candle(31,100.2,103,100,102.8)); sweep.push(candle(32,102.8,104,102,103.5)); const t3=run('TEST 3 — Sweep + BOS', sweep); console.assert(t3.liquidity?.swept,'FAIL 3');
const fvgReal=[candle(0,100,100.5,99,100.2),candle(1,100.2,101,100,100.8),candle(2,101.5,102,101.2,101.8)]; const t4=run('TEST 4 — FVG', [...sideways(100,30),...fvgReal]); console.assert(t4.fvgs?.length>0,'FAIL 4');
console.log('\n✅ Tests done if no FAIL above');