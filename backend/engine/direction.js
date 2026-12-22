/** Normalize directional labels without treating missing/unknown data as alignment. */
export function normalizeDirection(value) {
  const token = String(value ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (['BUY','BULL','BULLISH','LONG','UP','UPTREND'].includes(token)) return 'BULLISH';
  if (['SELL','BEAR','BEARISH','SHORT','DOWN','DOWNTREND'].includes(token)) return 'BEARISH';
  if (['NEUTRAL','FLAT','SIDEWAYS','RANGE','RANGING'].includes(token)) return 'NEUTRAL';
  return 'UNKNOWN';
}
export function isDirectionAligned(side, bias) {
  const normalizedSide = normalizeDirection(side);
  const normalizedBias = normalizeDirection(bias);
  return normalizedBias !== 'UNKNOWN' && normalizedBias !== 'NEUTRAL' && normalizedSide === normalizedBias;
}
