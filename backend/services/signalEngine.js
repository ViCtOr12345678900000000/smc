import { getCandles } from './marketData.js';
import { sendTelegram, formatSignalAlert, decimalsFor, fmt } from './telegram.js';

// --- Helpers ---
function getSwingHigh(candles, lookback = 20) {
  let high = -Infinity;
  for (let i = candles.length - lookback; i < candles.length; i++) {
    if (candles[i].high > high) high = candles[i].high;
  }
  return high;
}

function getSwingLow(candles, lookback = 20) {
  let low = Infinity;
  for (let i = candles.length - lookback; i < candles.length; i++) {
    if (candles[i].low < low) low = candles[i].low;
  }
  return low;
}

function getATR(candles, period = 14) {
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
    sum += tr;
  }
  return sum / period;
}

export async function generateSignal(symbol) {
  // INTEGRATED FIX: Was 15m / 1h / 4h — 15m is BLOCKED. Now 30m / 1H / 4H (HTF zone / LTF entry)
  const [m30, h1, h4] = await Promise.all([
    getCandles(symbol, '30m', 200),
    getCandles(symbol, '1h', 200),
    getCandles(symbol, '4h', 200),
  ]);

  if (!m30?.length || !h1?.length || !h4?.length) {
    throw new Error(`No candles for ${symbol}`);
  }

  const currentPrice = m30[m30.length - 1].close;
  const dec = decimalsFor(symbol);

  // --- HTF Bias (4H) ---
  const h4High = getSwingHigh(h4, 20);
  const h4Low = getSwingLow(h4, 20);
  const h4Mid = (h4High + h4Low) / 2;

  let bias = 'Neutral';
  if (currentPrice > h4Mid) bias = 'Bullish';
  if (currentPrice < h4Mid) bias = 'Bearish';

  // --- BOS Check (1H) ---
  const h1High = getSwingHigh(h1, 20);
  const h1Low = getSwingLow(h1, 20);
  const lastH1Close = h1[h1.length - 1].close;
  const prevH1Close = h1[h1.length - 2].close;

  let bos = null;
  if (prevH1Close <= h1High && lastH1Close > h1High) bos = 'Bullish BOS';
  if (prevH1Close >= h1Low && lastH1Close < h1Low) bos = 'Bearish BOS';

  // --- 30m Order Block (last swing) ---
  const m30Low = getSwingLow(m30, 20);
  const m30High = getSwingHigh(m30, 20);

  const atrRaw = getATR(m30, 14);
  // INTEGRATED FIX: Guard against bad candles making ATR = 0.33 on EURUSD (that made SL 1.58)
  // ATR > 1% of price = bad data. Clamp it.
  const atr = Math.min(atrRaw, currentPrice * 0.01);
  const atrPct = atr / currentPrice;

  // --- Decision ---
  // INTEGRATED FIX: Was: bias alone -> forced BUY/SELL with 62% confidence
  // That made "Bearish + Buy-side Sweep" and fake CONFIRMED signals.
  // Now: NO BOS = NO SIGNAL. Return WAITING, never force a direction.
  let direction = null;
  let reason = '';
  let confidence = 0;
  let status = 'WAITING';

  if (bias === 'Bullish' && bos === 'Bullish BOS') {
    direction = 'BUY';
    reason = `Bullish BOS on 1H + Price above 4H mid. Order Block near ${fmt(symbol, m30Low)}`;
    confidence = 78;
    status = 'CONFIRMED';
  } else if (bias === 'Bearish' && bos === 'Bearish BOS') {
    direction = 'SELL';
    reason = `Bearish BOS on 1H + Price below 4H mid. Order Block near ${fmt(symbol, m30High)}`;
    confidence = 78;
    status = 'CONFIRMED';
  } else if (bos) {
    // BOS exists but against HTF bias — TESTING, not CONFIRMED
    direction = bos.startsWith('Bullish') ? 'BUY' : 'SELL';
    reason = `${bos} on 1H but against 4H ${bias} bias. Waiting for HTF alignment.`;
    confidence = 62;
    status = 'TESTING';
  } else {
    // NO BOS — do NOT invent a trade
    return {
      symbol, direction: null, bias, confidence: 0, status: 'WAITING',
      entry: null, sl: null, tp1: null, tp2: null, rr: 0,
      reason: `No BOS on 1H. Bias ${bias}. Waiting for confirmation.`,
      bos: 'No BOS', atr: +atr.toFixed(dec), currentPrice: +currentPrice.toFixed(dec),
      h4High: +h4High.toFixed(dec), h4Low: +h4Low.toFixed(dec),
      timestamp: new Date().toISOString(),
    };
  }

  // --- Entry / SL / TP (ATR based, in price units — NEVER hardcoded 0.5 / 1.0) ---
  // INTEGRATED FIX: Was entry = currentPrice. Now entry = OB midpoint (real zone)
  let entry, stopLoss, tp1, tp2;
  const obMid = (m30Low + m30High) / 2;
  if (direction === 'BUY') {
    entry = obMid;
    stopLoss = entry - atr * 1.5;
    tp1 = entry + atr * 3; // 1:2 RR
    tp2 = entry + atr * 4.5; // 1:3 RR
  } else {
    entry = obMid;
    stopLoss = entry + atr * 1.5;
    tp1 = entry - atr * 3;
    tp2 = entry - atr * 4.5;
  }

  // INTEGRATED FIX: TP2 can never be negative (that was the -0.42 bug)
  if (tp2 <= 0 || stopLoss <= 0 || entry <= 0) {
    throw new Error(`Invalid levels for ${symbol}: entry ${entry} SL ${stopLoss} TP2 ${tp2} ATR ${atr}`);
  }

  // Volatility adjustment
  if (atrPct > 0.005) confidence = Math.max(40, confidence - 5);

  const signal = {
    symbol,
    direction,
    bias,
    confidence,
    status,
    grade: confidence >= 75 ? 'A' : 'B',
    entry: +entry.toFixed(dec),
    sl: +stopLoss.toFixed(dec),
    stopLoss: +stopLoss.toFixed(dec),
    tp1: +tp1.toFixed(dec),
    takeProfit: +tp1.toFixed(dec),
    tp2: +tp2.toFixed(dec),
    rr: 2,
    reason,
    bos: bos || 'No BOS',
    atr: +atr.toFixed(dec),
    currentPrice: +currentPrice.toFixed(dec),
    h4High: +h4High.toFixed(dec),
    h4Low: +h4Low.toFixed(dec),
    timestamp: new Date().toISOString(),
  };

  // --- Telegram Alert (only CONFIRMED, never TESTING/WAITING, never B) ---
  if (status === 'CONFIRMED' && confidence >= 70) {
    sendTelegram(formatSignalAlert(signal, symbol)).catch(() => {});
  }

  return signal;
}