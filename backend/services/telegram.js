import axios from 'axios';
import { getSettings } from './settings.js';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

export const DECIMALS = {
  XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2,
  EURUSD: 5, GBPUSD: 5, USDJPY: 3,
};
export function decimalsFor(symbol) { return DECIMALS[symbol] ?? 2; }
export function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(decimalsFor(symbol));
}

export async function sendTelegram(message) {
  if (!message) return false; // INTEGRATED: null = do not send, never send empty
  if (!TOKEN || !CHAT_ID) { console.log('[Telegram] Skipped - no token/chat_id'); return false; }
  try {
    await axios.post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      chat_id: CHAT_ID, text: message, parse_mode: 'HTML',
    });
    console.log('[Telegram] Sent ✅');
    return true;
  } catch (e) {
    console.log('[Telegram] Failed:', e.response?.data?.description || e.message);
    return false;
  }
}

// INTEGRATED FIX: This function is now the SINGLE gate for Telegram.
// Returns null = DO NOT SEND. Caller must check: if (msg) sendTelegram(msg)
// Old bug: always returned "BUY/SELL SIGNAL" + Entry=currentPrice even for WAITING/TESTING/Grade B.
// New rule: ONLY Gemini CONFIRMED + Grade A/A+ + real alertType + real entry/SL/TP1 sends.
// Everything else = null, no fake signal.
export function formatSignalAlert(signal, symbol) {
  const sym = symbol || signal.symbol;
  const validated = signal.validatedStatus || signal.status;

  if (validated !== 'CONFIRMED') return null;
  if (signal.grade !== 'A' && signal.grade !== 'A+') return null;
  if (!signal.alertType || signal.alertType === 'NO ALERT') return null;
  if (signal.entry == null || signal.sl == null || signal.tp1 == null) return null;

  const emoji = signal.direction === 'BUY' || signal.direction === 'Bullish' ? '🟢' : '🔴';
  const dirLabel = signal.direction === 'BUY' || signal.direction === 'Bullish' ? 'BUY' : 'SELL';
  const biasEmoji = signal.bias === 'Bullish' ? '📈' : signal.bias === 'Bearish' ? '📉' : '➡️';

  const entry = signal.entry, sl = signal.sl ?? signal.stopLoss, tp1 = signal.tp1 ?? signal.takeProfit, tp2 = signal.tp2;

  // RR recomputed from levels — source of truth
  let rr = null;
  const risk = Math.abs(Number(entry) - Number(sl));
  const reward = Math.abs(Number(tp1) - Number(entry));
  if (risk > 0) rr = reward / risk;
  if (!Number.isFinite(rr)) { try { rr = getSettings()?.minRR || 2.5; } catch { rr = 2.5; } }

  // Score is /20 everywhere now. Old code printed /16.
  const scoreText = signal.score20 != null ? `${signal.score20}/20` : `${signal.score?.total ?? signal.confidence ?? '—'}`;

  let out = `<b>${emoji} ${sym} — ${dirLabel} SIGNAL • ${signal.alertType}</b>\n\n` +
    `<b>Status:</b> CONFIRMED • Grade ${signal.grade}\n` +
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