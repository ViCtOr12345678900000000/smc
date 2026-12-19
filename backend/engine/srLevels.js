import { stableZoneId } from './zoneIdentity.js';
// Evidence-weighted structural support/resistance from confirmed swing pivots.
// Levels are zones (ATR-bounded), not single-tick predictions. A wick alone never breaks a level.
const n = (v) => Number(v);
const high = c => n(c?.high ?? c?.h);
const low = c => n(c?.low ?? c?.l);
const close = c => n(c?.close ?? c?.c);
const open = c => n(c?.open ?? c?.o);

export function getATR(candles = [], period = 14) {
  const rows = (candles || []).filter(c => c?.complete !== false && Number.isFinite(high(c)) && Number.isFinite(low(c)) && Number.isFinite(close(c)));
  if (rows.length < 2) return 0;
  const sample = rows.slice(-period - 1);
  const tr = [];
  for (let i = 1; i < sample.length; i++) {
    tr.push(Math.max(high(sample[i]) - low(sample[i]), Math.abs(high(sample[i]) - close(sample[i-1])), Math.abs(low(sample[i]) - close(sample[i-1]))));
  }
  return tr.length ? tr.reduce((a,b)=>a+b,0)/tr.length : 0;
}

function confirmedPivots(rows, side, wing = 3) {
  const out = [];
  const start = Math.max(wing, rows.length - 260);
  for (let i = start; i < rows.length - wing; i++) {
    const p = side === 'RESISTANCE' ? high(rows[i]) : low(rows[i]);
    if (!Number.isFinite(p)) continue;
    let pivot = true;
    for (let j=i-wing; j<=i+wing; j++) {
      if (j===i) continue;
      const v = side === 'RESISTANCE' ? high(rows[j]) : low(rows[j]);
      if (side === 'RESISTANCE' ? v >= p : v <= p) { pivot=false; break; }
    }
    if (!pivot) continue;
    // Measure the strongest directional close departure in the next six completed bars.
    const after = rows.slice(i+1, Math.min(rows.length, i+7));
    const departure = after.reduce((best,c)=> side === 'RESISTANCE'
      ? Math.max(best, p-close(c)) : Math.max(best, close(c)-p), 0);
    // A pivot is structurally meaningful only if price actually moved away from it.
    out.push({ price:p, idx:i, departure:Math.max(0,departure) });
  }
  return out;
}

function countDistinctReactions(rows, side, midpoint, band, pivotIndices) {
  // Count separated visits, not every candle in one continuous test.
  const excluded = new Set(pivotIndices);
  let touches = 0, inVisit = false, lastVisit = -99;
  for (let i=0;i<rows.length;i++) {
    if (excluded.has(i)) continue;
    const c=rows[i];
    const intersects = side==='RESISTANCE'
      ? high(c)>=midpoint-band && low(c)<=midpoint+band
      : low(c)<=midpoint+band && high(c)>=midpoint-band;
    if (intersects) {
      if (!inVisit && i-lastVisit>=3) { touches++; lastVisit=i; }
      inVisit=true;
    } else inVisit=false;
  }
  return touches;
}

function buildFrame(candles, tf, currentPrice, symbol = 'UNKNOWN') {
  const rows = (candles || []).filter(c => c?.complete !== false && Number.isFinite(high(c)) && Number.isFinite(low(c)) && Number.isFinite(close(c)));
  if (rows.length < 30) return [];
  const atr = getATR(rows,14);
  const tolerance = Math.max(atr * 0.45, Math.abs(currentPrice || close(rows.at(-1))) * 0.00015);
  const band = Math.max(atr * 0.18, Math.abs(currentPrice || close(rows.at(-1))) * 0.00006);
  const levels = [];
  for (const type of ['RESISTANCE','SUPPORT']) {
    // Cluster after collecting all qualified pivots. Anchor each cluster to its
    // first (lowest-price) pivot so a chain of nearby pivots cannot drift into
    // one oversized band merely because each neighbour is within tolerance.
    const pivots = confirmedPivots(rows,type,3)
      .filter(pivot => atr > 0 && pivot.departure >= atr * 0.55)
      .sort((a,b) => a.price - b.price || a.idx - b.idx);
    let group = null;
    for (const pivot of pivots) {
      if (!group || pivot.price - group.anchorPrice > tolerance) {
        group = { type, anchorPrice: pivot.price, pivots: [] };
        levels.push(group);
      }
      group.pivots.push(pivot);
    }
    for (const cluster of levels.filter(item => item.type === type)) {
      cluster.price = cluster.pivots.reduce((sum,pivot)=>sum+pivot.price,0) / cluster.pivots.length;
    }
  }
  const lastIndex=rows.length-1;
  const result=levels.map((g,i)=>{
    const indices=g.pivots.map(p=>p.idx);
    const age=lastIndex-Math.max(...indices);
    const maxDeparture=Math.max(...g.pivots.map(p=>p.departure),0);
    const departureATR=atr>0?maxDeparture/atr:0;
    const recency=Math.max(0,1-age/260);
    const distinctTouches=countDistinctReactions(rows,g.type,g.price,band,indices);
    const totalTouches=g.pivots.length+distinctTouches;
    const repeatedScore=Math.min(4,Math.max(0,totalTouches-1))*1.5;
    const departureScore=Math.min(4,departureATR)*1.5;
    const structuralScore=Math.min(2,g.pivots.length>=2?2:g.pivots.length===1?1:0);
    const score=Math.round(Math.min(10,repeatedScore+departureScore+recency+structuralScore));
    const lastTwo=rows.slice(-2).map(close);
    const buffer=atr*0.12;
    const broken=g.type==='RESISTANCE' ? lastTwo.length===2 && lastTwo.every(v=>v>g.price+buffer) : lastTwo.length===2 && lastTwo.every(v=>v<g.price-buffer);
    const retestRows=rows.slice(-3);
    const retestHeld=broken && (g.type==='RESISTANCE'
      ? retestRows.some(c=>low(c)<=g.price+band && close(c)>g.price && close(c)>open(c))
      : retestRows.some(c=>high(c)>=g.price-band && close(c)<g.price && close(c)<open(c)));
    const status=retestHeld?'FLIPPED':broken?'BROKEN':'ACTIVE';
    const type=status==='FLIPPED'?(g.type==='RESISTANCE'?'SUPPORT':'RESISTANCE'):g.type;
    const major=score>=7 && departureATR>=1.0 && (totalTouches>=2 || g.pivots.length>=2);
    const anchorPivot = g.pivots.reduce((best, pivot) => !best || pivot.idx < best.idx ? pivot : best, null);
    const direction = g.type === 'RESISTANCE' ? 'Bearish' : 'Bullish';
    const id = stableZoneId({ symbol, timeframe: tf, direction, zoneType: g.type, originCandle: rows[anchorPivot?.idx], originContext: rows, anchor: `CLUSTER_ANCHOR:${Number(g.anchorPrice).toPrecision(14)}` });
    return {id,price:g.price,midpoint:g.price,type,originalType:g.type,tf,timeframe:tf,originTime:rows[anchorPivot?.idx]?.time ?? rows[anchorPivot?.idx]?.timestamp ?? null,touches:totalTouches,pivotTouches:g.pivots.length,reactionTouches:distinctTouches,ageCandles:age,departureATR:+departureATR.toFixed(2),score,strength:score>=8?'VERY_STRONG':score>=6?'STRONG':score>=4?'MEDIUM':'WEAK',classification:major?'MAJOR':'MINOR',low:g.price-band,high:g.price+band,band,status,broken,statusReason:retestHeld?'Break accepted and retest held; level role flipped':broken?'Two completed closes beyond level; awaiting/failed retest':'No accepted break',source:'CONFIRMED_SWING_CLUSTER',evidence:{pivotIndices:indices,pivotTouches:g.pivots.length,departureATR:+departureATR.toFixed(2),recencyCandles:age,distinctReactionTouches:distinctTouches,totalTouches,clusterAnchor:g.anchorPrice}};
  }).filter(z=>z.departureATR>=0.55)
    .sort((a,b)=>b.score-a.score || a.ageCandles-b.ageCandles).slice(0,10);
  return result;
}

export function findStaticLevels(candles, tf, tolerancePct = 0.002, atr = null) {
  return buildFrame(candles,tf,close((candles||[]).at(-1)));
}

export function checkBreak(level,candles,atr=null){
  const rows=(candles||[]).filter(c=>c?.complete!==false);
  if(rows.length<2||!level)return false;
  const a=close(rows.at(-1)),b=close(rows.at(-2)),buffer=(atr??getATR(rows))*0.12;
  return level.originalType==='RESISTANCE'||level.type==='RESISTANCE' ? a>level.price+buffer&&b>level.price+buffer : a<level.price-buffer&&b<level.price-buffer;
}

export function buildStaticSR({weekly=[],daily=[],h4=[],fourH=[],h1=[],currentPrice,symbol='UNKNOWN'}={}) {
  const fourHour=h4.length?h4:fourH;
  const weeklyLevels=buildFrame(weekly,'1W',currentPrice,symbol);
  const dailyLevels=buildFrame(daily,'1D',currentPrice,symbol);
  const h4Levels=buildFrame(fourHour,'4H',currentPrice,symbol);
  const h1Levels=buildFrame(h1,'1H',currentPrice,symbol);
  const all=[...weeklyLevels,...dailyLevels,...h4Levels,...h1Levels];
  const active=all.filter(z=>z.status==='ACTIVE'||z.status==='FLIPPED');
  const pick=(tf,side)=>active.filter(z=>z.tf===tf&&z.type===side).sort((a,b)=>Math.abs(a.price-currentPrice)-Math.abs(b.price-currentPrice))[0]||null;
  const immediate={above:active.filter(z=>z.price>currentPrice).sort((a,b)=>a.price-b.price)[0]||null,below:active.filter(z=>z.price<currentPrice).sort((a,b)=>b.price-a.price)[0]||null};
  const fmt=z=>z?`${z.tf} ${z.type} ${z.price.toFixed(2)} (${z.touches} touches, ${z.strength})`:'None';
  return {weekly:weeklyLevels,daily:dailyLevels,h4:h4Levels,h1:h1Levels,immediate,nearest:{weeklyAbove:pick('1W','RESISTANCE'),weeklyBelow:pick('1W','SUPPORT'),dailyAbove:pick('1D','RESISTANCE'),dailyBelow:pick('1D','SUPPORT'),h4Above:pick('4H','RESISTANCE'),h4Below:pick('4H','SUPPORT')},slimHints:{weekly:weeklyLevels.map(fmt).join(' | ')||'None',daily:dailyLevels.map(fmt).join(' | ')||'None',h4:h4Levels.map(fmt).join(' | ')||'None',h1:h1Levels.map(fmt).join(' | ')||'None',immediateAbove:fmt(immediate.above),immediateBelow:fmt(immediate.below),invalidated:all.filter(z=>z.status==='BROKEN').map(z=>`${z.tf} ${z.originalType} ${z.price.toFixed(2)} — broken; retest assessment required`).join(' | ')||'None'}};
}
export default buildStaticSR;
