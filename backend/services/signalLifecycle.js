// backend/services/signalLifecycle.js
// Moves CONFIRMED out of Main Scanner -> Previously Confirmed -> Invalidated / TP Hit
// Main Scanner stays LIVE for fresh data.
// FIXED: Tick wick through SL/TP does NOT invalidate. Only a CLOSED candle beyond
// SL/TP does. Pass { closedCandleClose, candleClosed:true } from 1H candles.
// Without candleClosed, a touch returns PENDING_* — still tracking, not dead.

export function updateLifecycle(prev, currentPrice, opts = {}) {
  if (!prev || !prev.entry) return { lifecycle: 'LIVE', status: prev?.status || 'TESTING' };
  const { entry, sl, tp1, tp2, side } = prev;
  const isBuy = side === 'BUY';
  const closed = opts.candleClosed === true;
  const closePrice = Number(opts.closedCandleClose ?? currentPrice);
  // 0.1% buffer on SL/TP — spread / PAXG-vs-OANDA noise must not kill a trade
  const buf = (v) => Math.abs(Number(v)) * 0.001;

  // Helper: has price CLOSED beyond level? Tick touch alone = pending, not closed.
  const closedBeyond = (level, isAbove) => {
    if (!closed) return false; // no closed candle supplied — cannot confirm, treat as pending
    return isAbove ? closePrice > Number(level) + buf(level) : closePrice < Number(level) - buf(level);
  };
  const tickBeyond = (level, isAbove) => isAbove ? Number(currentPrice) > Number(level) + buf(level) : Number(currentPrice) < Number(level) - buf(level);

  // TP2 hit — requires closed candle beyond TP2
  if (tp2 && ((isBuy && tickBeyond(tp2, true)) || (!isBuy && tickBeyond(tp2, false)))) {
    if (closedBeyond(tp2, isBuy)) return { lifecycle: 'CLOSED', status: 'TP2_HIT', reason: `TP2 hit — closed candle ${closePrice} beyond TP2 ${tp2}` };
    return { lifecycle: 'PREVIOUSLY_CONFIRMED', status: 'PENDING_TP2', reason: `Tick touched TP2 ${tp2} at ${currentPrice} — waiting for candle close` };
  }
  // TP1 hit — still track TP2, requires closed candle
  if (tp1 && ((isBuy && tickBeyond(tp1, true)) || (!isBuy && tickBeyond(tp1, false)))) {
    if (closedBeyond(tp1, isBuy)) return { lifecycle: 'PREVIOUSLY_CONFIRMED', status: 'TP1_HIT', reason: `TP1 hit — closed candle ${closePrice} beyond TP1 ${tp1}, tracking TP2` };
    return { lifecycle: 'PREVIOUSLY_CONFIRMED', status: 'PENDING_TP1', reason: `Tick touched TP1 ${tp1} at ${currentPrice} — waiting for candle close` };
  }
  // SL hit = INVALIDATED — requires closed candle beyond SL
  if (sl && ((isBuy && tickBeyond(sl, false)) || (!isBuy && tickBeyond(sl, true)))) {
    if (closedBeyond(sl, !isBuy)) return { lifecycle: 'PREVIOUSLY_INVALIDATED', status: 'INVALIDATED', reason: `SL ${sl} hit — closed candle ${closePrice} beyond SL` };
    return { lifecycle: 'PREVIOUSLY_CONFIRMED', status: 'PENDING_INVALIDATION', reason: `Tick wick beyond SL ${sl} at ${currentPrice} — closed candle ${closePrice} held, still valid` };
  }
  // Left Entry Zone + 0.3% without entry = EXPIRED
  const distPct = Math.abs(currentPrice - entry) / entry;
  if (distPct > 0.003 && prev.lifecycle === 'PREVIOUSLY_CONFIRMED' && prev.status === 'CONFIRMED' && !prev.entered) {
    if (distPct > 0.02) return { lifecycle: 'PREVIOUSLY_INVALIDATED', status: 'EXPIRED', reason: `Price left zone ${entry} -> ${currentPrice} (${(distPct * 100).toFixed(2)}%)` };
  }
  return { lifecycle: 'PREVIOUSLY_CONFIRMED', status: 'STILL_VALID', reason: 'Still inside / near zone, SL/TP not hit on closed candle' };
}

export function splitScannerSignals(allSignals) {
  const live = [], prevConfirmed = [], prevInvalidated = [];
  for (const s of allSignals) {
    if (s.lifecycle === 'PREVIOUSLY_INVALIDATED' || s.status === 'INVALIDATED' || s.status === 'EXPIRED' || s.status === 'TP2_HIT') prevInvalidated.push(s);
    else if (s.lifecycle === 'PREVIOUSLY_CONFIRMED' || s._staleConfirmed) prevConfirmed.push(s);
    else live.push(s);
  }
  return { live, prevConfirmed, prevInvalidated };
}