import axios from 'axios';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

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

export function formatSignalAlert(signal, symbol) {
  const emoji = signal.direction === 'BUY' ? '🟢' : '🔴';
  const biasEmoji = signal.bias === 'Bullish' ? '📈' : signal.bias === 'Bearish' ? '📉' : '➡️';
  return `<b>${emoji} ${symbol} — ${signal.direction} SIGNAL</b>\n\n` +
    `<b>Bias:</b> ${biasEmoji} ${signal.bias}\n` +
    `<b>Confidence:</b> ${signal.confidence}%\n` +
    `<b>Entry:</b> ${signal.entry}\n` +
    `<b>Stop Loss:</b> ${signal.stopLoss}\n` +
    `<b>Take Profit:</b> ${signal.takeProfit}\n` +
    `<b>Reason:</b> ${signal.reason}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
}