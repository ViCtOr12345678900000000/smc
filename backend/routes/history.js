import { Router } from 'express';
import { getHistory, addTrade, updateTradeResult, updateTradeLevels, addPartialResult, moveTradeStopToBE, getStats, deleteTrade, deleteDuplicates, getTradesToday } from '../services/history.js';
import { normalizeSymbol } from '../services/alerts.js';
import { importLegacyHistory, migrateLocalHistoryFile } from '../services/history.js';
const router = Router();

const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
function originOf(t) {
  const explicit = String(t?.signalOrigin || '').toUpperCase();
  if (explicit && explicit !== 'UNKNOWN') return explicit;
  const id = String(t?.id || '');
  if (id.startsWith('MANUAL')) return 'MANUAL';
  if (id.startsWith('ENGINE')) return 'ENGINE';
  if (id.startsWith('CONTEXTUAL')) return 'CONTEXTUAL';
  if (id.startsWith('GEMINI')) return 'GEMINI';
  if (t?.source === 'ENGINE_INDEPENDENT') return 'ENGINE';
  return 'GEMINI'; // confirmed-publication rows (OPP- ids) carry no origin label and are Gemini
}
// Realized R: use the stored value; if missing on a closed trade, derive it from exit price, else -1R on a loss.
function realizedR(t) {
  const stored = num(t.pnlR);
  if (Number.isFinite(stored)) return stored;
  if (!['WIN', 'LOSS', 'BE'].includes(String(t.result || '').toUpperCase())) return null;
  const entry = num(t.entry), sl = num(t.sl), exit = num(t.exitPrice);
  const risk = Math.abs(entry - sl);
  if (Number.isFinite(exit) && Number.isFinite(entry) && risk > 0) {
    const dir = String(t.direction || t.side || '').toUpperCase().startsWith('S') ? -1 : 1;
    return Number((((exit - entry) * dir) / risk).toFixed(2));
  }
  if (String(t.result).toUpperCase() === 'LOSS') return -1;
  return null;
}
function normalizeTrade(t) {
  const candidates = [t.score20, t.score?.total, t.scoreTotal, t.validatedScore, typeof t.score === 'number' ? t.score : null].map(num).filter(Number.isFinite);
  const raw = candidates.find(v => v > 0) ?? candidates[0] ?? null;
  const score20 = raw == null ? null : Math.max(0, Math.min(20, Math.round(raw)));
  return { ...t, score20, pnlR: realizedR(t), score: { total: score20, grade: t.grade || t.score?.grade || null, label: t.finalDecision || t.score?.label || '' } };
}
function calcStats(trades) {
  const closed = trades.filter(t => ['WIN', 'LOSS', 'BE'].includes(t.result));
  const open = trades.filter(t => !t.result || t.result === 'OPEN');
  const wins = closed.filter(t => t.result === 'WIN').length;
  const losses = closed.filter(t => t.result === 'LOSS').length;
  const totalRClosed = closed.reduce((a, t) => a + (Number(t.pnlR) || 0), 0);
  const openPotentialR = open.reduce((a, t) => a + (Number(t.rr) || 0), 0);
  const bySystem = Object.fromEntries(['ENGINE','GEMINI'].map(system => {
    const rows = trades.filter(t => originOf(t) === system);
    const done = rows.filter(t => ['WIN','LOSS','BE'].includes(String(t.result || '').toUpperCase()));
    const winsForSystem = done.filter(t => t.result === 'WIN').length;
    const grossWin = done.filter(t => Number(t.pnlR) > 0).reduce((a,t)=>a+Number(t.pnlR),0);
    const grossLoss = Math.abs(done.filter(t => Number(t.pnlR) < 0).reduce((a,t)=>a+Number(t.pnlR),0));
    const netR = done.reduce((a,t)=>a+Number(t.pnlR||0),0);
    return [system,{signals:rows.length,closed:done.length,open:rows.filter(t=>!t.result||t.result==='OPEN').length,wins:winsForSystem,losses:done.filter(t=>t.result==='LOSS').length,winRate:done.length?+(winsForSystem/done.length*100).toFixed(1):null,profitFactor:grossLoss?+(grossWin/grossLoss).toFixed(2):grossWin?null:0,expectancy:done.length?+(netR/done.length).toFixed(3):null,totalR:+netR.toFixed(3)}];
  }));
  return {
    bySystem,
    total: trades.length,
    open: open.length,
    closed: closed.length,
    wins, losses,
    winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
    winRateLabel: closed.length ? `${((wins / closed.length) * 100).toFixed(1)}%` : '—',
    totalR: totalRClosed,
    openPotentialR,
    avgRR: closed.length ? totalRClosed / closed.length : 0,
  };
}

router.get('/', async (req, res) => {
  try {
    const trades = (await getHistory()).map(normalizeTrade);
    const symbol = req.query.symbol ? normalizeSymbol(req.query.symbol) : null;
    const filtered = symbol ? trades.filter(t => t.symbol === symbol) : trades;
    res.json({ trades: filtered, data: filtered, stats: calcStats(filtered), count: filtered.length, source: 'supabase' });
  } catch (e) { res.status(503).json({ error: e.message, source: 'supabase-unavailable' }); }
});
router.get('/stats', async (req, res) => {
  try {
    const stats = await getStats();
    res.json({ data: stats, stats, source: 'supabase' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.get('/today/:symbol', async (req, res) => {
  try {
    const list = (await getTradesToday(normalizeSymbol(req.params.symbol))).map(normalizeTrade);
    res.json({ data: list, trades: list, count: list.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// One-time protected import. Send the exported /api/history response or { trades: [...] }.
router.post('/migrate', async (req, res) => {
  try {
    const expected = process.env.HISTORY_MIGRATION_TOKEN;
    if (!expected || req.get('x-history-migration-token') !== expected) return res.status(401).json({ error: 'Unauthorized migration request.' });
    const incoming = Array.isArray(req.body?.trades) ? req.body.trades : Array.isArray(req.body?.data) ? req.body.data : null;
    const result = incoming ? await importLegacyHistory(incoming) : await migrateLocalHistoryFile();
    res.json({ ok: true, ...result, source: 'supabase' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/', async (req, res) => {
  try {
    const t = req.body;
    if (!t?.symbol || t?.entry == null) return res.status(400).json({ error: 'symbol + entry required' });
    const origin = String(t.signalOrigin || (t.source === 'ENGINE_INDEPENDENT' ? 'ENGINE' : 'GEMINI')).toUpperCase();
    if (!['ENGINE','GEMINI','MANUAL'].includes(origin)) return res.status(400).json({ error: 'signalOrigin must be ENGINE, GEMINI or MANUAL' });
    if (t.isGeminiPending || t.geminiError || String(t.validatedStatus || t.status || '').toUpperCase() !== 'CONFIRMED') {
      return res.status(400).json({ error: 'Only independently CONFIRMED signals can be saved.' });
    }
    const saved = await addTrade({
      ...t,
      id: t.id || `${t.symbol}-${t.entry}-${Date.now()}`,
      status: t.status || 'CONFIRMED',
      validatedStatus: t.validatedStatus || 'CONFIRMED',
      timestamp: t.timestamp || new Date().toISOString(),
      source: t.source || 'manual-telegram-restore',
    }, { force: true });
    if (!saved) return res.status(400).json({ error: 'Signal was not accepted into history.' });
    res.json({ ok: true, trade: normalizeTrade(saved) });
  } catch (e) {
    console.error('Manual add trade:', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/partial', async (req, res) => {
  try {
    const trade = await addPartialResult(req.params.id, req.body || {});
    res.json(trade || { error: 'not found' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/:id/close', async (req, res) => {
  try {
    const { exitPrice, pnlR } = req.body || {};
    const result = req.body?.result === 'BE' ? 'BE' : null;
    const closed = await updateTradeResult(req.params.id, result, exitPrice, pnlR);
    if (!closed) return res.status(404).json({ error: 'Trade not found' });
    res.json(closed);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/:id/be', async (req, res) => {
  try { const moved = await moveTradeStopToBE(req.params.id); if (!moved) return res.status(404).json({ error: 'Trade not found' }); res.json(moved); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/:id/cancel', async (req, res) => {
  const cancelled = await updateTradeResult(req.params.id, 'CANCELLED', null, 0);
  if (!cancelled) return res.status(404).json({ error: 'Trade not found' });
  res.json(cancelled);
});
router.patch('/:id', async (req, res) => {
  const { result, exitPrice, pnlR, moveSLToBE } = req.body || {};
  res.json(await updateTradeResult(req.params.id, result, exitPrice, pnlR, { moveSLToBE }) || { error: 'not found' });
});
router.patch('/:id/levels', async (req, res) => {
  try {
    const out = await updateTradeLevels(req.params.id, req.body || {});
    if (!out) return res.status(404).json({ error: 'Trade not found' });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
router.delete('/duplicates', async (req, res) => res.json(await deleteDuplicates()));
router.delete('/:id', async (req, res) => res.json({ trades: await deleteTrade(req.params.id) }));
export default router;
