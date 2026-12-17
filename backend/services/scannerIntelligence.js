const n = value => Number(value);
const validCandle = c => c && [c.open,c.high,c.low,c.close].every(v => Number.isFinite(n(v))) && n(c.high) >= Math.max(n(c.open),n(c.close),n(c.low)) && n(c.low) <= Math.min(n(c.open),n(c.close),n(c.high));
const timeOf = c => n(c?.time ?? c?.timestamp ?? c?.t);

/** Feed audit is diagnostic first; only corrupt/stale intraday feeds block confirmation. */
export function auditScannerFeed(timeframes = {}) {
  const frames = {};
  const blockers = [];
  for (const [tf, raw] of Object.entries(timeframes)) {
    const rows = Array.isArray(raw) ? raw : [];
    const usable = rows.filter(c => c && c.complete !== false && c.closed !== false && c.isClosed !== false && c._stale !== true);
    const times = rows.map(timeOf).filter(Number.isFinite);
    const duplicates = times.length - new Set(times).size;
    const outOfOrder = times.some((t,i) => i > 0 && t < times[i-1]);
    const malformed = rows.filter(c => !validCandle(c)).length;
    const stale = rows.some(c => c?._stale === true);
    const intervalMs = ({'30m':1800000,'1H':3600000,'4H':14400000,'1D':86400000,'1W':604800000})[tf];
    const missingIntervals = intervalMs ? times.slice(1).filter((t,i) => t-times[i] > intervalMs*1.5).length : 0;
    const frameBlockers = [];
    if (rows.length < 2 || usable.length < 2) frameBlockers.push('INSUFFICIENT_COMPLETED_CANDLES');
    if (duplicates) frameBlockers.push('DUPLICATE_CANDLE_TIMESTAMPS');
    if (outOfOrder) frameBlockers.push('OUT_OF_ORDER_CANDLES');
    if (malformed) frameBlockers.push('MALFORMED_OHLC_CANDLES');
    if (stale) frameBlockers.push('STALE_FALLBACK_DATA');
    frames[tf] = { received: rows.length, completed: usable.length, duplicates, outOfOrder, malformed, stale, missingIntervals, blockers: frameBlockers };
    if (['30m','1H','4H'].includes(tf)) blockers.push(...frameBlockers.map(reason => `${tf}:${reason}`));
  }
  return { state: blockers.length ? 'DEGRADED' : 'HEALTHY', confirmationBlocked: blockers.length > 0, blockers: [...new Set(blockers)], frames, policy: 'NO_INCOMPLETE_OR_STALE_INTRADAY_CANDLES_FOR_CONFIRMATION' };
}

function returns(candles, limit = 30) {
  const rows = (candles || []).filter(c => c && c.complete !== false && c.closed !== false && c._stale !== true && validCandle(c) && Number.isFinite(timeOf(c))).slice(-limit-1);
  const byTime = new Map(rows.map(c => [timeOf(c), n(c.close)]));
  const out = new Map();
  const ordered = [...byTime.entries()].sort((a,b)=>a[0]-b[0]);
  for (let i=1;i<ordered.length;i++) if (ordered[i-1][1] > 0) out.set(new Date(ordered[i][0]).toISOString().slice(0,10), (ordered[i][1]/ordered[i-1][1])-1);
  return out;
}
function pearson(a,b) {
  const pairs = [...a.keys()].filter(k=>b.has(k)).map(k=>[a.get(k),b.get(k)]);
  if (pairs.length < 10) return null;
  const ma=pairs.reduce((s,p)=>s+p[0],0)/pairs.length, mb=pairs.reduce((s,p)=>s+p[1],0)/pairs.length;
  const cov=pairs.reduce((s,p)=>s+(p[0]-ma)*(p[1]-mb),0);
  const va=pairs.reduce((s,p)=>s+(p[0]-ma)**2,0), vb=pairs.reduce((s,p)=>s+(p[1]-mb)**2,0);
  return va && vb ? +(cov/Math.sqrt(va*vb)).toFixed(3) : null;
}

/** Cross-asset context is observational only and never vetoes a technical setup. */
export function buildCrossInstrumentContext(symbol, snapshots = {}) {
  const own = snapshots[symbol];
  if (!own?.daily?.length) return { state:'UNAVAILABLE', relativeStrength:null, peers:[], note:'Daily history unavailable; no cross-instrument inference.' };
  const ownReturns=returns(own.daily,30);
  const ownValues=[...ownReturns.values()];
  const relativeStrength=ownValues.length ? +((ownValues.reduce((s,v)=>s*(1+v),1)-1)*100).toFixed(2) : null;
  const peers=[];
  for (const [peer, data] of Object.entries(snapshots)) {
    if (peer===symbol || !data?.daily?.length) continue;
    const peerReturns=returns(data.daily,30);
    const correlation=pearson(ownReturns,peerReturns);
    if (correlation == null) continue;
    const peerValues=[...peerReturns.values()];
    peers.push({ symbol:peer, correlation, relationship:correlation >= .65 ? 'STRONG_POSITIVE' : correlation <= -.65 ? 'STRONG_INVERSE' : 'WEAK_OR_MIXED', relativeStrength:peerValues.length ? +((peerValues.reduce((s,v)=>s*(1+v),1)-1)*100).toFixed(2) : null, observations:[...ownReturns.keys()].filter(k=>peerReturns.has(k)).length });
  }
  peers.sort((a,b)=>Math.abs(b.correlation)-Math.abs(a.correlation));
  return { state:peers.length?'AVAILABLE':'LIMITED', relativeStrength, peers:peers.slice(0,5), note:'Rolling daily-return context only; correlation is not causation and is not a trade veto.' };
}

export function rankScannerOpportunity({ status='WAITING', hybridScore=0, rr=0, distanceFromEntryPct=null, regimeAlignment=null, dataHealth='HEALTHY', crossInstrumentContext=null } = {}) {
  const score=Math.max(0,Math.min(100,Number(hybridScore)||0));
  const reasons=[]; let priority=score;
  if (String(status).toUpperCase()!=='CONFIRMED') { priority=Math.min(priority,69); reasons.push('Not a confirmed hybrid decision'); }
  if (Number(rr)>0 && Number(rr)<=1) { priority-=15; reasons.push('Risk/reward must be strictly greater than 1:1'); }
  else if (Number(rr)>=2) { priority+=5; reasons.push('Higher reward-to-risk quality'); }
  else if (Number(rr)>=1.5) { priority+=3; reasons.push('Good reward-to-risk quality'); }
  else if (Number(rr)>1) { priority+=1; reasons.push('Executable reward-to-risk above 1:1'); }
  if (distanceFromEntryPct!=null && Number.isFinite(Number(distanceFromEntryPct)) && Math.abs(Number(distanceFromEntryPct))>1) { priority-=Math.min(15,Math.abs(Number(distanceFromEntryPct))*3); reasons.push('Entry is extended from current price'); }
  if (regimeAlignment===false) { priority-=8; reasons.push('Counter-regime context'); }
  if (dataHealth!=='HEALTHY') { priority=0; reasons.push('Market data integrity degraded; confirmation blocked'); }
  if (crossInstrumentContext?.state==='AVAILABLE') reasons.push('Cross-instrument context attached as non-vetoing confluence');
  return { score:Math.max(0,Math.min(100,+priority.toFixed(1))), reasons, classification:priority>=80?'TOP_PRIORITY':priority>=60?'HIGH_PRIORITY':priority>=35?'MONITOR':'LOW_PRIORITY', isTradePermission:false };
}
