import { Router } from 'express';
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '../services/settings.js';
import { sendTelegram, formatSignalAlert, decimalsFor } from '../services/telegram.js';

const router = Router();

router.get('/', async (req, res) => {
  try { res.json(await getSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/', async (req, res) => {
  try { res.json(await saveSettings({ ...(req.body || {}), alertTelegram: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/reset', async (req, res) => {
  try { res.json(await saveSettings({ ...DEFAULT_SETTINGS, alertTelegram: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/test-telegram', async (req, res) => {
  const { telegramBotToken, telegramChatId, telegramChannelId } = req.body || {};
  const settings = await getSettings();
  const token = telegramBotToken || settings.telegramBotToken;
  const chatId = telegramChatId || settings.telegramChatId;
  const channelId = telegramChannelId || settings.telegramChannelId;
  if (!token || (!chatId && !channelId)) return res.status(400).json({ error: 'Bot Token + Chat ID missing' });
  try {
    const text = `✅ SMC GOD MODE — Telegram test OK. Alerts active: ${[settings.alertOnTesting && 'TESTING', settings.alertOnConfirmed && 'CONFIRMED', settings.alertOnInvalidated && 'INVALIDATED'].filter(Boolean).join(' • ') || 'NONE'}`;
    // sendTelegram now sends to BOTH chat + channel
    const ok = await sendTelegram(text, token, chatId, channelId);
    if (!ok) throw new Error('Telegram failed — check Bot Token / Chat ID / Channel Admin');
    res.json({ ok: true, sentTo: [chatId, channelId].filter(Boolean) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function handleSampleSetup(req, res) {
  try {
    const settings = await getSettings();
    const token = req.body?.telegramBotToken || settings.telegramBotToken;
    const chatId = req.body?.telegramChatId || settings.telegramChatId;
    const channelId = req.body?.telegramChannelId || settings.telegramChannelId;
    if (!token || (!chatId && !channelId)) return res.status(400).json({ error: 'Bot Token + Chat ID missing — paste in Settings first' });
    const symbol = 'EURUSD';
    const dec = decimalsFor(symbol);
    const minRR = settings.minRR || 2.5;
    const entry = 1.08416;
    const risk = 0.00150;
    const direction = 'Bearish';
    const sl = +(entry + risk).toFixed(dec);
    const tp1 = +(entry - risk * minRR).toFixed(dec);
    const tp2 = +(entry - risk * (minRR + 1)).toFixed(dec);
    const sample = {
      symbol, status: 'CONFIRMED', validatedStatus: 'CONFIRMED', direction, bias: 'Bearish',
      isSample: true, grade: 'A', alertType: 'SAMPLE SETUP',
      currentPrice: entry, entry, sl, tp1, tp2, rr: minRR,
      score20: 16,
      score: { total: 16, grade: 'A', label: 'High-quality setup' },
      reason: 'All mandatory conditions met • Grade A • Buy-side Sweep Reversal',
      aiExplanation: 'Sample setup — all mandatory conditions met • Grade A • Buy-side Sweep Reversal',
    };
    const msg = formatSignalAlert(sample, symbol);
    if (!msg) return res.status(500).json({ error: 'Sample blocked by formatSignalAlert gate' });
    const ok = await sendTelegram(msg, token, chatId, channelId);
    if (!ok) return res.status(500).json({ error: 'Telegram send failed — check Bot Token / Chat ID / Channel Admin' });
    res.json({ ok: true, sample, sentTo: [chatId, channelId].filter(Boolean) });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
router.post('/sample-setup', handleSampleSetup);
router.post('/sample-telegram', handleSampleSetup);
router.post('/test-sample', handleSampleSetup);
export default router;