const TERMINAL = new Set(['TP_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED', 'CLOSED']);
const VALID_STATES = new Set(['DISCOVERED', 'WAITING_FOR_CONFIRMATION', 'STRATEGY_VALIDATED', 'AUTHORIZED_FOR_PAPER_PUBLICATION', 'ENTRY_TRIGGERED', ...TERMINAL]);

/** Evaluate lifecycle only from explicitly supplied, finite levels and completed candles. */
export function evaluateTradeLifecycle(record, candles = [], { now = Date.now() } = {}) {
  if (!record?.id || !record.candidate) throw new Error('INVALID_OPPORTUNITY_RECORD');
  const current = record.lifecycle?.state ?? record.state ?? 'DISCOVERED';
  if (!VALID_STATES.has(current)) throw new Error('UNKNOWN_LIFECYCLE_STATE');
  if (TERMINAL.has(current)) return { state: current, changed: false, reason: 'TERMINAL_STATE' };

  const levels = record.lifecycle?.tradeLevels ?? record.candidate.tradeLevels;
  if (!levels || !['entry', 'stopLoss', 'takeProfit'].every(k => Number.isFinite(levels[k]))) {
    return { state: current === 'DISCOVERED' ? 'WAITING_FOR_CONFIRMATION' : current, changed: current === 'DISCOVERED', reason: 'EXPLICIT_ENTRY_SL_TP_REQUIRED' };
  }
  const direction = record.candidate.direction;
  if (!['BULLISH', 'BEARISH'].includes(direction)) return { state: current, changed: false, reason: 'VALID_DIRECTION_REQUIRED' };
  const { entry, stopLoss, takeProfit } = levels;
  const validGeometry = direction === 'BULLISH' ? stopLoss < entry && takeProfit > entry : takeProfit < entry && stopLoss > entry;
  if (!validGeometry) return { state: current, changed: false, reason: 'INVALID_TRADE_LEVEL_GEOMETRY' };
  if (record.lifecycle?.expiresAt && now >= Date.parse(record.lifecycle.expiresAt)) return { state: 'EXPIRED', changed: true, reason: 'OPPORTUNITY_EXPIRY_REACHED' };
  if (!Array.isArray(candles) || !candles.length) return { state: current, changed: false, reason: 'NO_COMPLETED_CANDLES' };
  const completed = candles.filter(c => c?.complete !== false && ['open','high','low','close'].every(k => Number.isFinite(c[k])));
  if (!completed.length) return { state: current, changed: false, reason: 'NO_COMPLETED_CANDLES' };

  let state = current;
  for (const candle of completed) {
    if (state !== 'ENTRY_TRIGGERED') {
      const touched = candle.low <= entry && candle.high >= entry;
      if (!touched) continue;
      state = 'ENTRY_TRIGGERED';
    }
    const stopTouched = direction === 'BULLISH' ? candle.low <= stopLoss : candle.high >= stopLoss;
    const targetTouched = direction === 'BULLISH' ? candle.high >= takeProfit : candle.low <= takeProfit;
    // Conservative bar-only resolution: if both are touched in one candle, stop is assumed first.
    if (stopTouched) return { state: 'SL_HIT', changed: true, reason: targetTouched ? 'STOP_AND_TARGET_SAME_CANDLE_STOP_FIRST' : 'STOP_LOSS_TOUCHED', evaluatedCandle: candle.time ?? null };
    if (targetTouched) return { state: 'TP_HIT', changed: true, reason: 'TAKE_PROFIT_TOUCHED', evaluatedCandle: candle.time ?? null };
  }
  return { state, changed: state !== current, reason: state === 'ENTRY_TRIGGERED' ? 'ENTRY_LEVEL_TOUCHED' : 'ENTRY_NOT_TRIGGERED' };
}

export function validateLifecycleState(state) {
  if (!VALID_STATES.has(state)) throw new Error('INVALID_LIFECYCLE_STATE');
  return state;
}
