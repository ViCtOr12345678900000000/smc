import axios from 'axios';
import { getSettings } from './settings.js';

const lastStatus = new Map();

export async function checkAndAlert(engineResult) {
  const settings = getSettings();
  if (!settings.alertsEnabled) return null;

  const prev = lastStatus.get(engineResult.symbol);
  const curr = engineResult.status;

  // Only alert when status CHANGES - prevents spam every 60s
  if (prev === curr) return null;
  lastStatus.set(engineResult.symbol, curr);

  const shouldAlert =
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
    `TP1: ${engineResult.tp1 || '-'}\n` +
    `TP2: ${engineResult.tp2 || '-'}\n` +
    `RR: ${engineResult.rr || '-'}R\n` +
    `${engineResult.aiExplanation || engineResult.reason || ''}`;

  if (settings.alertTelegram && settings.telegramBotToken && settings.telegramChatId) {
    try {
      await axios.post(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
        chat_id: settings.telegramChatId,
        text: msg,
      });
      console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr}`);
    } catch (e) {
      console.error('Telegram alert failed:', e.response?.data?.description || e.message);
    }
  }

  return { type: 'alert', symbol: engineResult.symbol, status: curr, message: msg, time: new Date().toISOString() };
}