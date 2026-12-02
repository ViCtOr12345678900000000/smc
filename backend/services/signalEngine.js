import { getCandles } from './marketData.js';
import { sendTelegram, formatSignalAlert } from './telegram.js';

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

function decimalsFor(symbol) {
  if (symbol === 'BTCUSD' || symbol === 'ETHUSD') return 2;
  if (symbol === 'XAUUSD' || symbol === 'XAGUSD') return 2;
  return 5; // Forex
}

export async function generateSignal(symbol) {
  // FIXED: Use lowercase intervals Twelve Data accepts: 15m, 1h, 4h
  const [m15, h1, h4] = await Promise.all([
    getCandles(symbol, '15m', 200),
    getCandles(symbol, '1h', 200),
    getCandles(symbol, '4h', 200),
  ]);

  if (!m15?.length || !h1?.length || !h4?.length) {
    throw new Error(`No candles for ${symbol}`);
  }

  const currentPrice = m15[m15.length - 1].close;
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

  // --- 15m Order Block (last swing) ---
  const m15Low = getSwingLow(m15, 20);
  const m15High = getSwingHigh(m15, 20);

  const atr = getATR(m15, 14);
  const atrPct = atr / currentPrice;

  // --- Decision ---
  let direction = null;
  let reason = '';
  let confidence = 50;

  if (bias === 'Bullish' && bos === 'Bullish BOS') {
    direction = 'BUY';
    reason = `Bullish BOS on 1H + Price above 4H mid. Order Block near ${m15Low.toFixed(dec)}`;
    confidence = 78;
  } else if (bias === 'Bearish' && bos === 'Bearish BOS') {
    direction = 'SELL';
    reason = `Bearish BOS on 1H + Price below 4H mid. Order Block near ${m15High.toFixed(dec)}`;
    confidence = 78;
  } else if (bias === 'Bullish') {
    direction = 'BUY';
    reason = `4H Bullish bias. Waiting for 1H BOS confirmation. Price above 4H mid.`;
    confidence = 62;
  } else if (bias === 'Bearish') {
    direction = 'SELL';
    reason = `4H Bearish bias. Waiting for 1H BOS confirmation. Price below 4H mid.`;
    confidence = 62;
  } else {
    direction = currentPrice > h4Mid ? 'BUY' : 'SELL';
    reason = `Range / Neutral bias. Low confidence setup.`;
    confidence = 45;
  }

  // --- Entry / SL / TP (ATR based) ---
  let entry, stopLoss, takeProfit;
  if (direction === 'BUY') {
    entry = currentPrice;
    stopLoss = entry - atr * 1.5;
    takeProfit = entry + atr * 3; // 1:2 RR
  } else {
    entry = currentPrice;
    stopLoss = entry + atr * 1.5;
    takeProfit = entry - atr * 3;
  }

  // Volatility adjustment
  if (atrPct > 0.005) confidence = Math.max(40, confidence - 5);

  const signal = {
    symbol,
    direction,
    bias,
    confidence,
    entry: +entry.toFixed(dec),
    stopLoss: +stopLoss.toFixed(dec),
    takeProfit: +takeProfit.toFixed(dec),
    reason,
    bos: bos || 'No BOS',
    atr: +atr.toFixed(dec),
    currentPrice: +currentPrice.toFixed(dec),
    h4High: +h4High.toFixed(dec),
    h4Low: +h4Low.toFixed(dec),
    timestamp: new Date().toISOString(),
  };

  // --- Telegram Alert (only high confidence) ---
  if (confidence >= 70) {
    sendTelegram(formatSignalAlert(signal, symbol)).catch(() => {});
  }

  return signal;
}