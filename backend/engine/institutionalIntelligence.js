/** Deterministic institutional context helpers. All calculations use candles supplied
 * by the caller only; no future bars or repainting. */
export function detectBreakerBlocks(candles = [], orderBlocks = [], atr = 0) {
  if (!Array.isArray(candles) || !Array.isArray(orderBlocks)) return [];
  const lastIndex = candles.length - 1;
  const breakers = [];
  for (const ob of orderBlocks) {
    const idx = Number(ob.idx ?? ob.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= lastIndex) continue;
    const bullish = ob.type === 'SUPPLY' || ob.type === 'Bearish OB';
    const breakOffset = candles.slice(idx + 1).findIndex(c => bullish ? c.close > ob.high : c.close < ob.low);
    if (breakOffset < 0) continue;
    const breakIndex = idx + 1 + breakOffset;
    const retestOffset = candles.slice(breakIndex + 1).findIndex(c => bullish
      ? c.low <= ob.high + atr * 0.15 && c.high >= ob.low && c.close > (ob.low + ob.high) / 2
      : c.high >= ob.low - atr * 0.15 && c.low <= ob.high && c.close < (ob.low + ob.high) / 2);
    if (retestOffset < 0) continue;
    const retestIndex = breakIndex + 1 + retestOffset;
    const afterRetest = candles.slice(retestIndex + 1);
    const low = Number(ob.low), high = Number(ob.high);
    const height = Math.max(high - low, Number.EPSILON);
    const invalidationOffset = afterRetest.findIndex(c => bullish ? Number(c.close) < low : Number(c.close) > high);
    const invalidated = invalidationOffset >= 0;
    let maxPenetration = 0;
    let mitigationIndex = null;
    afterRetest.forEach((c, offset) => {
      const candleLow = Number(c.low), candleHigh = Number(c.high);
      const intersects = candleLow <= high && candleHigh >= low;
      if (!intersects) return;
      // Bullish breaker is approached from above; bearish breaker from below.
      const depth = bullish
        ? Math.max(0, Math.min(1, (high - Math.max(low, candleLow)) / height))
        : Math.max(0, Math.min(1, (Math.min(high, candleHigh) - low) / height));
      if (depth > maxPenetration) { maxPenetration = depth; mitigationIndex = retestIndex + 1 + offset; }
    });
    // Ignore tiny boundary grazes (<=5% of zone depth) as non-meaningful mitigation.
    const meaningfulMitigation = maxPenetration > 0.05;
    const mitigationStatus = invalidated ? 'INVALIDATED'
      : maxPenetration >= 1 - 1e-9 ? 'FULLY_MITIGATED'
      : meaningfulMitigation ? 'PARTIALLY_MITIGATED' : 'FRESH';
    const mitigated = mitigationStatus === 'FULLY_MITIGATED';
    const barsSinceRetest = Math.max(0, lastIndex - retestIndex);
    const retestFresh = barsSinceRetest <= 3;
    const type = bullish ? 'BULLISH_BREAKER' : 'BEARISH_BREAKER';
    breakers.push({
      id: `BB-${ob.id || idx}`, type, name: bullish ? 'Bullish Breaker Block' : 'Bearish Breaker Block',
      low, high, mid: (low + high) / 2, midpoint: (low + high) / 2,
      sourceOrderBlock: ob.id || null, sourceIndex: idx, breakIndex, retestIndex,
      retestTime: candles[retestIndex]?.time ?? null, barsSinceRetest,
      status: invalidated ? 'INVALIDATED' : mitigated ? 'MITIGATED' : 'RETESTED',
      mitigationStatus, mitigationDepth: Number(maxPenetration.toFixed(4)),
      mitigated, mitigationIndex,
      invalidated, invalidationIndex: invalidated ? retestIndex + 1 + invalidationOffset : null,
      fresh: retestFresh && mitigationStatus === 'FRESH', retestFresh,
      close: candles[retestIndex].close,
    });
  }
  return breakers.slice(-8).reverse();
}

function pivotPools(candles) {
  const highs = [], lows = [];
  for (let i = Math.max(2, candles.length - 80); i < candles.length - 2; i++) {
    const c = candles[i];
    if (c.high > candles[i-1].high && c.high > candles[i-2].high && c.high > candles[i+1].high && c.high > candles[i+2].high) highs.push({ price: c.high, index: i, type: 'HIGH' });
    if (c.low < candles[i-1].low && c.low < candles[i-2].low && c.low < candles[i+1].low && c.low < candles[i+2].low) lows.push({ price: c.low, index: i, type: 'LOW' });
  }
  return [...highs, ...lows];
}

export function buildAdvancedLiquidity(candles = [], atr = 0, previous = {}) {
  if (!Array.isArray(candles) || candles.length < 8) return { poolsHigh: [], poolsLow: [], equalHighs: [], equalLows: [], swept: null, sweepDetail: null, targetAbove: null, targetBelow: null };
  const pools = pivotPools(candles);
  const tolerance = Math.max(atr * 0.25, Number.EPSILON);
  const cluster = side => {
    const points = pools.filter(p => p.type === side).sort((a,b) => a.price-b.price);
    const groups = [];
    for (const p of points) {
      let g = groups.find(x => Math.abs(x.price-p.price) <= tolerance);
      if (!g) groups.push(g = { price:p.price, touches:0, indices:[] });
      g.touches++; g.indices.push(p.index); g.price += (p.price-g.price)/g.touches;
    }
    return groups.map(g => ({ ...g, strength:g.touches >= 2 ? 'STRONG' : 'STANDARD', type:side === 'HIGH' ? 'BUY_SIDE' : 'SELL_SIDE' }));
  };
  const poolsHigh = cluster('HIGH'), poolsLow = cluster('LOW');
  const last = candles.at(-1), prev = candles.at(-2);
  const highLevels = [ ...poolsHigh.map(p => ({...p, source:'SWING_LIQUIDITY'})), ...(previous.pdh ? [{price:previous.pdh,touches:1,strength:'DAILY',type:'BUY_SIDE',source:'PDH'}] : []), ...(previous.pwh ? [{price:previous.pwh,touches:1,strength:'WEEKLY',type:'BUY_SIDE',source:'PWH'}] : []) ];
  const lowLevels = [ ...poolsLow.map(p => ({...p, source:'SWING_LIQUIDITY'})), ...(previous.pdl ? [{price:previous.pdl,touches:1,strength:'DAILY',type:'SELL_SIDE',source:'PDL'}] : []), ...(previous.pwl ? [{price:previous.pwl,touches:1,strength:'WEEKLY',type:'SELL_SIDE',source:'PWL'}] : []) ];
  let sweepDetail = null;
  for (const p of highLevels) if (last.high > p.price && last.close < p.price) { sweepDetail = { side:'BUY_SIDE', level:p.price, strength:p.strength, source:p.source || 'SWING_LIQUIDITY', closeBackInside:true, candleTime:last.time ?? null }; break; }
  if (!sweepDetail) for (const p of lowLevels) if (last.low < p.price && last.close > p.price) { sweepDetail = { side:'SELL_SIDE', level:p.price, strength:p.strength, source:p.source || 'SWING_LIQUIDITY', closeBackInside:true, candleTime:last.time ?? null }; break; }
  let breakoutDetail = null;
  if (!sweepDetail && prev) {
    const up = highLevels.find(p => prev.close <= p.price && last.close > p.price);
    const down = lowLevels.find(p => prev.close >= p.price && last.close < p.price);
    if (up) breakoutDetail = { direction:'BULLISH', level:up.price, source:up.source || 'SWING_LIQUIDITY', closeOutside:true, retestConfirmed:false, candleTime:last.time ?? null };
    else if (down) breakoutDetail = { direction:'BEARISH', level:down.price, source:down.source || 'SWING_LIQUIDITY', closeOutside:true, retestConfirmed:false, candleTime:last.time ?? null };
  }
  const current = last.close;
  const targetAbove = highLevels.filter(p=>p.price>current).sort((a,b)=>a.price-b.price)[0] || null;
  const targetBelow = lowLevels.filter(p=>p.price<current).sort((a,b)=>b.price-a.price)[0] || null;
  const rangeSlice = candles.slice(-20);
  const internalHigh = Math.max(...rangeSlice.map(c=>c.high));
  const internalLow = Math.min(...rangeSlice.map(c=>c.low));
  const internalPoolsHigh = poolsHigh.filter(p=>p.price<=internalHigh && p.price>=internalLow);
  const internalPoolsLow = poolsLow.filter(p=>p.price<=internalHigh && p.price>=internalLow);
  const externalPoolsHigh = poolsHigh.filter(p=>p.price>internalHigh);
  const externalPoolsLow = poolsLow.filter(p=>p.price<internalLow);
  const inducementPool = [...internalPoolsHigh,...internalPoolsLow].filter(p=>p.price!==current).sort((a,b)=>Math.abs(a.price-current)-Math.abs(b.price-current))[0] || null;
  return { poolsHigh, poolsLow, internalPoolsHigh, internalPoolsLow, externalPoolsHigh, externalPoolsLow, equalHighs:poolsHigh.filter(p=>p.touches>=2).map(p=>p.price), equalLows:poolsLow.filter(p=>p.touches>=2).map(p=>p.price), swept:sweepDetail?.side === 'BUY_SIDE' ? 'Buy-side' : sweepDetail?.side === 'SELL_SIDE' ? 'Sell-side' : null, sweepDetail, breakoutDetail, eventType:sweepDetail ? 'SWEEP' : breakoutDetail ? 'BREAKOUT' : 'NONE', targetAbove, targetBelow, previousDay:{high:previous.pdh??null,low:previous.pdl??null}, previousWeek:{high:previous.pwh??null,low:previous.pwl??null}, inducement: inducementPool ? {...inducementPool, classification:'INDUCEMENT_CANDIDATE'} : null };
}
