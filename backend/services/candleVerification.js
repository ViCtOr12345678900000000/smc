import { detectCandlestickPatterns } from './candlestickPatterns.js';
const n = (c, a, b) => Number(c?.[a] ?? c?.[b]);
const candle = c => ({ open: n(c,'open','o'), high: n(c,'high','h'), low: n(c,'low','l'), close: n(c,'close','c') });
const valid = c => [c.open,c.high,c.low,c.close].every(Number.isFinite) && c.high >= c.low && c.high >= Math.max(c.open,c.close) && c.low <= Math.min(c.open,c.close);

/** Verify a claimed confirmed setup against actual OHLC candles, without consulting the other analyst. */
export function verifySetupWithCandles({ analysis = {}, candles = [], livePrice, symbol = '' } = {}) {
  const side = String(analysis.side || analysis.direction || '').toUpperCase();
  const normalizedSide = side.includes('BUY') || side.includes('BULL') ? 'BUY' : side.includes('SELL') || side.includes('BEAR') ? 'SELL' : null;
  const rows = (Array.isArray(candles) ? candles : []).map(candle).filter(valid);
  const reasons = [];
  if (!normalizedSide) reasons.push('No independently verifiable BUY/SELL direction.');
  if (rows.length < 12) reasons.push(`Insufficient confirmation candles: ${rows.length}/12 required.`);
  const hasNumber = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const entry = hasNumber(analysis.entry) ? Number(analysis.entry) : null;
  const sl = hasNumber(analysis.sl) ? Number(analysis.sl) : null;
  const tp1 = hasNumber(analysis.tp1) ? Number(analysis.tp1) : null;
  const geometryAvailable = entry !== null && sl !== null && tp1 !== null;
  if (!geometryAvailable) reasons.push('Entry geometry unavailable: entry, stop loss and TP1 have not been generated yet.');
  const risk = geometryAvailable ? Math.abs(entry-sl) : 0, reward = geometryAvailable ? Math.abs(tp1-entry) : 0;
  if (geometryAvailable && !(risk > 0 && reward > 0 && reward/risk > 1)) reasons.push('Independent risk geometry check failed: require valid SL/TP1 and strictly greater than 1:1 R:R.');
  const price = Number(livePrice);
  if (Number.isFinite(price) && price > 0 && entry !== null) {
    const maxPct = ['BTCUSD','ETHUSD'].includes(String(symbol).toUpperCase()) ? 5 : 2;
    if (Math.abs(price-entry)/price*100 > maxPct) reasons.push(`Entry is more than ${maxPct}% from live price.`);
  }
  const evidence = [];
  if (rows.length >= 12 && normalizedSide) {
    const prior = rows.slice(-13,-3);
    const recent = rows.slice(-3);
    const priorRanges = prior.map(c => c.high-c.low).filter(x => x > 0).sort((a,b)=>a-b);
    const medianRange = priorRanges.length ? priorRanges[Math.floor(priorRanges.length/2)] : 0;
    for (let i=0;i<recent.length;i++) {
      const c = recent[i];
      const p = rows[rows.indexOf(c)-1];
      const body = Math.abs(c.close-c.open), range = Math.max(c.high-c.low, 1e-12);
      const bullish = c.close > c.open, bearish = c.close < c.open;
      const directional = normalizedSide === 'BUY' ? bullish : bearish;
      const upperWick = c.high-Math.max(c.open,c.close), lowerWick = Math.min(c.open,c.close)-c.low;
      if (directional && medianRange > 0 && range >= medianRange*1.2 && body/range >= 0.5) evidence.push('directional_displacement');
      if (normalizedSide === 'BUY' && lowerWick >= Math.max(body*1.2, range*0.25) && c.close >= c.low+range*0.65) evidence.push('bullish_rejection_wick');
      if (normalizedSide === 'SELL' && upperWick >= Math.max(body*1.2, range*0.25) && c.close <= c.low+range*0.35) evidence.push('bearish_rejection_wick');
      if (p && normalizedSide === 'BUY' && bullish && p.close < p.open && c.open <= p.close && c.close >= p.open) evidence.push('bullish_engulfing');
      if (p && normalizedSide === 'SELL' && bearish && p.close > p.open && c.open >= p.close && c.close <= p.open) evidence.push('bearish_engulfing');
      const history = rows.slice(Math.max(0, rows.indexOf(c)-11), rows.indexOf(c));
      if (history.length >= 8 && normalizedSide === 'BUY') {
        const low = Math.min(...history.map(x=>x.low));
        if (c.low < low && c.close > low) evidence.push('bullish_liquidity_sweep_reclaim');
        if (c.close > Math.max(...history.map(x=>x.high))) evidence.push('bullish_close_breakout');
      }
      if (history.length >= 8 && normalizedSide === 'SELL') {
        const high = Math.max(...history.map(x=>x.high));
        if (c.high > high && c.close < high) evidence.push('bearish_liquidity_sweep_reclaim');
        if (c.close < Math.min(...history.map(x=>x.low))) evidence.push('bearish_close_breakout');
      }
    }
  }
  if (rows.length >= 3 && normalizedSide) {
    const patterns = detectCandlestickPatterns(rows);
    const directionalPatterns = normalizedSide === 'BUY' ? patterns.bullish : patterns.bearish;
    for (const pattern of directionalPatterns) {
      // Doji variants are potential rejection only; a separate directional follow-through is mandatory.
      if (/doji/i.test(pattern)) {
        const last = rows[rows.length - 1], prev = rows[rows.length - 2];
        const follow = normalizedSide === 'BUY' ? last.close > last.open && last.close > prev.high : last.close < last.open && last.close < prev.low;
        if (follow) evidence.push(`${pattern.toLowerCase().replaceAll(' ','_')}_with_follow_through`);
      } else evidence.push(`pattern:${pattern.toLowerCase().replaceAll(' ','_')}`);
    }
  }
  const uniqueEvidence = [...new Set(evidence)];
  if (!uniqueEvidence.length) reasons.push('No recent directional candle trigger independently verified (rejection, engulfing, displacement, sweep/reclaim or accepted close-break).');
  return { passed: reasons.length === 0, side: normalizedSide, candleCount: rows.length, geometryAvailable, evidence: uniqueEvidence, reasons };
}
