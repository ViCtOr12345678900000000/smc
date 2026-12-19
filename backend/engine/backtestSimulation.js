/**
 * Conservative OHLC replay with explicit order semantics.
 * Signal is generated at the close of startIndex; fills are evaluated from the
 * following candle onward. Ambiguous SL/TP same-candle ordering is SL-first.
 */
export function inferEntryOrderType({ side, entry, signalClose, explicitType } = {}) {
  const explicit = String(explicitType || '').toUpperCase().replace('_', ' ');
  if (['MARKET', 'LIMIT', 'STOP', 'BUY LIMIT', 'SELL LIMIT', 'BUY STOP', 'SELL STOP'].includes(explicit)) {
    if (explicit === 'LIMIT') return 'LIMIT';
    if (explicit === 'STOP') return 'STOP';
    return explicit;
  }
  const buy = String(side || '').toUpperCase() === 'BUY' || String(side || '').toLowerCase().includes('bull');
  const px = Number(entry), current = Number(signalClose);
  if (!Number.isFinite(px) || !Number.isFinite(current)) return 'MARKET';
  if (Math.abs(px - current) <= Math.max(Math.abs(current) * 0.0005, 1e-10)) return 'MARKET';
  if (buy) return px < current ? 'BUY LIMIT' : 'BUY STOP';
  return px > current ? 'SELL LIMIT' : 'SELL STOP';
}

export function simulateTradeOutcome(candles, startIndex, { entry, sl, tp1, isBuy, orderType = 'LIMIT' }) {
  const type = String(orderType || 'LIMIT').toUpperCase().replace('_', ' ');
  let filled = false;
  let fillPrice = null;
  let fillIndex = null;
  for (let i = startIndex + 1; i < candles.length; i++) {
    const candle = candles[i];
    const open = Number(candle.open ?? candle.o ?? candle.close);
    const high = Number(candle.high ?? candle.h);
    const low = Number(candle.low ?? candle.l);
    if (![open, high, low].every(Number.isFinite)) continue;

    if (!filled) {
      if (type === 'MARKET') {
        filled = true;
        fillPrice = open;
      } else if (type === 'BUY LIMIT' || (type === 'LIMIT' && isBuy)) {
        if (low <= entry) { filled = true; fillPrice = Math.min(open, entry); }
      } else if (type === 'SELL LIMIT' || (type === 'LIMIT' && !isBuy)) {
        if (high >= entry) { filled = true; fillPrice = Math.max(open, entry); }
      } else if (type === 'BUY STOP' || (type === 'STOP' && isBuy)) {
        if (high >= entry) { filled = true; fillPrice = Math.max(open, entry); }
      } else if (type === 'SELL STOP' || (type === 'STOP' && !isBuy)) {
        if (low <= entry) { filled = true; fillPrice = Math.min(open, entry); }
      }
      if (!filled) continue;
      fillIndex = i;
    }

    // Evaluate SL before TP to avoid optimistic intrabar assumptions.
    if (isBuy) {
      if (low <= sl) return { filled, fillPrice, fillIndex, outcome: 'LOSS', exitPrice: Math.min(open, sl), exitIndex: i };
      if (high >= tp1) return { filled, fillPrice, fillIndex, outcome: 'WIN', exitPrice: tp1, exitIndex: i };
    } else {
      if (high >= sl) return { filled, fillPrice, fillIndex, outcome: 'LOSS', exitPrice: Math.max(open, sl), exitIndex: i };
      if (low <= tp1) return { filled, fillPrice, fillIndex, outcome: 'WIN', exitPrice: tp1, exitIndex: i };
    }
  }
  return { filled, fillPrice, fillIndex, outcome: null, exitPrice: null, exitIndex: null };
}
