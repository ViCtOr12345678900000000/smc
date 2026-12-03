import axios from 'axios';
import { getSettings } from './settings.js';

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

export async function sendTelegram(message, overrideToken, overrideChatId) {
  if (!message) return false;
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

// INTEGRATED: Every WS / bell alert → Telegram.
// formatSignalAlert() returns null for non-CONFIRMED / non-A alerts — correct for BUY/SELL signals.
// This one is for ZONE APPROACHING / TESTED / REJECTION / INVALIDATED — they have no entry/SL/TP yet.
export function formatWsAlert(a) {
  const t = a.alertType || a.validatedStatus || a.status || 'ALERT';
  if (!t || t === 'NO ALERT') return null;
  // INTEGRATED FIX v5: Never format a contradictory INVALIDATED (16/20 + bullish) — alerts.js already blocks it,
  // this is a second guard in case formatWsAlert is called directly.
  if ((a.validatedStatus === 'INVALIDATED' || a.status === 'INVALIDATED') && (a.score20 ?? 0) >= 12) return null;
  const emoji = /BUY|BULLISH/.test(t) ? '🟢' : /SELL|BEARISH/.test(t) ? '🔴' : /INVALIDATED/.test(t) ? '⛔' : /APPROACHING|TESTED/.test(t) ? '👁️' : '🔔';
  let out = `<b>${emoji} ${a.symbol} — ${t}</b>\n\n` +
    `<b>Status:</b> ${a.validatedStatus || a.status || '—'}\n` +
    `<b>Zone:</b> ${a.activeZone?.name || a.activeZone?.type || '—'}\n`;
  if (a.score20 != null) out += `<b>Score:</b> ${a.score20}/20\n`;
  if (a.entry != null) out += `<b>Entry:</b> ${fmt(a.symbol, a.entry)}\n`;
  if (a.sl != null) out += `<b>SL:</b> ${fmt(a.symbol, a.sl)}\n`;
  if (a.tp1 != null) out += `<b>TP1:</b> ${fmt(a.symbol, a.tp1)}\n`;
  out += `<b>Reason:</b> ${a.alertReason || a.message || a.reason || '—'}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

// INTEGRATED: Dedupe — same symbol + alertType + zone = same alert, send once.
// Without this, every 60s poll re-sends the same ZONE APPROACHING 10x.
const _sentAlerts = new Set();
export function wsAlertKey(a) {
  return `${a.symbol}-${a.alertType || a.validatedStatus || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}`;
}
export async function sendWsAlert(a) {
  const key = wsAlertKey(a);
  if (_sentAlerts.has(key)) return false;
  const msg = formatWsAlert(a);
  if (!msg) return false;
  const ok = await sendTelegram(msg);
  if (ok) {
    _sentAlerts.add(key);
    if (_sentAlerts.size > 200) _sentAlerts.delete([..._sentAlerts][0]);
  }
  return ok;
}

// Your original CONFIRMED-only gate — UNCHANGED, for real BUY/SELL signals only.
export function formatSignalAlert(signal, symbol) {
  const sym = symbol || signal.symbol;
  const validated = signal.validatedStatus || signal.status;
  if (validated !== 'CONFIRMED') return null;
  const grade = signal.grade || signal.score?.grade || signal.score?.label;
  if (grade !== 'A' && grade !== 'A+') return null;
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
  // INTEGRATED FIX: Was 2.5 — minRR is now 2.0 everywhere.
  if (!Number.isFinite(rr)) { try { rr = getSettings()?.minRR || 2.0; } catch { rr = 2.0; } }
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
export default { sendTelegram, formatSignalAlert, formatAlert, formatWsAlert, sendWsAlert, wsAlertKey, fmt, decimalsFor };