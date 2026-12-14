// Market-location framework: support/resistance and directional reaction zones are
// derived independently from OB/BB/FVG. A location is never a signal by itself.
const num = (v) => Number.isFinite(Number(v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const candle = (c, k) => Number(c?.[k] ?? c?.[k[0]]);

export function calculateATR(candles = [], period = 14) {
  const rows = candles.filter(c => num(c?.high) && num(c?.low) && num(c?.close));
  if (rows.length < 2) return 0;
  const sample = rows.slice(-period - 1);
  const tr = [];
  for (let i = 1; i < sample.length; i++) {
    const h = candle(sample[i], 'high'), l = candle(sample[i], 'low'), pc = candle(sample[i - 1], 'close');
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return tr.length ? tr.reduce((a,b)=>a+b,0)/tr.length : 0;
}

function pivotAt(rows, i, side, wing = 3) {
  const value = candle(rows[i], side === 'high' ? 'high' : 'low');
  for (let j = i - wing; j <= i + wing; j++) {
    if (j === i || j < 0 || j >= rows.length) continue;
    const other = candle(rows[j], side === 'high' ? 'high' : 'low');
    if (side === 'high' ? other > value : other < value) return false;
  }
  return true;
}

function clusterLevels(rows, side, atr, tf) {
  const start = Math.max(3, rows.length - 220);
  const tol = Math.max(atr * 0.35, Math.abs(candle(rows.at(-1), 'close')) * 0.00015);
  const clusters = [];
  for (let i = start; i < rows.length - 3; i++) {
    if (!pivotAt(rows, i, side, 3)) continue;
    const price = candle(rows[i], side);
    let group = clusters.find(g => Math.abs(g.price - price) <= tol);
    if (!group) { group = { price, touches: 0, indices: [], source: side === 'high' ? 'SWING_HIGH_CLUSTER' : 'SWING_LOW_CLUSTER' }; clusters.push(group); }
    group.touches++;
    group.price += (price - group.price) / group.touches;
    group.indices.push(i);
  }
  return clusters.map((g, i) => {
    const band = Math.max(atr * 0.22, Math.abs(g.price) * 0.00008);
    const type = side === 'high' ? 'RESISTANCE' : 'SUPPORT';
    return { id: `${tf}-${type}-${i}`, type, direction: side === 'high' ? 'Bearish' : 'Bullish', low: g.price - band, high: g.price + band, price: g.price, midpoint: g.price, touches: g.touches, tf, source: g.source, strength: g.touches >= 4 ? 'STRONG' : g.touches >= 3 ? 'MEDIUM' : 'WEAK' };
  });
}

function rejectionFor(zone, rows) {
  const c = rows.at(-1), p = rows.at(-2);
  if (!c || !p) return { rejected: false, direction: 'Neutral', reason: 'Insufficient closed candles' };
  const o = candle(c,'open'), h = candle(c,'high'), l = candle(c,'low'), cl = candle(c,'close');
  const range = Math.max(h-l, 1e-12), body = Math.abs(cl-o);
  const lowerWick = Math.min(o,cl)-l, upperWick = h-Math.max(o,cl);
  const intersects = l <= zone.high && h >= zone.low;
  const bull = zone.direction === 'Bullish' && intersects && cl > o && lowerWick/range >= 0.30 && (cl-l)/range >= 0.62;
  const bear = zone.direction === 'Bearish' && intersects && cl < o && upperWick/range >= 0.30 && (h-cl)/range >= 0.62;
  const prevClose = candle(p,'close');
  const bullFollow = bull && cl > prevClose;
  const bearFollow = bear && cl < prevClose;
  return { rejected: !!(bullFollow || bearFollow), direction: bullFollow ? 'Bullish' : bearFollow ? 'Bearish' : 'Neutral', reason: bullFollow ? 'Closed bullish rejection at zone with lower-wick recovery and follow-through' : bearFollow ? 'Closed bearish rejection at zone with upper-wick rejection and follow-through' : intersects ? 'Zone tested but no qualifying directional rejection yet' : 'No current zone interaction', candleTime: c.time ?? c.timestamp ?? null };
}

function buildReactionOriginZones(rows, atr, tf) {
  const zones=[]; const start=Math.max(3,rows.length-220);
  for(let i=start;i<rows.length-4;i++){
    const c=rows[i], o=candle(c,'open'), h=candle(c,'high'), l=candle(c,'low'), cl=candle(c,'close');
    const range=Math.max(h-l,1e-12), lower=Math.min(o,cl)-l, upper=h-Math.max(o,cl);
    if(pivotAt(rows,i,'low',3) && lower/range>=0.28){
      const follow=rows.slice(i+1,Math.min(rows.length,i+6));
      const lift=follow.length?Math.max(...follow.map(x=>candle(x,'close')))-l:0;
      if(lift>=atr*0.5){
        const zone={id:`${tf}-BULL-RZ-${i}`,type:'BULLISH_REACTION',direction:'Bullish',name:'Bullish reaction zone',low:l,high:Math.min(o,cl),midpoint:(l+Math.min(o,cl))/2,tf,source:'WICK_REJECTION_ORIGIN',originIndex:i,touches:0,strength:lift>=atr? 'STRONG':'MEDIUM'};
        zones.push(zone);
      }
    }
    if(pivotAt(rows,i,'high',3) && upper/range>=0.28){
      const follow=rows.slice(i+1,Math.min(rows.length,i+6));
      const drop=follow.length?h-Math.min(...follow.map(x=>candle(x,'close'))):0;
      if(drop>=atr*0.5){
        const zone={id:`${tf}-BEAR-RZ-${i}`,type:'BEARISH_REACTION',direction:'Bearish',name:'Bearish reaction zone',low:Math.max(o,cl),high:h,midpoint:(Math.max(o,cl)+h)/2,tf,source:'WICK_REJECTION_ORIGIN',originIndex:i,touches:0,strength:drop>=atr?'STRONG':'MEDIUM'};
        zones.push(zone);
      }
    }
  }
  // Deduplicate overlapping origin boxes, preserving the freshest/strongest origin.
  const out=[];
  for(const z of zones.reverse()){
    const overlap=out.find(x=>x.direction===z.direction && z.low<=x.high && z.high>=x.low);
    if(!overlap) out.push(z);
  }
  return out.slice(0,12);
}


export function buildFallbackReactionZones(rows, atr, tf) {
  // Always map the latest confirmed swing high and swing low as provisional
  // reaction-origin locations when stricter wick/displacement detection finds none.
  const start = Math.max(3, rows.length - 220);
  const candidates = [];
  for (let i = rows.length - 4; i >= start; i--) {
    if (!candidates.some(z => z.direction === 'Bullish') && pivotAt(rows, i, 'low', 3)) {
      const o = candle(rows[i], 'open'), c = candle(rows[i], 'close'), low = candle(rows[i], 'low');
      const high = Math.min(o, c);
      if (Number.isFinite(low) && Number.isFinite(high) && high > low) candidates.push({
        id: `${tf}-BULL-RZ-FALLBACK-${i}`, type: 'BULLISH_REACTION', direction: 'Bullish',
        name: 'Bullish swing reaction zone', low, high, midpoint: (low + high) / 2,
        tf, source: 'SWING_ORIGIN_FALLBACK', originIndex: i, touches: 0,
        strength: 'PROVISIONAL', validated: false, validationStatus: 'UNVALIDATED',
      });
    }
    if (!candidates.some(z => z.direction === 'Bearish') && pivotAt(rows, i, 'high', 3)) {
      const o = candle(rows[i], 'open'), c = candle(rows[i], 'close'), high = candle(rows[i], 'high');
      const low = Math.max(o, c);
      if (Number.isFinite(low) && Number.isFinite(high) && high > low) candidates.push({
        id: `${tf}-BEAR-RZ-FALLBACK-${i}`, type: 'BEARISH_REACTION', direction: 'Bearish',
        name: 'Bearish swing reaction zone', low, high, midpoint: (low + high) / 2,
        tf, source: 'SWING_ORIGIN_FALLBACK', originIndex: i, touches: 0,
        strength: 'PROVISIONAL', validated: false, validationStatus: 'UNVALIDATED',
      });
    }
    if (candidates.length === 2) break;
  }
  return candidates;
}

function evaluateZone(zone, rows, price, atr) {
  const last = rows.at(-1), prev = rows.at(-2);
  const d = price < zone.low ? zone.low-price : price > zone.high ? price-zone.high : 0;
  const touched = rows.slice(-3).some(c => candle(c,'low') <= zone.high && candle(c,'high') >= zone.low);
  const buffer = Math.max(atr * 0.12, 0);
  const lastClose = last ? candle(last,'close') : price;
  const prevClose = prev ? candle(prev,'close') : lastClose;
  const brokenUp = (zone.type === 'RESISTANCE' || zone.type === 'BEARISH_REACTION') && lastClose > zone.high + buffer && prevClose > zone.high + buffer;
  const brokenDown = (zone.type === 'SUPPORT' || zone.type === 'BULLISH_REACTION') && lastClose < zone.low - buffer && prevClose < zone.low - buffer;
  const bullishRetest = (zone.type === 'RESISTANCE' || zone.type === 'BEARISH_REACTION') && prevClose > zone.high + buffer && candle(last,'low') <= zone.high + buffer && lastClose > zone.high;
  const bearishRetest = (zone.type === 'SUPPORT' || zone.type === 'BULLISH_REACTION') && prevClose < zone.low - buffer && candle(last,'high') >= zone.low - buffer && lastClose < zone.low;
  const rejection = rejectionFor(zone, rows);
  let status = 'FAR';
  if (bullishRetest || bearishRetest) status = 'BREAKOUT_RETEST_CONFIRMED';
  else if (brokenUp || brokenDown) status = 'BROKEN';
  else if (rejection.rejected) status = 'REJECTED';
  else if (touched) status = 'TESTING';
  else if (atr && d <= atr * 2) status = 'APPROACHING';
  return { ...zone, status, lifecycle: status, distanceToPrice: +d.toFixed(6), distanceATR: atr ? +(d/atr).toFixed(2) : null, rejection, breakoutDirection: bullishRetest || brokenUp ? 'Bullish' : bearishRetest || brokenDown ? 'Bearish' : null, breakoutRetestConfirmed: !!(bullishRetest || bearishRetest), isTradeSignal: false };
}

export function buildMarketLocations(candles = [], { price, tf = '1H', atr: suppliedATR } = {}) {
  const rows = (candles || []).filter(c => num(c?.open) && num(c?.high) && num(c?.low) && num(c?.close));
  const current = num(price) ? Number(price) : (rows.length ? candle(rows.at(-1),'close') : NaN);
  if (rows.length < 12 || !num(current)) return { supportResistance: [], reactionZones: [], zones: [], activeZone: null, interaction: { status:'WAITING', direction:'Neutral', confirmed:false }, summary:'Insufficient candles to map market locations' };
  const atr = num(suppliedATR) && Number(suppliedATR)>0 ? Number(suppliedATR) : calculateATR(rows);
  const sr = [...clusterLevels(rows,'low',atr,tf), ...clusterLevels(rows,'high',atr,tf)]
    .map(z => evaluateZone(z, rows, current, atr))
    .sort((a,b)=>a.distanceToPrice-b.distanceToPrice);
  // Reaction zones are independent price-action locations derived from repeated swing
  // reactions. They are NOT populated from order blocks, breakers or FVGs.
  const detectedReactionZones = buildReactionOriginZones(rows, atr, tf);
  const reactionOrigins = detectedReactionZones.length ? detectedReactionZones : buildFallbackReactionZones(rows, atr, tf);
  const reactionZones = reactionOrigins.map(z => evaluateZone(z, rows, current, atr));
  const candidates = [...reactionZones, ...sr].sort((a,b)=>a.distanceToPrice-b.distanceToPrice);
  const activeZone = candidates.find(z => z.status==='REJECTED' || z.status==='BREAKOUT_RETEST_CONFIRMED' || z.status==='TESTING') || candidates.find(z=>z.status==='APPROACHING') || null;
  const interaction = activeZone?.status === 'REJECTED'
    ? { status:'REACTION_CONFIRMED', direction:activeZone.rejection.direction, confirmed:true, zoneId:activeZone.id, reason:activeZone.rejection.reason }
    : activeZone?.status === 'BREAKOUT_RETEST_CONFIRMED'
      ? { status:'BREAKOUT_RETEST_CONFIRMED', direction:activeZone.breakoutDirection, confirmed:true, zoneId:activeZone.id, reason:'Price broke the level, retested it and closed back beyond the boundary' }
    : activeZone?.status === 'TESTING'
      ? { status:'ZONE_TESTED_WAITING', direction:'Neutral', confirmed:false, zoneId:activeZone.id, reason:'Price has reached the zone; wait for rejection or accepted breakout' }
      : activeZone?.status === 'APPROACHING'
        ? { status:'APPROACHING', direction:'Neutral', confirmed:false, zoneId:activeZone.id, reason:'Price approaching a mapped location; no setup yet' }
        : { status:'WAITING', direction:'Neutral', confirmed:false, reason:'No active location interaction' };
  return { supportResistance:sr, reactionZones, zones:candidates, activeZone, interaction, atr, price:current, tf, summary: activeZone ? `${activeZone.status} ${activeZone.name} ${activeZone.low}-${activeZone.high}` : 'No nearby reaction zone' };
}

export default buildMarketLocations;
