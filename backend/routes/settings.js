import { Router } from 'express';
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '../services/settings.js';
import { sendTelegram, formatSignalAlert, decimalsFor } from '../services/telegram.js';

const router = Router();

router.get('/', (req, res) => res.json(getSettings()));

router.post('/', (req, res) => res.json(saveSettings({ ...(req.body || {}), alertTelegram: true })));

router.post('/reset', (req, res) => res.json(saveSettings({ ...DEFAULT_SETTINGS, alertTelegram: true })));

// Test Telegram — needed by SettingsPage
router.post('/test-telegram', async (req, res) => {
  const { telegramBotToken, telegramChatId } = req.body || {};
  const settings = getSettings();
  const token = telegramBotToken || settings.telegramBotToken;
  const chatId = telegramChatId || settings.telegramChatId;
  if (!token || !chatId) return res.status(400).json({ error: 'Bot Token + Chat ID missing' });
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: '✅ SMC GOD MODE — Telegram test OK. Alerts are connected. Telegram is ALWAYS ON.' })
    });
    const data = await r.json();
    if (!data.ok) throw new Error(data.description || 'Telegram failed');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// INTEGRATED: Real Sample Setup — backend builds it from Settings minRR.
// Registered under 3 names so whatever your SettingsPage button calls will hit it.
async function handleSampleSetup(req, res) {
  try {
    const settings = getSettings();
    // INTEGRATED: Use token/chat from body OR Settings — same as test-telegram.
    // Before, sample ignored body and relied only on .env in telegram.js.
    const token = req.body?.telegramBotToken || settings.telegramBotToken;
    const chatId = req.body?.telegramChatId || settings.telegramChatId;
    if (!token || !chatId) return res.status(400).json({ error: 'Bot Token + Chat ID missing — paste in Settings first' });

    const symbol = 'EURUSD';
    const dec = decimalsFor(symbol); // 5, NOT 2
    const minRR = settings.minRR || 2.5;
    const entry = 1.08416;
    const risk = 0.00150; // 15 pips — realistic EURUSD risk
    const direction = 'Bearish';
    const sl = +(entry + risk).toFixed(dec); // Bearish: SL above entry
    const tp1 = +(entry - risk * minRR).toFixed(dec); // 1.08041 at 2.5R
    const tp2 = +(entry - risk * (minRR + 1)).toFixed(dec); // 1.07891 at 3.5R

    const sample = {
      symbol, status: 'CONFIRMED', direction, bias: 'Bearish',
      // INTEGRATED FIX: Was missing — formatSignalAlert returned null without these.
      isSample: true,
      grade: 'A',
      alertType: 'SAMPLE SETUP',
      currentPrice: entry, entry, sl, tp1, tp2, rr: minRR,
      score: { total: 13, grade: 'A', label: 'High-quality setup' },
      reason: 'All mandatory conditions met • Grade A • Buy-side Sweep Reversal',
    };

    // INTEGRATED: Check format first — if gate returns null, tell frontend why, don't send empty.
    const msg = formatSignalAlert(sample, symbol);
    if (!msg) return res.status(500).json({ error: 'Sample blocked by formatSignalAlert gate — check grade/status/levels' });

    // INTEGRATED: Pass token/chat explicitly — telegram.js now accepts (message, token, chatId)
    const ok = await sendTelegram(msg, token, chatId);
    if (!ok) return res.status(500).json({ error: 'Telegram send failed — check Bot Token / Chat ID in Settings' });
    res.json({ ok: true, sample });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
router.post('/sample-setup', handleSampleSetup);
router.post('/sample-telegram', handleSampleSetup);
router.post('/test-sample', handleSampleSetup);

export default router;