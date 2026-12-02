import axios from 'axios';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// INTEGRATED FIX: Per-symbol decimals. Was: no formatting -> 1.08386 printed as 1.08 in some paths
export const DECIMALS = {
  XAUUSD: 2,
  XAGUSD: 2,
  BTCUSD: 0,
  ETHUSD: 2,
  EURUSD: 5,
  GBPUSD: 5,
  USDJPY: 3,
};

export function decimalsFor(symbol) {
  return DECIMALS[symbol] ?? 2;
}

export function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(decimalsFor(symbol));
}

export async function sendTelegram(message) {
  if (!TOKEN || !CHAT_ID) {
    console.log('[Telegram] Skipped - no token/chat_id');
    return false;
  }
  try {
    await axios.post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      chat_id: CHAT_ID,
      text: message,
      parse_mode: 'HTML',
    });
    console.log('[Telegram] Sent ✅');
    return true;
  } catch (e) {
    console.log('[Telegram] Failed:', e.response?.data?.description || e.message);
    return false;
  }
}

// INTEGRATED: Handles BOTH old signal shape and new SMC shape
// Was: used raw ${signal.entry} -> could print 1.08, no TP2, no Score/Grade, no RR
export function formatSignalAlert(signal, symbol) {
  const sym = symbol || signal.symbol;
  const dec = decimalsFor(sym);
  const emoji = signal.direction === 'BUY' || signal.direction === 'Bullish' ? '🟢' : '🔴';
  const biasEmoji = signal.bias === 'Bullish' ? '📈' : signal.bias === 'Bearish' ? '📉' : '➡️';
  const dirLabel = signal.direction === 'BUY' || signal.direction === 'Bullish' ? 'BUY' : 'SELL';

  // Support both shapes: entry/sl/tp1/tp2 OR entry/stopLoss/takeProfit
  const entry = signal.entry ?? signal.currentPrice;
  const sl = signal.sl ?? signal.stopLoss;
  const tp1 = signal.tp1 ?? signal.takeProfit;
  const tp2 = signal.tp2;
  const rr = signal.rr ?? (sl && tp1 ? Math.abs(tp1 - entry) / Math.abs(entry - sl) : 2);
  const score = signal.score?.total ?? signal.score ?? signal.confidence;
  const scoreText = signal.score?.total !== undefined ? `${score}/16` : `${score}%`;

  // FIX: B can never be CONFIRMED
  const grade = signal.grade || signal.score?.grade || '';
  const rawStatus = signal.status || (signal.confidence >= 70 ? 'CONFIRMED' : 'TESTING');
  const status = grade === 'B' && rawStatus === 'CONFIRMED' ? 'TESTING' : rawStatus;

  let out = `<b>${emoji} ${sym} — ${dirLabel} SIGNAL</b>\n\n` +
    `<b>Status:</b> ${status}${grade ? ` • Grade ${grade}` : ''}\n` +
    `<b>Bias:</b> ${biasEmoji} ${signal.bias || signal.direction}\n` +
    `<b>Score:</b> ${scoreText}\n` +
    `<b>Price:</b> ${fmt(sym, signal.currentPrice ?? entry)}\n` +
    `<b>Entry:</b> ${fmt(sym, entry)}\n` +
    `<b>Stop Loss:</b> ${fmt(sym, sl)}\n` +
    `<b>Take Profit 1:</b> ${fmt(sym, tp1)}\n`;
  if (tp2 !== undefined && tp2 !== null) out += `<b>Take Profit 2:</b> ${fmt(sym, tp2)}\n`;
  out += `<b>RR:</b> ${Number(rr).toFixed(2)}R\n` +
    `<b>Reason:</b> ${signal.reason || signal.aiExplanation || '—'}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

// Alias — analysis route uses this name
export const formatAlert = formatSignalAlert;
export default { sendTelegram, formatSignalAlert, formatAlert, fmt, decimalsFor };