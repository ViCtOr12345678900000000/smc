import { Router } from 'express';
import axios from 'axios';
import { getSettings, saveSettings } from '../services/settings.js';

const router = Router();

router.get('/', (req, res) => res.json(getSettings()));

router.post('/', (req, res) => res.json(saveSettings(req.body)));

// NEW: Test Telegram - used by SettingsPage "Send Test Telegram" button
router.post('/test-telegram', async (req, res) => {
  // Use body if provided, else use saved settings
  const saved = getSettings();
  const telegramBotToken = req.body?.telegramBotToken || saved.telegramBotToken;
  const telegramChatId = req.body?.telegramChatId || saved.telegramChatId;

  if (!telegramBotToken || !telegramChatId) {
    return res.status(400).json({ error: 'Bot Token + Chat ID required. Paste them in Settings first.' });
  }

  try {
    const r = await axios.post(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      chat_id: telegramChatId,
      text: '✅ SMC Intelligence connected!\nYou will get TESTING / CONFIRMED / INVALIDATED alerts here.',
    });
    res.json({ ok: true, messageId: r.data?.result?.message_id });
  } catch (e) {
    const desc = e.response?.data?.description || e.message;
    console.error('Test Telegram failed:', desc);
    res.status(400).json({ error: desc + ' — Did you press START on your bot?' });
  }
});

export default router;