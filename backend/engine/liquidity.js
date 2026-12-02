export function findLiquidity(candles, swings, tolerancePct = 0.05) {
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
  const findEqual = (arr) => {
    const pairs = [];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      if (!arr[i].price || !arr[j].price) continue;
      const diffPct = Math.abs(arr[i].price - arr[j].price) / arr[i].price * 100;
      if (diffPct <= tolerancePct) pairs.push({ price: (arr[i].price + arr[j].price) / 2 });
    }
    return pairs;
  };
  const equalHighs = findEqual(highs);
  const equalLows = findEqual(lows);
  const last5 = (candles || []).slice(-5);
  let swept = null, sweepDetail = null;
  for (const eq of equalHighs) {
    const sc = last5.find(c => c.high > eq.price && c.close < eq.price);
    if (sc) { swept = 'Buy-side'; sweepDetail = { level: eq.price, type: 'Buy-side Sweep' }; break; }
  }
  if (!swept) for (const eq of equalLows) {
    const sc = last5.find(c => c.low < eq.price && c.close > eq.price);
    if (sc) { swept = 'Sell-side'; sweepDetail = { level: eq.price, type: 'Sell-side Sweep' }; break; }
  }

  // NEW: Sweep + Reversal as its own entry model
  // Sweep wick beyond level, then close back inside + next candle confirms reversal
  let sweepReversal = { isReversal: false, type: null, level: null, direction: null };
  if (candles && candles.length >= 3) {
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    // Bearish sweep reversal: swept buy-side high, then closed back below + bearish close
    for (const eq of equalHighs) {
      if (prev.high > eq.price && prev.close < eq.price && last.close < prev.close) {
        sweepReversal = { isReversal: true, type: 'Buy-side Sweep Reversal', level: eq.price, direction: 'Bearish' };
        break;
      }
    }
    if (!sweepReversal.isReversal) for (const eq of equalLows) {
      if (prev.low < eq.price && prev.close > eq.price && last.close > prev.close) {
        sweepReversal = { isReversal: true, type: 'Sell-side Sweep Reversal', level: eq.price, direction: 'Bullish' };
        break;
      }
    }
  }

  return { buySide: highs[highs.length-1]?.price ?? null, sellSide: lows[lows.length-1]?.price ?? null, equalHighs: equalHighs.map(e=>e.price), equalLows: equalLows.map(e=>e.price), swept, sweepDetail, liquiditySwept: !!swept, sweepReversal };
}