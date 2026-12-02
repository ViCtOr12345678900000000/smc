import { isBullish, isBearish } from './utils.js';

export function findOrderBlocks(candles, structureEvent) {
  if (!structureEvent || !structureEvent.valid) return [];
  const obs = [];
  const isBullishSetup = structureEvent.direction === 'Bullish';
  // Spec 3: last opposing candle before displacement, search last 30 candles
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
  // Spec 3: Do not classify every opposing candle as OB. Only return fresh OBs.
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