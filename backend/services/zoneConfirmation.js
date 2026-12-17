// Pure helpers for validating completed-candle rejection evidence by timeframe.
export function timeframeRow(data, tf) {
  const rows = data?.systems?.gemini?.multiTimeframePriceAction?.timeframes
    || data?.multiTimeframePriceAction?.timeframes
    || [];
  return rows.find(row => String(row?.timeframe || '').toUpperCase() === tf.toUpperCase()) || null;
}
export function hasDirectionalRejection(data, tf, zoneSide) {
  const row = timeframeRow(data, tf);
  if (!row || row.candleClosed !== true || !row.candleTime) return false;
  const direction = String(row.direction || '').toUpperCase();
  const expected = String(zoneSide || '').toUpperCase().includes('BULL') ? 'BULLISH' : 'BEARISH';
  if (direction !== expected || !Array.isArray(row.evidence) || row.evidence.length === 0) return false;
  const state = String(row.state || '').toUpperCase();
  const patterns = Array.isArray(row.patterns) ? row.patterns : [];
  return state === 'CONFIRMED' && patterns.length > 0;
}
