import { Router } from 'express';
import { getSettings, saveSettings, setGeminiEnabled, DEFAULT_SETTINGS } from '../services/settings.js';
import { sendTelegram, formatSignalAlert, decimalsFor } from '../services/telegram.js';

const router = Router();

router.get('/', async (req, res) => {
  try { res.json(await getSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// UPGRADED: one-call diagnosis for "Gemini OFF" + "only 6 symbols".
// GET /api/settings/status -> { geminiEnabled, symbols, symbolCount, hasGeminiKey, hasTelegram, alertsEnabled, alertOnPending }
router.get('/status', async (req, res) => {
  try {
    const s = await getSettings();
    res.json({
      geminiEnabled: !!s.geminiEnabled,
      symbols: s.symbols || [],
      symbolCount: (s.symbols || []).length,
      hasGeminiKey: !!(process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY_SIGNALS),
      // UPGRADED: was settings.json only. Now includes .env fallback — same logic sendTelegram actually uses.
      // Before, Settings page showed Telegram OFF even when .env token would have worked.
      hasTelegram: !!((s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) && ((s.telegramChatId || process.env.TELEGRAM_CHAT_ID) || (s.telegramChannelId || process.env.TELEGRAM_CHANNEL_ID))),
      hasTelegramToken: !!(s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN),
      telegramSource: s.telegramBotToken ? 'settings' : (process.env.TELEGRAM_BOT_TOKEN ? 'env' : 'none'),
      alertsEnabled: s.alertsEnabled !== false,
      alertOnPending: s.alertOnPending !== false,
      alertOnConfirmed: s.alertOnConfirmed !== false,
      alertOnTesting: s.alertOnTesting === true,
      minRR: s.minRR,
      minScore20: s.minScore20 ?? s.minScore,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// UPGRADED: one-tap fix for "Gemini OFF" — forces geminiEnabled: true in settings.json.
// POST /api/settings/gemini-on -> returns updated settings. No body needed.
router.post('/gemini-on', async (req, res) => {
  try { res.json(await setGeminiEnabled(true)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/gemini-off', async (req, res) => {
  try { res.json(await setGeminiEnabled(false)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    // UPGRADED: was `alertTelegram: true` forced — toggle could never turn OFF. Now only default if missing.
    if (body.alertTelegram == null) body.alertTelegram = true;
    // UPGRADED: frontend SettingsPage may send minScore (old) or minScore20 (new) — normalise both.
    if (body.minScore != null && body.minScore20 == null) body.minScore20 = body.minScore;
    if (body.minScore20 != null && body.minScore == null) body.minScore = body.minScore20;
    // UPGRADED: guard against wiping symbols — a failed frontend load sends symbols: [] and scanner then runs on 0 symbols.
    // If symbols is present but empty, drop it so saveSettings keeps the existing list.
    if (Array.isArray(body.symbols) && body.symbols.length === 0) {
      console.log('[Settings] Ignoring empty symbols[] — keeping existing symbol list');
      delete body.symbols;
    }
    // UPGRADED: clamp minRR / minScore20 so a bad frontend value can't make CONFIRMED impossible (e.g. minRR 99).
    if (body.minRR != null) body.minRR = Math.min(5, Math.max(1, Number(body.minRR) || 2.0));
    if (body.minScore20 != null) body.minScore20 = Math.min(20, Math.max(0, Number(body.minScore20) || 15));
    res.json(await saveSettings(body));
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/reset', async (req, res) => {
  try { res.json(await saveSettings({ ...DEFAULT_SETTINGS, alertTelegram: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/test-telegram', async (req, res) => {
  const { telegramBotToken, telegramChatId, telegramChannelId } = req.body || {};
  const settings = await getSettings();
  // UPGRADED: also fall back to .env — same as sendTelegram's getCreds, so Test works even if token is only in Render env.
  const token = telegramBotToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
  const chatId = telegramChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
  const channelId = telegramChannelId || settings.telegramChannelId || process.env.TELEGRAM_CHANNEL_ID;
  if (!token || (!chatId && !channelId)) return res.status(400).json({ error: 'Bot Token + Chat ID missing' });
  try {
    const text = `✅ SMC GOD MODE — Telegram test OK. Alerts active: ${[settings.alertOnTesting && 'TESTING', settings.alertOnConfirmed && 'CONFIRMED', settings.alertOnInvalidated && 'INVALIDATED', settings.alertOnPending && 'PENDING'].filter(Boolean).join(' • ') || 'NONE'}`;
    // sendTelegram now sends to BOTH chat + channel
    const ok = await sendTelegram(text, token, chatId, channelId);
    if (!ok) throw new Error('Telegram failed — check Bot Token / Chat ID / Channel Admin');
    res.json({ ok: true, sentTo: [chatId, channelId].filter(Boolean) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function handleSampleSetup(req, res) {
  try {
    const settings = await getSettings();
    const token = req.body?.telegramBotToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = req.body?.telegramChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    const channelId = req.body?.telegramChannelId || settings.telegramChannelId || process.env.TELEGRAM_CHANNEL_ID;
    if (!token || (!chatId && !channelId)) return res.status(400).json({ error: 'Bot Token + Chat ID missing — paste in Settings first' });
    const symbol = 'EURUSD';
    const dec = decimalsFor(symbol);
    // UPGRADED: was `settings.minRR || 2.5` — default in the rest of the app is 2.0, sample used 2.5 so TP looked different from real signals.
    const minRR = settings.minRR ?? 2.0;
    const entry = 1.08416;
    const risk = 0.00150;
    const direction = 'Bearish';
    const sl = +(entry + risk).toFixed(dec);
    const tp1 = +(entry - risk * minRR).toFixed(dec);
    const tp2 = +(entry - risk * (minRR + 1)).toFixed(dec);
    const sample = {
      symbol, status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
      // UPGRADED: was direction only, no side. formatSignalAlert derives side from direction, but be explicit —
      // SELL + Bearish must agree, otherwise toSide() downstream can flip it.
      side: 'SELL', direction, bias: 'Bearish',
      isSample: true, grade: 'A', alertType: 'SAMPLE SETUP',
      currentPrice: entry, livePrice: entry, price: entry,
      entry, sl, tp1, tp2, rr: minRR,
      orderType: 'SELL LIMIT',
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
