import { isBullish, isBearish, body, range } from './utils.js';

function isMitigatedOB(ob, candlesAfter) {
  for (const x of candlesAfter) {
    if (ob.type === 'Bullish OB' && x.close < ob.low) return true;
    if (ob.type === 'Bearish OB' && x.close > ob.high) return true;
    const mid = (ob.high + ob.low) / 2;
    if (ob.type === 'Bullish OB' && x.close < mid && body(x) > range(ob) * 0.5) return true;
    if (ob.type === 'Bearish OB' && x.close > mid && body(x) > range(ob) * 0.5) return true;
  }
  return false;
}

function isMitigatedFVG(fvg, candlesAfter) {
  for (const x of candlesAfter) {
    if (fvg.type === 'Bullish FVG' && x.close < fvg.bottom) return true;
    if (fvg.type === 'Bearish FVG' && x.close > fvg.top) return true;
  }
  return false;
}

// INTEGRATED FIX: was findOrderBlocks(candles, structureEvent) — required { valid, direction }.
// Callers pass 3 shapes: { valid, direction }, 'Bullish' string, or nothing. All 3 returned [] before except the first.
// Now normalises all 3. No direction = search BOTH directions, caller filters.
function normaliseDirection(structureEvent) {
  if (!structureEvent) return null;
  if (typeof structureEvent === 'string') {
    const s = structureEvent.toLowerCase();
    if (s.includes('bull') || s.includes('buy') || s.includes('long')) return 'Bullish';
    if (s.includes('bear') || s.includes('sell') || s.includes('short')) return 'Bearish';
    return null;
  }
  if (typeof structureEvent === 'object') {
    // If caller passed { valid: false }, respect it — no OBs from invalid structure.
    if (structureEvent.valid === false) return 'INVALID';
    const d = structureEvent.direction || structureEvent.dir || structureEvent.bias || '';
    const s = String(d).toLowerCase();
    if (s.includes('bull') || s.includes('buy') || s.includes('long')) return 'Bullish';
    if (s.includes('bear') || s.includes('sell') || s.includes('short')) return 'Bearish';
    return null;
  }
  return null;
}

export function findOrderBlocks(candles, structureEvent, opts = {}) {
  if (!Array.isArray(candles) || candles.length < 5) return [];
  const dir = normaliseDirection(structureEvent);
  if (dir === 'INVALID') return [];
  // dir === null = no direction given → search both, caller picks by structure. Never return [] on a valid chart.
  const wantBullish = dir === null || dir === 'Bullish';
  const wantBearish = dir === null || dir === 'Bearish';
  const obs = [];
  for (let i = candles.length - 2; i > Math.max(0, candles.length - 60); i--) {
    const c = candles[i], next = candles[i + 1];
    if (!c || !next) continue;
    if (wantBullish && isBearish(c) && isBullish(next)) {
      const after = candles.slice(i + 1);
      const mitigated = isMitigatedOB({ type: 'Bullish OB', high: c.high, low: c.low }, after);
      // INTEGRATED FIX: was after.filter(...).length — counted every candle inside the zone as a touch.
      // Now distinct visits: candle enters zone after being outside.
      let touches = 0, wasInside = false;
      for (const x of after) {
        const inside = x.low <= c.high && x.low >= c.low;
        if (inside && !wasInside) touches++;
        wasInside = inside;
      }
      obs.push({ type: 'Bullish OB', high: c.high, low: c.low, midpoint: (c.high + c.low) / 2, index: i, time: c.time, status: mitigated ? 'mitigated' : 'fresh', mitigated, touches });
    }
    if (wantBearish && isBullish(c) && isBearish(next)) {
      const after = candles.slice(i + 1);
      const mitigated = isMitigatedOB({ type: 'Bearish OB', high: c.high, low: c.low }, after);
      let touches = 0, wasInside = false;
      for (const x of after) {
        const inside = x.high >= c.low && x.high <= c.high;
        if (inside && !wasInside) touches++;
        wasInside = inside;
      }
      obs.push({ type: 'Bearish OB', high: c.high, low: c.low, midpoint: (c.high + c.low) / 2, index: i, time: c.time, status: mitigated ? 'mitigated' : 'fresh', mitigated, touches });
    }
    if (obs.filter(o => !o.mitigated).length >= 3) break;
  }
  // Fresh first. opts.includeMitigated = true keeps breakers for findBreakerBlocks.
  if (opts.includeMitigated) return obs.slice(0, 6);
  return obs.filter(o => !o.mitigated).slice(0, 3);
}

export function findBreakerBlocks(candles, orderBlocks) {
  const out = [];
  for (const ob of orderBlocks || []) {
    const after = candles.slice(ob.index + 1);
    const recent = after.slice(-30);
    const broke = ob.type === 'Bearish OB' ? recent.some(c => c.close > ob.high) : recent.some(c => c.close < ob.low);
    if (!broke) continue;
    const breakerType = ob.type === 'Bearish OB' ? 'Bullish Breaker' : 'Bearish Breaker';
    const reMitigated = isMitigatedOB({ type: breakerType, high: ob.high, low: ob.low }, recent);
    if (!reMitigated) out.push({ ...ob, type: breakerType, status: 'fresh', mitigated: false });
  }
  return out;
}

export function findFVG(candles) {
  if (!Array.isArray(candles) || candles.length < 3) return [];
  const fvgs = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const a = candles[i - 1], b = candles[i], c = candles[i + 1];
    if (c.low > a.high) {
      const fvg = { type: 'Bullish FVG', top: c.low, bottom: a.high, low: a.high, high: c.low, midpoint: (c.low + a.high) / 2, index: i, time: b.time, status: 'fresh' };
      fvg.mitigated = isMitigatedFVG(fvg, candles.slice(i + 2));
      if (!fvg.mitigated) fvgs.push(fvg);
    }
    if (c.high < a.low) {
      const fvg = { type: 'Bearish FVG', top: a.low, bottom: c.high, low: c.high, high: a.low, midpoint: (a.low + c.high) / 2, index: i, time: b.time, status: 'fresh' };
      fvg.mitigated = isMitigatedFVG(fvg, candles.slice(i + 2));
      if (!fvg.mitigated) fvgs.push(fvg);
    }
  }
  return fvgs.slice(-5);
}

export function findIFVG(candles, fvgs) {
  if (!Array.isArray(fvgs)) return [];
  return fvgs.map(fvg => {
    const after = candles.slice(fvg.index + 2);
    const violated = fvg.type === 'Bullish FVG' ? after.some(c => c.close < fvg.bottom) : after.some(c => c.close > fvg.top);
    return violated ? { ...fvg, type: fvg.type.includes('Bullish') ? 'Bearish IFVG' : 'Bullish IFVG', status: 'inverted' } : null;
  }).filter(Boolean);
}

export function calcATR(candles, period = 14) {
  if (!candles || candles.length < period + 1) return 0;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const prev = candles[i - 1], cur = candles[i];
    sum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
  }
  return sum / period;
}

export function findSRZones(candles, atr) {
  if (!candles || candles.length < 30 || !atr) return [];
  const swingHighs = []; const swingLows = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const h = candles[i].high, l = candles[i].low;
    if (h > candles[i-1].high && h > candles[i-2].high && h > candles[i+1].high && h > candles[i+2].high) swingHighs.push({ price: h, index: i, time: candles[i].time });
    if (l < candles[i-1].low && l < candles[i-2].low && l < candles[i+1].low && l < candles[i+2].low) swingLows.push({ price: l, index: i, time: candles[i].time });
  }
  const cluster = (levels, type) => {
    const zones = [];
    for (const s of [...levels].sort((a,b) => a.price - b.price)) {
      const found = zones.find(z => Math.abs(s.price - z.price) <= atr * 0.5);
      if (found) { found.touches += 1; found.price = (found.price * (found.touches - 1) + s.price) / found.touches; found.lastTouch = s.index; }
      else zones.push({ price: s.price, type, touches: 1, lastTouch: s.index, time: s.time });
    }
    return zones.filter(z => z.touches >= 2);
  };
  const resistance = cluster(swingHighs, 'RESISTANCE');
  const support = cluster(swingLows, 'SUPPORT');
  const currentPrice = candles[candles.length - 1].close;
  return [...resistance, ...support].sort((a,b) => b.touches - a.touches).slice(0, 4).map(z => ({
    ...z,
    type: z.price > currentPrice ? 'RESISTANCE' : 'SUPPORT',
    top: z.price + atr * 0.3, bottom: z.price - atr * 0.3, midpoint: z.price, high: z.price + atr * 0.3, low: z.price - atr * 0.3,
    strength: z.touches >= 3 ? 'STRONG' : 'MEDIUM', status: 'fresh',
  }));
}

export function checkSRConfluence(activeZone, srZones, atr, direction) {
  if (!activeZone || !srZones?.length || !atr) return { atSR: false, zone: null, touches: 0 };
  for (const sr of srZones) {
    if (direction === 'Bullish' && sr.type !== 'SUPPORT') continue;
    if (direction === 'Bearish' && sr.type !== 'RESISTANCE') continue;
    if (Math.abs(activeZone.midpoint - sr.price) <= atr * 0.8) return { atSR: true, zone: sr, touches: sr.touches, strength: sr.strength, type: sr.type };
  }
  return { atSR: false, zone: null, touches: 0 };
}

export function checkSRRejection(candles, srZones, atr) {
  if (!candles?.length || !srZones?.length || !atr) return { rejected: false, type: null, zone: null };
  const last = candles[candles.length - 1];
  if (!last) return { rejected: false };
  for (const sr of srZones) {
    const wickedInto = sr.type === 'SUPPORT' ? last.low <= sr.top && last.low >= sr.bottom - atr * 0.2 : last.high >= sr.bottom && last.high <= sr.top + atr * 0.2;
    if (!wickedInto) continue;
    if (sr.type === 'SUPPORT' && last.close > last.open && last.close > sr.price) return { rejected: true, type: 'Bullish', zone: sr, direction: 'Bullish', reason: `Rejected from Support ${sr.price.toFixed(2)} (${sr.touches}x)` };
    if (sr.type === 'RESISTANCE' && last.close < last.open && last.close < sr.price) return { rejected: true, type: 'Bearish', zone: sr, direction: 'Bearish', reason: `Rejected from Resistance ${sr.price.toFixed(2)} (${sr.touches}x)` };
  }
  return { rejected: false, type: null, zone: null };
}
