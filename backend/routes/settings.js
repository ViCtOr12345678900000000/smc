import { Router } from 'express';
import { getSettings, saveSettings, setGeminiEnabled, DEFAULT_SETTINGS } from '../services/settings.js';
import { sendTelegram, formatSignalAlert, decimalsFor } from '../services/telegram.js';
import { clearAnalyticsData } from '../services/persist.js';
import { resetAnalyticsRuntime } from '../services/analyticsReset.js';
import { clearSystemSetupHistory } from '../services/history.js';

const router = Router();

router.get('/', async (req, res) => {
  try { res.json(await getSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/status', async (req, res) => {
  try {
    const s = await getSettings();
    res.json({
      geminiEnabled: !!s.geminiEnabled,
      symbols: s.symbols || [],
      symbolCount: (s.symbols || []).length,
      hasGeminiKey: !!(process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY_SIGNALS),
      hasTelegram: !!((s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) && ((s.telegramChatId || process.env.TELEGRAM_CHAT_ID) || (s.telegramChannelId || process.env.TELEGRAM_CHANNEL_ID))),
      hasTelegramToken: !!(s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN),
      telegramSource: s.telegramBotToken ? 'settings' : (process.env.TELEGRAM_BOT_TOKEN ? 'env' : 'none'),
      alertsEnabled: s.alertsEnabled !== false,
      contextualAlertsEnabled: s.contextualAlertsEnabled !== false,
      alertOnPending: s.alertOnPending !== false,
      alertOnConfirmed: s.alertOnConfirmed !== false,
      alertOnTesting: s.alertOnTesting === true,
      minRR: s.minRR,
      minScore20: s.minScore20 ?? s.minScore,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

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
    if (body.alertTelegram == null) body.alertTelegram = true;
    // v4.7 FIX: normalise both, but payload wins — never force 15.
    if (body.minScore != null && body.minScore20 == null) body.minScore20 = body.minScore;
    if (body.minScore20 != null && body.minScore == null) body.minScore = body.minScore20;
    if (Array.isArray(body.symbols) && body.symbols.length === 0) {
      console.log('[Settings] Ignoring empty symbols[] — keeping existing symbol list');
      delete body.symbols;
    }
    if (body.minRR != null) body.minRR = Math.min(5, Math.max(1, Number(body.minRR) || 2.0));
    // v4.7 FIX: was `|| 15` — that snapped any falsy value to 15. Now `|| 12`.
    // Also: if minScore is 12, minScore20 must also be 12, or Gemini gate stays at 15 while Engine is at 12.
    if (body.minScore20 != null) {
      const v = Number(body.minScore20);
      body.minScore20 = Math.min(20, Math.max(0, Number.isFinite(v) ? v : 12));
      body.minScore = body.minScore20;
    }
    if (body.minScore != null) {
      const v = Number(body.minScore);
      body.minScore = Math.min(20, Math.max(0, Number.isFinite(v) ? v : 12));
      body.minScore20 = body.minScore;
    }
    // v4.7 FIX: when freezing, snapshot CURRENT score into frozenRules.
    // Old code left frozenRules at { minScore: 15 } forever, so reload always came back as 15.
    if (body.rulesFrozen) {
      const frozenScore = Number(body.minScore ?? body.minScore20 ?? 12);
      body.frozenRules = {
        ...(body.frozenRules || {}),
        minScore: frozenScore,
        minScore20: frozenScore,
        minRR: body.minRR ?? 2.0,
        requireSweep: body.requireSweep ?? true,
        requireDisplacement: body.requireDisplacement ?? true,
        requireHTFAlignment: body.requireHTFAlignment ?? true,
        requireFreshZone: body.requireFreshZone ?? true,
      };
      body.frozenAt = body.frozenAt || new Date().toISOString();
    }
    res.json(await saveSettings(body));
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/reset', async (req, res) => {
  try {
    // v4.7 FIX: reset should go to 12, not DEFAULT_SETTINGS' old 15.
    res.json(await saveSettings({ ...DEFAULT_SETTINGS, minScore: 12, minScore20: 12, frozenRules: { ...(DEFAULT_SETTINGS.frozenRules || {}), minScore: 12, minScore20: 12 }, alertTelegram: true }));
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/reset-analytics', async (req, res) => {
  try {
    const cleared = await clearAnalyticsData();
    const systemHistory = await clearSystemSetupHistory();
    cleared.systemTrades = systemHistory.removed;
    await resetAnalyticsRuntime();
    res.json({ ok: true, cleared, preserved: ['manual/unknown-origin trade journal entries', 'settings and API configuration', 'risk rules', 'static S/R and zone registries'], message: 'Analytics/testing data reset. Manual/unknown-origin journal entries and settings were preserved; Engine/Gemini setup rows were cleared to reset dual-system performance.' });
  } catch (e) {
    console.error('[Settings] Analytics reset failed:', e);
    res.status(500).json({ error: e.message || 'Analytics reset failed' });
  }
});

router.post('/test-telegram', async (req, res) => {
  const { telegramBotToken, telegramChatId, telegramChannelId } = req.body || {};
  const settings = await getSettings();
  const token = telegramBotToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
  const chatId = telegramChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
  const channelId = telegramChannelId || settings.telegramChannelId || process.env.TELEGRAM_CHANNEL_ID;
  if (!token || (!chatId && !channelId)) return res.status(400).json({ error: 'Bot Token + Chat ID missing' });
  try {
    const text = `✅ SMC GOD MODE — Telegram test OK. Alerts active: ${[settings.alertOnTesting && 'TESTING', settings.alertOnConfirmed && 'CONFIRMED', settings.alertOnInvalidated && 'INVALIDATED', settings.alertOnPending && 'PENDING'].filter(Boolean).join(' • ') || 'NONE'}`;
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
    const minRR = settings.minRR ?? 2.0;
    const entry = 1.08416;
    const risk = 0.00150;
    const direction = 'Bearish';
    const sl = +(entry + risk).toFixed(dec);
    const tp1 = +(entry - risk * minRR).toFixed(dec);
    const tp2 = +(entry - risk * (minRR + 1)).toFixed(dec);
    const sample = {
      symbol, status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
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
