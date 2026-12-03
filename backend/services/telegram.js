import axios from 'axios';
import { getSettings } from './settings.js';

// INTEGRATED: Do NOT cache token at import — read live from Settings every send.
// Settings UI is source of truth, .env is fallback.
function getCreds(overrideToken, overrideChatId) {
  let token = overrideToken, chatId = overrideChatId;
  if (!token || !chatId) {
    try {
      const s = getSettings();
      token = token || s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
      chatId = chatId || s.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    } catch {
      token = token || process.env.TELEGRAM_BOT_TOKEN;
      chatId = chatId || process.env.TELEGRAM_CHAT_ID;
    }
  }
  return { token, chatId };
}

export const DECIMALS = {
  XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2,
  EURUSD: 5, GBPUSD: 5, USDJPY: 3,
};
export function decimalsFor(symbol) { return DECIMALS[symbol] ?? 2; }
export function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(decimalsFor(symbol));
}

// INTEGRATED: sendTelegram(message, token?, chatId?) — routes can pass Settings token directly
export async function sendTelegram(message, overrideToken, overrideChatId) {
  if (!message) return false; // null = do not send, never send empty
  const { token, chatId } = getCreds(overrideToken, overrideChatId);
  if (!token || !chatId) { console.log('[Telegram] Skipped - no token/chat_id in Settings or .env'); return false; }
  try {
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId, text: message, parse_mode: 'HTML',
    });
    console.log('[Telegram] Sent ✅');
    return true;
  } catch (e) {
    console.log('[Telegram] Failed:', e.response?.data?.description || e.message);
    return false;
  }
}

// INTEGRATED: SINGLE gate for Telegram.
// Returns null = DO NOT SEND. Caller must check: if (msg) sendTelegram(msg)
// Rule: ONLY CONFIRMED + Grade A/A+ + real entry/SL/TP1 sends.
// TESTING / INVALIDATED / Grade B / missing levels = null, no fake signal.
export function formatSignalAlert(signal, symbol) {
  const sym = symbol || signal.symbol;
  const validated = signal.validatedStatus || signal.status;
  if (validated !== 'CONFIRMED') return null;

  // INTEGRATED: Grade can be top-level (signal.grade) OR nested (signal.score.grade) — Sample uses nested
  const grade = signal.grade || signal.score?.grade || signal.score?.label;
  if (grade !== 'A' && grade !== 'A+') return null;

  // INTEGRATED: Sample Setup has no alertType — default it, don't kill it.
  // Real signals must still have a real alertType, sample is explicitly marked isSample.
  const alertType = signal.alertType || (signal.isSample ? 'SAMPLE SETUP' : null);
  if (!alertType || alertType === 'NO ALERT') return null;

  if (signal.entry == null || signal.sl == null || signal.tp1 == null) return null;

  const emoji = signal.direction === 'BUY' || signal.direction === 'Bullish' ? '🟢' : '🔴';
  const dirLabel = signal.direction === 'BUY' || signal.direction === 'Bullish' ? 'BUY' : 'SELL';
  const biasEmoji = signal.bias === 'Bullish' ? '📈' : signal.bias === 'Bearish' ? '📉' : '➡️';

  const entry = signal.entry, sl = signal.sl ?? signal.stopLoss, tp1 = signal.tp1 ?? signal.takeProfit, tp2 = signal.tp2;

  let rr = null;
  const risk = Math.abs(Number(entry) - Number(sl));
  const reward = Math.abs(Number(tp1) - Number(entry));
  if (risk > 0) rr = reward / risk;
  if (!Number.isFinite(rr)) { try { rr = getSettings()?.minRR || 2.5; } catch { rr = 2.5; } }

  const scoreText = signal.score20 != null ? `${signal.score20}/20` : `${signal.score?.total ?? signal.confidence ?? '—'}`;

  let out = `<b>${emoji} ${sym} — ${dirLabel} SIGNAL • ${alertType}</b>\n\n` +
    `<b>Status:</b> CONFIRMED • Grade ${grade}\n` +
    `<b>Bias:</b> ${biasEmoji} ${signal.bias || signal.direction}\n` +
    `<b>Score:</b> ${scoreText}\n` +
    `<b>Price:</b> ${fmt(sym, signal.currentPrice ?? entry)}\n` +
    `<b>Entry:</b> ${fmt(sym, entry)}\n` +
    `<b>Stop Loss:</b> ${fmt(sym, sl)}\n` +
    `<b>Take Profit 1:</b> ${fmt(sym, tp1)}\n`;
  if (tp2 != null) out += `<b>Take Profit 2:</b> ${fmt(sym, tp2)}\n`;
  out += `<b>RR:</b> ${Number(rr).toFixed(2)}R\n` +
    `<b>Reason:</b> ${signal.reason || signal.aiExplanation || '—'}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

export const formatAlert = formatSignalAlert;
export default { sendTelegram, formatSignalAlert, formatAlert, fmt, decimalsFor };