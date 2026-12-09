import { Router } from 'express';
import { getHistory, addTrade, updateTradeResult, addPartialResult, moveTradeStopToBE, getStats, deleteTrade, deleteDuplicates, getTradesToday } from '../services/history.js';
import { normalizeSymbol } from '../services/alerts.js';
import { importLegacyHistory, migrateLocalHistoryFile } from '../services/history.js';
const router = Router();

function originOf(t = {}) {
  const explicit = String(t.signalOrigin || t.system || '').toUpperCase();
  const source = String(t.source || t.provider || t.aiProvider || '').toUpperCase();
  const id = String(t.id || '').toUpperCase();
  if (explicit === 'ENGINE' || source.includes('ENGINE_INDEPENDENT') || id.startsWith('ENGINE-')) return 'ENGINE';
  if (explicit === 'GEMINI' || source.includes('GEMINI') || id.startsWith('GEMINI-') || t.geminiModel || t._usedModel) return 'GEMINI';
  return 'UNKNOWN';
}
function normalizeTrade(t) {
  const candidates = [t.score20, t.score?.total, t.scoreTotal, t.validatedScore, typeof t.score === 'number' ? t.score : null].map(Number).filter(Number.isFinite);
  const raw = candidates.find(v => v > 0) ?? candidates[0] ?? 0;
  const score20 = Math.max(0, Math.min(20, Math.round(raw)));
  return { ...t, signalOrigin: originOf(t), score20, score: { total: score20, grade: t.grade || t.score?.grade || 'C', label: t.finalDecision || t.score?.label || '' } };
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
    const origin = originOf(t);
    if (!['ENGINE','GEMINI'].includes(origin)) return res.status(400).json({ error: 'signalOrigin must be ENGINE or GEMINI' });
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
    res.json(await updateTradeResult(req.params.id, null, exitPrice, pnlR) || { error: 'not found' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/:id/be', async (req, res) => {
  try {
    const id = String(req.params.id);
    let updated = await moveTradeStopToBE(id);

    // A trade can be visible in the browser ledger before it has a matching Supabase row.
    // In that case persist the exact selected trade under the same ID, then apply BE.
    // Origin is metadata, not a reason to reject a valid tracker update.
    if (!updated && req.body?.trade?.symbol && req.body?.trade?.entry != null) {
      const t = req.body.trade;
      const safeTrade = {
        ...t,
        id,
        symbol: String(t.symbol).toUpperCase(),
        signalOrigin: originOf(t),
        status: t.status || t.validatedStatus || 'CONFIRMED',
        validatedStatus: t.validatedStatus || t.status || 'CONFIRMED',
        result: 'OPEN',
        pnlR: null,
        exitPrice: null,
      };
      await addTrade(safeTrade, { force: true });
      updated = await moveTradeStopToBE(id);
    }
    if (!updated) return res.status(404).json({ error: 'Trade was not found and could not be restored. Refresh history and try again.' });
    return res.json(normalizeTrade(updated));
  } catch (e) {
    console.error('History BE update failed:', e.message);
    return res.status(500).json({ error: e.message || 'Could not persist break-even update.' });
  }
});
router.post('/:id/cancel', async (req, res) => {
  res.json(await updateTradeResult(req.params.id, 'CANCELLED', null, 0) || { error: 'not found' });
});
router.patch('/:id', async (req, res) => {
  const { result, exitPrice, pnlR, moveSLToBE } = req.body || {};
  res.json(await updateTradeResult(req.params.id, result, exitPrice, pnlR, { moveSLToBE }) || { error: 'not found' });
});
router.delete('/duplicates', async (req, res) => res.json(await deleteDuplicates()));
router.delete('/:id', async (req, res) => res.json({ trades: await deleteTrade(req.params.id) }));
export default router;
