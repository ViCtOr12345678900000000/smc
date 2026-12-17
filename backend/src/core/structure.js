/** Deterministic market-structure primitives. All inputs must be completed, normalized candles. */
const finite = Number.isFinite;

export function findSwings(candles, { left = 2, right = 2 } = {}) {
  if (!Array.isArray(candles) || left < 1 || right < 1) throw new TypeError('Valid candles and positive swing windows are required');
  const highs = [], lows = [];
  for (let i = left; i < candles.length - right; i++) {
    const window = candles.slice(i-left, i+right+1);
    if (window.every((c,j) => j === left || candles[i].high > c.high)) highs.push({ index:i, time:candles[i].time, price:candles[i].high });
    if (window.every((c,j) => j === left || candles[i].low < c.low)) lows.push({ index:i, time:candles[i].time, price:candles[i].low });
  }
  return { highs, lows };
}

export function detectStructureBreak(candles, swings) {
  if (!candles?.length) return { event:'NONE', direction:'NEUTRAL', reason:'NO_CANDLES' };
  const lastIndex = candles.length - 1, last = candles[lastIndex];
  const priorHigh = swings.highs.filter(s => s.index < lastIndex).at(-1);
  const priorLow = swings.lows.filter(s => s.index < lastIndex).at(-1);
  const up = priorHigh && last.close > priorHigh.price;
  const down = priorLow && last.close < priorLow.price;
  if (up && down) return { event:'AMBIGUOUS', direction:'NEUTRAL', reason:'BOTH_SIDES_BROKEN_ON_SAME_CANDLE' };
  if (up) return { event:'BOS', direction:'BULLISH', level:priorHigh.price, candleTime:last.time, brokenSwingIndex:priorHigh.index, reason:'COMPLETED_CLOSE_ABOVE_CONFIRMED_SWING_HIGH' };
  if (down) return { event:'BOS', direction:'BEARISH', level:priorLow.price, candleTime:last.time, brokenSwingIndex:priorLow.index, reason:'COMPLETED_CLOSE_BELOW_CONFIRMED_SWING_LOW' };
  return { event:'NONE', direction:'NEUTRAL', reason:'NO_CLOSE_BASED_BREAK_OF_CONFIRMED_SWING' };
}

export function calculateDisplacement(candles, atr, { bodyAtrMultiple = 1.0, closeLocation = 0.75 } = {}) {
  if (!candles?.length || !finite(atr) || atr <= 0) return { detected:false, reason:'ATR_UNAVAILABLE' };
  const c = candles.at(-1), range = c.high-c.low, body = Math.abs(c.close-c.open);
  if (range <= 0) return { detected:false, reason:'ZERO_RANGE' };
  const bodyAtr = body/atr, closePosition = (c.close-c.low)/range;
  const direction = c.close > c.open ? 'BULLISH' : c.close < c.open ? 'BEARISH' : 'NEUTRAL';
  const directionalClose = direction === 'BULLISH' ? closePosition >= closeLocation : direction === 'BEARISH' ? closePosition <= 1-closeLocation : false;
  return { detected:bodyAtr >= bodyAtrMultiple && directionalClose, direction, bodyAtr, closePosition, candleTime:c.time, reason:bodyAtr >= bodyAtrMultiple && directionalClose ? 'ATR_EXPANSION_WITH_DIRECTIONAL_CLOSE' : 'DISPLACEMENT_THRESHOLDS_NOT_MET' };
}

export function detectFairValueGaps(candles, { minGap = 0 } = {}) {
  const out=[];
  for (let i=2;i<candles.length;i++) {
    const a=candles[i-2], c=candles[i];
    if (c.low-a.high > minGap) out.push({ type:'BULLISH_FVG', direction:'BULLISH', lower:a.high, upper:c.low, midpoint:(a.high+c.low)/2, formedAt:c.time, candleIndex:i, status:'OPEN' });
    if (a.low-c.high > minGap) out.push({ type:'BEARISH_FVG', direction:'BEARISH', lower:c.high, upper:a.low, midpoint:(c.high+a.low)/2, formedAt:c.time, candleIndex:i, status:'OPEN' });
  }
  return out;
}

export function detectEqualLiquidity(swings, { tolerance = 0.0005, minTouches = 2 } = {}) {
  const cluster=(points, side)=>{
    const groups=[];
    for (const p of points) {
      let g=groups.find(x => Math.abs(p.price-x.mean)/Math.max(Math.abs(x.mean),1e-12) <= tolerance);
      if (!g) groups.push(g={prices:[],mean:p.price,touches:[]});
      g.touches.push({index:p.index,time:p.time,price:p.price});
      g.mean=g.touches.reduce((s,x)=>s+x.price,0)/g.touches.length;
    }
    return groups.filter(g=>g.touches.length>=minTouches).map(g=>({ type:side==='HIGH'?'BUY_SIDE_LIQUIDITY':'SELL_SIDE_LIQUIDITY', price:g.mean, touches:g.touches.length, swingIndices:g.touches.map(x=>x.index), firstSeen:g.touches[0].time, lastSeen:g.touches.at(-1).time }));
  };
  return [...cluster(swings.highs,'HIGH'),...cluster(swings.lows,'LOW')];
}

export function detectLiquiditySweeps(candles, swings, { tolerance = 0 } = {}) {
  if (!candles.length) return [];
  const c=candles.at(-1), idx=candles.length-1, events=[];
  const highs=swings.highs.filter(s=>s.index<idx), lows=swings.lows.filter(s=>s.index<idx);
  const high=highs.at(-1), low=lows.at(-1);
  if (high && c.high>high.price+tolerance && c.close<high.price) events.push({type:'BUY_SIDE_SWEEP',direction:'BEARISH',level:high.price,candleTime:c.time,wickBeyond:c.high-high.price,closeBackInside:true});
  if (low && c.low<low.price-tolerance && c.close>low.price) events.push({type:'SELL_SIDE_SWEEP',direction:'BULLISH',level:low.price,candleTime:c.time,wickBeyond:low.price-c.low,closeBackInside:true});
  return events;
}

export function classifyStructure(swings, breakEvent) {
  const h=swings.highs, l=swings.lows;
  let bias='UNKNOWN';
  if (h.length>=2 && l.length>=2) {
    const hh=h.at(-1).price>h.at(-2).price, hl=l.at(-1).price>l.at(-2).price;
    const lh=h.at(-1).price<h.at(-2).price, ll=l.at(-1).price<l.at(-2).price;
    if(hh&&hl) bias='BULLISH'; else if(lh&&ll) bias='BEARISH'; else bias='RANGE_OR_MIXED';
  }
  let event='NONE';
  if(breakEvent.event==='BOS') event= bias==='UNKNOWN'||bias==='RANGE_OR_MIXED'||bias===breakEvent.direction ? 'BOS' : 'CHoCH_CANDIDATE';
  return { bias, event, break:breakEvent };
}


/** Determine whether an FVG remains open, has been partially/fully mitigated, or invalidated. */
export function assessFvgLifecycle(candles, gaps) {
  return gaps.map(g => {
    const later = candles.slice(g.candleIndex + 1);
    let status = 'OPEN', mitigation = 'NONE', invalidatedAt = null, firstMitigatedAt = null;
    for (const c of later) {
      const invalid = g.direction === 'BULLISH' ? c.close < g.lower : c.close > g.upper;
      if (invalid) { status = 'INVALIDATED'; invalidatedAt = c.time; break; }
      const touched = g.direction === 'BULLISH' ? c.low <= g.upper : c.high >= g.lower;
      const full = g.direction === 'BULLISH' ? c.low <= g.lower : c.high >= g.upper;
      if (touched && !firstMitigatedAt) firstMitigatedAt = c.time;
      if (full) { status = 'MITIGATED'; mitigation = 'FULL'; }
      else if (touched && status !== 'MITIGATED') { status = 'PARTIALLY_MITIGATED'; mitigation = 'PARTIAL'; }
    }
    return { ...g, status, mitigation, firstMitigatedAt, invalidatedAt,
      lifecycleMethod: 'SUBSEQUENT_COMPLETED_CANDLE_WICK_AND_CLOSE_RULES' };
  });
}

/** Premium/discount is measured against a visible swing dealing range, not an assumed institutional zone. */
export function calculatePremiumDiscount(swings, price) {
  if (!Number.isFinite(price) || swings.highs.length === 0 || swings.lows.length === 0)
    return { status: 'NOT_ESTABLISHED', reason: 'CONFIRMED_RANGE_BOUNDARIES_UNAVAILABLE' };
  const high = Math.max(...swings.highs.slice(-5).map(x => x.price));
  const low = Math.min(...swings.lows.slice(-5).map(x => x.price));
  if (!(high > low) || price < low || price > high)
    return { status: 'NOT_ESTABLISHED', reason: 'PRICE_OUTSIDE_OR_INVALID_DEALING_RANGE', rangeHigh: high, rangeLow: low };
  const equilibrium = (high + low) / 2;
  return { status: 'ESTABLISHED', rangeHigh: high, rangeLow: low, equilibrium,
    position: price > equilibrium ? 'PREMIUM' : price < equilibrium ? 'DISCOUNT' : 'EQUILIBRIUM',
    normalizedPosition: (price - low) / (high - low), methodology: 'LAST_FIVE_CONFIRMED_SWING_EXTREMES' };
}

/** Compares independently computed timeframe analyses; it does not infer missing timeframe data. */
export function compareTimeframeStructure(contexts) {
  const valid = Object.entries(contexts ?? {}).filter(([,v]) => v?.status === 'ANALYZED' && v?.structure?.bias);
  if (!valid.length) return { status: 'NOT_ESTABLISHED', alignment: 'UNKNOWN', reason: 'NO_VALID_TIMEFRAME_STRUCTURE' };
  const directions = valid.map(([timeframe, v]) => ({ timeframe, bias: v.structure.bias }));
  const directional = directions.filter(x => ['BULLISH','BEARISH'].includes(x.bias));
  const unique = [...new Set(directional.map(x => x.bias))];
  return { status: 'ANALYZED', alignment: unique.length > 1 ? 'CONFLICTED' : unique.length === 1 ? 'ALIGNED' : 'NON_DIRECTIONAL',
    directionalContexts: directions, missingOrInvalidTimeframes: Object.keys(contexts ?? {}).filter(k => !valid.some(([t]) => t === k)),
    note: 'Timeframe alignment is context, not a standalone trade confirmation.' };
}

/** Conservative location mapping from latest displacement + preceding opposing candle. Not an entry signal. */
export function detectOrderBlock(candles, displacement, { lookback=8 }={}) {
  if (!displacement.detected) return null;
  const end=candles.length-1, start=Math.max(0,end-lookback);
  for(let i=end-1;i>=start;i--){
    const c=candles[i], opposing=displacement.direction==='BULLISH'?c.close<c.open:c.close>c.open;
    if(opposing) return { type:displacement.direction==='BULLISH'?'BULLISH_ORDER_BLOCK':'BEARISH_ORDER_BLOCK', direction:displacement.direction, lower:c.low, upper:c.high, formedAt:c.time, sourceIndex:i, confirmationTime:candles[end].time, status:'UNMITIGATED_CANDIDATE', methodology:'LAST_OPPOSING_CANDLE_BEFORE_DISPLACEMENT' };
  }
  return null;
}

export function buildReactionZones(candles, swings, gaps, orderBlock) {
  const zones={bullish:[],bearish:[]};
  const push=(direction,z)=>zones[direction==='BULLISH'?'bullish':'bearish'].push(z);
  for(const s of swings.lows.slice(-3)) push('BULLISH',{type:'SWING_DEMAND_CANDIDATE',lower:s.price,upper:s.price,formedAt:s.time,sourceIndex:s.index,status:'LOCATION_ONLY'});
  for(const s of swings.highs.slice(-3)) push('BEARISH',{type:'SWING_SUPPLY_CANDIDATE',lower:s.price,upper:s.price,formedAt:s.time,sourceIndex:s.index,status:'LOCATION_ONLY'});
  for(const g of gaps.slice(-10)) push(g.direction,{...g,status:'LOCATION_ONLY'});
  if(orderBlock) push(orderBlock.direction,{...orderBlock,status:'LOCATION_ONLY'});
  for(const side of ['bullish','bearish']) zones[side].sort((a,b)=>b.formedAt-a.formedAt);
  return zones;
}

export function analyzeMarketStructure(candles, options={}) {
  if (!Array.isArray(candles) || candles.length<8) return { status:'INSUFFICIENT_DATA', reason:'AT_LEAST_8_COMPLETED_CANDLES_REQUIRED', candleCount:candles?.length??0 };
  if(candles.some((c,i)=>!finite(c.time)||!['open','high','low','close'].every(k=>finite(c[k]))||(i&&c.time<=candles[i-1].time))) return {status:'INVALID_DATA',reason:'CANDLES_MUST_BE_VALID_AND_STRICTLY_ORDERED'};
  const {calculateATR}=options;
  const swings=findSwings(candles,options.swingWindow??{});
  const breakEvent=detectStructureBreak(candles,swings);
  const structure=classifyStructure(swings,breakEvent);
  const atr=calculateATR?calculateATR(candles,options.atrPeriod??14):null;
  const displacement=calculateDisplacement(candles,atr,options.displacement??{});
  const gaps=assessFvgLifecycle(candles,detectFairValueGaps(candles,options.fvg??{}));
  const liquidity=detectEqualLiquidity(swings,options.liquidity??{});
  const sweeps=detectLiquiditySweeps(candles,swings);
  const orderBlock=detectOrderBlock(candles,displacement,options.orderBlock??{});
  const premiumDiscount=calculatePremiumDiscount(swings,candles.at(-1).close);
  return {status:'ANALYZED',methodologyVersion:'pti-structure-1.5.0',candleCount:candles.length,latestCompletedCandleTime:candles.at(-1).time,atr,swings,structure,displacement,liquidity,sweeps,fairValueGaps:gaps,orderBlock,premiumDiscount,reactionZones:buildReactionZones(candles,swings,gaps,orderBlock),limitations:['Reaction zones are candidate locations, not trade signals.','Swing points are only confirmed after the configured right-side bars exist.','BOS/CHoCH labels are structural candidates and require strategy-level context.','Volume and order-flow confirmation are not inferred when unavailable.','Order blocks remain candidates until independently validated by strategy-specific retest and response rules.','Premium/discount describes location within a measured range; it is not a directional forecast.']};
}
