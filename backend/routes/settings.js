import { Router } from 'express';
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '../services/settings.js';

const router = Router();

router.get('/', (req, res) => res.json(getSettings()));

router.post('/', (req, res) => res.json(saveSettings(req.body || {})));

router.post('/reset', (req, res) => res.json(saveSettings({ ...DEFAULT_SETTINGS })));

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
      body: JSON.stringify({ chat_id: chatId, text: '✅ SMC GOD MODE — Telegram test OK. Alerts are connected.' })
    });
    const data = await r.json();
    if (!data.ok) throw new Error(data.description || 'Telegram failed');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;