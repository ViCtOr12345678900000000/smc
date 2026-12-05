import { Router } from 'express';
import { getSettings, saveSettings, DEFAULT_SETTINGS } from '../services/settings.js';
import { sendTelegram, formatSignalAlert, decimalsFor } from '../services/telegram.js';

const router = Router();

router.get('/', async (req, res) => {
  try { res.json(await getSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ALLOW ALL: only alertTelegram is forced. alertOnTesting / alertOnConfirmed / alertOnInvalidated pass through.
router.post('/', async (req, res) => {
  try { res.json(await saveSettings({ ...(req.body || {}), alertTelegram: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/reset', async (req, res) => {
  try { res.json(await saveSettings({ ...DEFAULT_SETTINGS, alertTelegram: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/test-telegram', async (req, res) => {
  const { telegramBotToken, telegramChatId } = req.body || {};
  const settings = await getSettings();
  const token = telegramBotToken || settings.telegramBotToken;
  const chatId = telegramChatId || settings.telegramChatId;
  if (!token || !chatId) return res.status(400).json({ error: 'Bot Token + Chat ID missing' });
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: `✅ SMC GOD MODE — Telegram test OK. Alerts active: ${[settings.alertOnTesting && 'TESTING', settings.alertOnConfirmed && 'CONFIRMED', settings.alertOnInvalidated && 'INVALIDATED'].filter(Boolean).join(' • ') || 'NONE'}` })
    });
    const data = await r.json();
    if (!data.ok) throw new Error(data.description || 'Telegram failed');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function handleSampleSetup(req, res) {
  try {
    const settings = await getSettings();
    const token = req.body?.telegramBotToken || settings.telegramBotToken;
    const chatId = req.body?.telegramChatId || settings.telegramChatId;
    if (!token || !chatId) return res.status(400).json({ error: 'Bot Token + Chat ID missing — paste in Settings first' });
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
    const ok = await sendTelegram(msg, token, chatId);
    if (!ok) return res.status(500).json({ error: 'Telegram send failed — check Bot Token / Chat ID' });
    res.json({ ok: true, sample });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
router.post('/sample-setup', handleSampleSetup);
router.post('/sample-telegram', handleSampleSetup);
router.post('/test-sample', handleSampleSetup);
export default router;
