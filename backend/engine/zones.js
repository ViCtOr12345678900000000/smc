import { isBullish, isBearish } from './utils.js';

export function findOrderBlocks(candles, structureEvent) {
  if (!structureEvent || !structureEvent.valid) return [];
  const obs = [];
  const isBullishSetup = structureEvent.direction === 'Bullish';
  for (let i = candles.length - 2; i > Math.max(0, candles.length - 30); i--) {
    const c = candles[i], next = candles[i + 1];
    if (isBullishSetup && isBearish(c) && isBullish(next)) {
      const mitigated = candles.slice(i + 1).some(x => x.low <= c.high && x.low >= c.low);
      obs.push({ type: 'Bullish OB', high: c.high, low: c.low, midpoint: (c.high + c.low) / 2, index: i, time: c.time, status: mitigated ? 'mitigated' : 'fresh', mitigated });
      break;
    }
    if (!isBullishSetup && isBullish(c) && isBearish(next)) {
      const mitigated = candles.slice(i + 1).some(x => x.high >= c.low && x.high <= c.high);
      obs.push({ type: 'Bearish OB', high: c.high, low: c.low, midpoint: (c.high + c.low) / 2, index: i, time: c.time, status: mitigated ? 'mitigated' : 'fresh', mitigated });
      break;
    }
  }
  return obs.filter(o => !o.mitigated);
}
export function findBreakerBlocks(candles, orderBlocks) {
  const out = [];
  for (const ob of orderBlocks) {
    const after = candles.slice(ob.index + 1);
    if (ob.type === 'Bearish OB' && after.some(c => c.close > ob.high)) out.push({ ...ob, type: 'Bullish Breaker', status: 'fresh' });
    if (ob.type === 'Bullish OB' && after.some(c => c.close < ob.low)) out.push({ ...ob, type: 'Bearish Breaker', status: 'fresh' });
  }
  return out;
}
export function findFVG(candles) {
  const fvgs = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const a = candles[i - 1], b = candles[i], c = candles[i + 1];
    if (c.low > a.high) {
      const fvg = { type: 'Bullish FVG', top: c.low, bottom: a.high, low: a.high, high: c.low, midpoint: (c.low + a.high) / 2, index: i, time: b.time, status: 'fresh' };
      fvg.mitigated = candles.slice(i + 2).some(x => x.low <= fvg.top && x.low >= fvg.bottom);
      if (!fvg.mitigated) fvgs.push(fvg);
    }
    if (c.high < a.low) {
      const fvg = { type: 'Bearish FVG', top: a.low, bottom: c.high, low: c.high, high: a.low, midpoint: (a.low + c.high) / 2, index: i, time: b.time, status: 'fresh' };
      fvg.mitigated = candles.slice(i + 2).some(x => x.high >= fvg.bottom && x.high <= fvg.top);
      if (!fvg.mitigated) fvgs.push(fvg);
    }
  }
  return fvgs;
}
export function findIFVG(candles, fvgs) {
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
    for (const s of levels.sort((a,b) => a.price - b.price)) {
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
    // FIX: Above price = Resistance, Below = Support — no matter where swing came from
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