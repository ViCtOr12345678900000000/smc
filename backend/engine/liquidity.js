// backend/engine/liquidity.js
// UPGRADED: ATR tolerance, every recent swing = pool (equal = stronger), sweep = wick + close back + confirmation.

export function getATR(candles, period = 14) {
  const closed = (candles || []).filter(c => c && c.complete !== false);
  if (closed.length < 2 || !Number.isFinite(Number(period)) || period < 1) return 0;
  const trs = [];
  for (let i = 1; i < closed.length; i++) {
    const h = Number(closed[i].high), l = Number(closed[i].low), pc = Number(closed[i - 1].close);
    if (![h, l, pc].every(Number.isFinite) || h < l) continue;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  const sample = trs.slice(-Math.floor(period));
  return sample.length ? sample.reduce((sum, value) => sum + value, 0) / sample.length : 0;
}

export function findLiquidity(candles, swings, tolerancePct = 0.05, atr = null, livePrice = null) {
  candles = (candles || []).filter(c => c && c.complete !== false && c.closed !== false && c.isClosed !== false && c._stale !== true);
  let list = [];
  if (Array.isArray(swings)) list = swings;
  else if (swings && Array.isArray(swings.highs)) {
    list = [
      ...swings.highs.map(s => ({ ...s, type: 'HIGH' })),
      ...(swings.lows || []).map(s => ({ ...s, type: 'LOW' })),
    ];
  }
  const highs = list.filter(s => s.type === 'HIGH');
  const lows = list.filter(s => s.type === 'LOW');

  // FIXED: was fixed 0.05%. Now ATR-based — 0.3 ATR counts as "equal" on any pair.
  const atrVal = atr ?? getATR(candles, 14);
  const tolFor = (price) => atrVal ? atrVal * 0.3 : Math.abs(price) * (tolerancePct / 100);

  // Cluster equal highs/lows — FIXED: was O(n²) pairs with duplicates. Now cluster, running average.
  const clusterEqual = (arr) => {
    const clusters = [];
    for (const s of [...arr].sort((a, b) => a.price - b.price)) {
      if (!s.price) continue;
      const found = clusters.find(c => Math.abs(c.price - s.price) <= tolFor(s.price));
      if (found) {
        found.touches += 1;
        found.price = (found.price * (found.touches - 1) + s.price) / found.touches;
      } else {
        clusters.push({ price: s.price, touches: 1 });
      }
    }
    return clusters.filter(c => c.touches >= 2);
  };

  const equalHighs = clusterEqual(highs);
  const equalLows = clusterEqual(lows);

  // FIXED: was equal-only. Now every recent swing is a pool — equal pools are just stronger.
  // Recent = last 30 candles, so a 200-candle-old swing isn't "liquidity" anymore.
  const recentIdx = (candles?.length || 0) - 30;
  const recentHighs = highs.filter(h => (h.index ?? 0) >= recentIdx);
  const recentLows = lows.filter(l => (l.index ?? 0) >= recentIdx);
  // Pool = { price, touches, strength } — equal = 2+ touches = STRONG, single = MEDIUM
  const poolsHigh = [
    ...equalHighs.map(e => ({ price: e.price, touches: e.touches, strength: 'STRONG' })),
    ...recentHighs.filter(h => !equalHighs.some(e => Math.abs(e.price - h.price) <= tolFor(h.price)))
      .map(h => ({ price: h.price, touches: 1, strength: 'MEDIUM' })),
  ].sort((a, b) => b.price - a.price);
  const poolsLow = [
    ...equalLows.map(e => ({ price: e.price, touches: e.touches, strength: 'STRONG' })),
    ...recentLows.filter(l => !equalLows.some(e => Math.abs(e.price - l.price) <= tolFor(l.price)))
      .map(l => ({ price: l.price, touches: 1, strength: 'MEDIUM' })),
  ].sort((a, b) => a.price - b.price);

  const last5 = (candles || []).slice(-5);
  const referencePrice = Number.isFinite(Number(livePrice)) ? Number(livePrice) : Number(candles.at(-1)?.close);

  // Sweep = wick beyond a pool + completed close back inside. Prefer the
  // nearest swept pool to avoid selecting a distant historical level first.
  let swept = null, sweepDetail = null;
  const sweptCandidates = [];
  for (let i = Math.max(0, candles.length - 5); i < candles.length; i++) {
    const candle = candles[i];
    for (const pool of poolsHigh) if (Number(candle.high) > pool.price && Number(candle.close) < pool.price)
      sweptCandidates.push({ side: 'Buy-side', pool, candle, index: i });
    for (const pool of poolsLow) if (Number(candle.low) < pool.price && Number(candle.close) > pool.price)
      sweptCandidates.push({ side: 'Sell-side', pool, candle, index: i });
  }
  sweptCandidates.sort((a,b) => b.index-a.index || Math.abs(referencePrice-a.pool.price)-Math.abs(referencePrice-b.pool.price));
  if (sweptCandidates.length) {
    const chosen = sweptCandidates[0]; swept = chosen.side;
    sweepDetail = { level: chosen.pool.price, type: `${chosen.side} Sweep`, strength: chosen.pool.strength,
      touches: chosen.pool.touches, candleIndex: chosen.index, candlesAgo: candles.length-1-chosen.index,
      candleTime: chosen.candle.time ?? chosen.candle.timestamp ?? null,
      confirmation: 'COMPLETED_CANDLE_CLOSED_BACK_INSIDE' };
  }

  const above = poolsHigh.filter(p => p.price > referencePrice).sort((a,b) => a.price-b.price);
  const below = poolsLow.filter(p => p.price < referencePrice).sort((a,b) => b.price-a.price);
  const target = (pool, side) => pool ? { ...pool, side, distance: Math.abs(pool.price-referencePrice), distanceATR: atrVal>0 ? +(Math.abs(pool.price-referencePrice)/atrVal).toFixed(2) : null } : null;
  // Sweep + Reversal — FIXED: was only prev candle. Now sweep in last 3 candles + confirmation candle after it.
  let sweepReversal = { isReversal: false, type: null, level: null, direction: null };
  if (candles && candles.length >= 3) {
    const checkPool = (pool, isHigh) => {
      for (let i = candles.length - 3; i < candles.length; i++) {
        const sweepCandle = candles[i];
        const confirmCandle = candles[i + 1];
        if (!sweepCandle || !confirmCandle) continue;
        const sweptIt = isHigh
          ? sweepCandle.high > pool.price && sweepCandle.close < pool.price
          : sweepCandle.low < pool.price && sweepCandle.close > pool.price;
        if (!sweptIt) continue;
        // Confirmation: close in reversal direction AND body > 50% of sweep candle body (not just 0.01)
        const sweepBody = Math.abs(sweepCandle.close - sweepCandle.open);
        const confirmBody = Math.abs(confirmCandle.close - confirmCandle.open);
        const confirmDir = isHigh
          ? confirmCandle.close < sweepCandle.close && confirmCandle.close < confirmCandle.open
          : confirmCandle.close > sweepCandle.close && confirmCandle.close > confirmCandle.open;
        if (confirmDir && confirmBody > Math.max(sweepBody * 0.3, atrVal * 0.2)) {
          return { isReversal: true, type: isHigh ? 'Buy-side Sweep Reversal' : 'Sell-side Sweep Reversal', level: pool.price, direction: isHigh ? 'Bearish' : 'Bullish', strength: pool.strength };
        }
      }
      return null;
    };
    for (const pool of poolsHigh) {
      const r = checkPool(pool, true);
      if (r) { sweepReversal = r; break; }
    }
    if (!sweepReversal.isReversal) for (const pool of poolsLow) {
      const r = checkPool(pool, false);
      if (r) { sweepReversal = r; break; }
    }
  }

  return {
    buySide: highs[highs.length - 1]?.price ?? null,
    sellSide: lows[lows.length - 1]?.price ?? null,
    equalHighs: equalHighs.map(e => e.price),
    equalLows: equalLows.map(e => e.price),
    // NEW: full pools so caller / Gemini can see MEDIUM pools too
    poolsHigh,
    poolsLow,
    swept,
    sweepDetail,
    liquiditySwept: !!swept,
    sweepReversal,
    referencePrice: Number.isFinite(referencePrice) ? referencePrice : null,
    nearestBuySideLiquidity: target(above[0], 'BUY_SIDE'),
    nearestSellSideLiquidity: target(below[0], 'SELL_SIDE'),
    liquidityTargets: { above: above.slice(0, 5).map(p => target(p, 'BUY_SIDE')), below: below.slice(0, 5).map(p => target(p, 'SELL_SIDE')) },
    sweepFreshness: sweepDetail ? { candlesAgo: sweepDetail.candlesAgo, fresh: sweepDetail.candlesAgo <= 2 } : null,
  };
}
