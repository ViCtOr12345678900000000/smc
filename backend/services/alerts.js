import axios from 'axios';
import { getSettings } from './settings.js';

const lastStatus = new Map();

export async function checkAndAlert(engineResult, force = false) {
  const settings = getSettings();
  if (!settings.alertsEnabled && !force) return null;

  const prev = lastStatus.get(engineResult.symbol);
  const curr = engineResult.status;

  // Only alert when status CHANGES - prevents spam every 60s
  // force=true bypasses this for the Sample button
  if (!force && prev === curr) return null;
  lastStatus.set(engineResult.symbol, curr);

  const shouldAlert =
    force ||
    (curr === 'TESTING' && settings.alertOnTesting) ||
    (curr === 'CONFIRMED' && settings.alertOnConfirmed) ||
    (curr === 'INVALIDATED' && settings.alertOnInvalidated);

  if (!shouldAlert) return null;

  const emoji = curr === 'CONFIRMED' ? '🚨' : curr === 'TESTING' ? '👀' : '❌';

  const msg = `${emoji} SMC Intelligence\n` +
    `${engineResult.symbol} → ${curr}\n` +
    `Dir: ${engineResult.direction || '-'}\n` +
    `Price: ${engineResult.price}\n` +
    `Score: ${engineResult.score?.total ?? 0}/14\n` +
    `Entry: ${engineResult.entry || '-'}\n` +
    `SL: ${engineResult.sl || '-'}\n` +
    `TP1: ${engineResult.tp1 || engineResult.tp || '-'}\n` +
    `TP2: ${engineResult.tp2 || '-'}\n` +
    `RR: ${engineResult.rr || '-'}R\n` +
    `${engineResult.aiExplanation || engineResult.reason || ''}`;

  // Use settings first, fall back to env vars (Render)
  const token = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
  const chatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
  const telegramEnabled = settings.alertTelegram ?? true;

  if (!telegramEnabled) console.log('Telegram skipped: alertTelegram is false in settings');
  if (!token) console.log('Telegram skipped: no bot token in settings or TELEGRAM_BOT_TOKEN env');
  if (!chatId) console.log('Telegram skipped: no chat id in settings or TELEGRAM_CHAT_ID env');

  let telegramOk = false;
  let telegramError = null;

  if (telegramEnabled && token && chatId) {
    try {
      await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: chatId,
        text: msg,
      });
      console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr}`);
      telegramOk = true;
    } catch (e) {
      telegramError = e.response?.data?.description || e.message;
      console.error('Telegram alert failed:', telegramError);
    }
  }

  return { type: 'alert', symbol: engineResult.symbol, status: curr, message: msg, time: new Date().toISOString(), telegramOk, telegramError };
}