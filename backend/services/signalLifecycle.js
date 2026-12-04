// backend/services/signalLifecycle.js
// Moves CONFIRMED out of Main Scanner -> Previously Confirmed -> Invalidated / TP Hit
// Main Scanner stays LIVE for fresh data.

export function updateLifecycle(prev, currentPrice){
  if(!prev || !prev.entry) return { lifecycle:'LIVE', status: prev?.status||'TESTING' };
  const { entry, sl, tp1, tp2, side } = prev;
  const isBuy = side==='BUY';
  // TP2 hit
  if(tp2 && ((isBuy && currentPrice>=tp2) || (!isBuy && currentPrice<=tp2))) return { lifecycle:'CLOSED', status:'TP2_HIT', reason:'TP2 hit' };
  // TP1 hit - still track TP2
  if(tp1 && ((isBuy && currentPrice>=tp1) || (!isBuy && currentPrice<=tp1))) return { lifecycle:'PREVIOUSLY_CONFIRMED', status:'TP1_HIT', reason:'TP1 hit, tracking TP2' };
  // SL hit = INVALIDATED
  if(sl && ((isBuy && currentPrice<=sl) || (!isBuy && currentPrice>=sl))) return { lifecycle:'PREVIOUSLY_INVALIDATED', status:'INVALIDATED', reason:`SL ${sl} hit at ${currentPrice}` };
  // Left Entry Zone + 0.3% without entry = EXPIRED
  const distPct = Math.abs(currentPrice-entry)/entry;
  if(distPct > 0.003 && prev.lifecycle==='PREVIOUSLY_CONFIRMED' && prev.status==='CONFIRMED' && !prev.entered){
    // Only expire if never entered - if you track entered flag, use it. For now keep STILL VALID if within 2%
    if(distPct > 0.02) return { lifecycle:'PREVIOUSLY_INVALIDATED', status:'EXPIRED', reason:`Price left zone ${entry} -> ${currentPrice} (${(distPct*100).toFixed(2)}%)` };
  }
  return { lifecycle:'PREVIOUSLY_CONFIRMED', status:'STILL_VALID', reason:'Still inside / near zone, SL/TP not hit' };
}

export function splitScannerSignals(allSignals){
  const live = [], prevConfirmed = [], prevInvalidated = [];
  for(const s of allSignals){
    if(s.lifecycle==='PREVIOUSLY_INVALIDATED' || s.status==='INVALIDATED' || s.status==='EXPIRED' || s.status==='TP2_HIT') prevInvalidated.push(s);
    else if(s.lifecycle==='PREVIOUSLY_CONFIRMED' || s._staleConfirmed) prevConfirmed.push(s);
    else live.push(s);
  }
  return { live, prevConfirmed, prevInvalidated };
}