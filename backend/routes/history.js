import { Router } from 'express';
import { getHistory, addTrade, updateTradeResult, addPartialResult, moveTradeStopToBE, getStats, deleteTrade, deleteDuplicates, getTradesToday, updateTradeOutcome } from '../services/history.js';
import { normalizeSymbol } from '../services/alerts.js';
import { importLegacyHistory, migrateLocalHistoryFile } from '../services/history.js';
const router = Router();

function originOf(t = {}) {
  if (String(t.signalOrigin || t.system || t.origin || '').trim().toUpperCase() === 'MANUAL' || t.isManual) return 'MANUAL';
  if (t.isContextual || String(t.signalOrigin || t.system || t.origin || '').toUpperCase() === 'CONTEXTUAL' || String(t.id || '').toUpperCase().startsWith('CONTEXTUAL-')) return 'CONTEXTUAL';
  const explicit = [t.signalOrigin,t.system,t.origin,t.signalSystem,t.aiSystem,t.strategy].map(v=>String(v||'').trim().toUpperCase());
  const source = [t.source,t.provider,t.aiProvider,t.model,t.geminiModel,t._usedModel].map(v=>String(v||'').toUpperCase()).join(' ');
  const id = String(t.id || '').toUpperCase();
  if (explicit.some(v=>['ENGINE','SMC_ENGINE','SMC ENGINE','ENGINE_INDEPENDENT'].includes(v)) || source.includes('ENGINE_INDEPENDENT') || source.includes('SMC-ENGINE') || id.startsWith('ENGINE-')) return 'ENGINE';
  if (explicit.some(v=>['GEMINI','GOOGLE_GEMINI'].includes(v)) || source.includes('GEMINI') || id.startsWith('GEMINI-') || t.geminiModel || t._usedModel) return 'GEMINI';
  return 'UNKNOWN';
}
function normalizeTrade(t) {
  const legacy20 = t.score20 != null ? Number(t.score20) * 5 : null;
  const legacyScoreTotal = t.score?.total != null && (Number(t.score?.max) === 20 || (t.score?.max == null && Number(t.score.total) <= 20)) ? Number(t.score.total) * 5 : null;
  const candidates = [t.score100, legacy20, legacyScoreTotal, t.score?.total, t.scoreTotal, t.validatedScore, typeof t.score === 'number' ? t.score : null].map(Number).filter(Number.isFinite);
  const raw = candidates.find(v => v > 0) ?? candidates[0] ?? 0;
  const score100 = Math.max(0, Math.min(100, Math.round(raw)));
  return { ...t, signalOrigin: originOf(t), score100, score: { total: score100, max: 100, grade: t.grade || t.score?.grade || 'C', label: t.finalDecision || t.score?.label || '' } };
}
function calcStats(trades) {
  const resultOf = t => String(t.result || t.status || 'OPEN').toUpperCase();
  const closed = trades.filter(t => ['WIN','LOSS','BE'].includes(resultOf(t)));
  const open = trades.filter(t => !['WIN','LOSS','BE','EXPIRED','CANCELLED'].includes(resultOf(t)));
  const wins = closed.filter(t => resultOf(t) === 'WIN').length;
  const losses = closed.filter(t => resultOf(t) === 'LOSS').length;
  const totalRClosed = closed.reduce((a,t)=>a+(Number(t.pnlR)||0),0);
  const bySystem = Object.fromEntries(['ENGINE','GEMINI','MANUAL'].map(system => {
    const rows = trades.filter(t => originOf(t) === system);
    const done = rows.filter(t => ['WIN','LOSS','BE'].includes(resultOf(t)));
    const w = done.filter(t => resultOf(t)==='WIN');
    const l = done.filter(t => resultOf(t)==='LOSS');
    const gp = w.reduce((a,t)=>a+Math.max(0,Number(t.pnlR)||0),0);
    const gl = Math.abs(l.reduce((a,t)=>a+Math.min(0,Number(t.pnlR)||0),0));
    const net = done.reduce((a,t)=>a+(Number(t.pnlR)||0),0);
    const decisive = w.length + l.length;
    const ordered = [...done].sort((a,b)=>new Date(a.closedAt||a.updatedAt||a.createdAt||0)-new Date(b.closedAt||b.updatedAt||b.createdAt||0));
    let equity=0, peak=0, maxDD=0;
    for (const t of ordered) { equity += Number(t.pnlR)||0; peak=Math.max(peak,equity); maxDD=Math.max(maxDD,peak-equity); }
    return [system,{signals:rows.length,closed:done.length,open:rows.filter(t=>!['WIN','LOSS','BE','EXPIRED','CANCELLED'].includes(resultOf(t))).length,wins:w.length,losses:l.length,be:done.filter(t=>resultOf(t)==='BE').length,winRate:decisive?+(w.length/decisive*100).toFixed(1):null,profitFactor:gl?+(gp/gl).toFixed(2):gp>0?null:null,expectancy:done.length?+(net/done.length).toFixed(3):null,totalR:+net.toFixed(3),maxDrawdownR:+maxDD.toFixed(3)}];
  }));
  const decisive = wins + losses;
  return {bySystem,total:trades.length,open:open.length,closed:closed.length,wins,losses,breakevens:closed.filter(t=>resultOf(t)==='BE').length,winRate:decisive?+(wins/decisive*100).toFixed(1):null,winRateLabel:decisive?`${(wins/decisive*100).toFixed(1)}%`:'—',totalR:+totalRClosed.toFixed(3),expectancy:closed.length?+(totalRClosed/closed.length).toFixed(3):null};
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
    const isManual = origin === 'MANUAL' || t.isManual === true;
    if (!isManual && !['ENGINE','GEMINI'].includes(origin)) return res.status(400).json({ error: 'signalOrigin must be ENGINE, GEMINI or MANUAL' });
    if (!isManual && (t.isGeminiPending || t.geminiError || String(t.validatedStatus || t.status || '').toUpperCase() !== 'CONFIRMED')) {
      return res.status(400).json({ error: 'Only independently CONFIRMED signals can be saved.' });
    }
    const saved = await addTrade({
      ...t,
      id: t.id || `${isManual ? 'MANUAL' : t.symbol}-${t.symbol}-${t.entry}-${Date.now()}`,
      signalOrigin: isManual ? 'MANUAL' : origin,
      isManual,
      status: isManual ? 'OPEN' : (t.status || 'CONFIRMED'),
      validatedStatus: isManual ? 'MANUAL' : (t.validatedStatus || 'CONFIRMED'),
      timestamp: t.timestamp || new Date().toISOString(),
      source: isManual ? 'manual-journal-entry' : (t.source || 'manual-telegram-restore'),
    }, { force: true });
    if (!saved) return res.status(400).json({ error: 'Signal was not accepted into history.' });
    res.json({ ok: true, trade: normalizeTrade(saved) });
  } catch (e) {
    console.error('Manual add trade:', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/outcome', async (req, res) => {
  try {
    const trade = await updateTradeOutcome(req.params.id, req.body?.result, req.body?.pnlR);
    if (!trade) return res.status(404).json({ error: 'Trade not found' });
    return res.json(normalizeTrade(trade));
  } catch (e) { return res.status(400).json({ error: e.message }); }
});
router.post('/:id/partial', async (req, res) => {
  try {
    const trade = await addPartialResult(req.params.id, req.body || {});
    res.json(trade || { error: 'not found' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/:id/close', async (req, res) => {
  try {
    const { exitPrice, pnlR, result } = req.body || {};
    res.json(await updateTradeResult(req.params.id, result || null, exitPrice, pnlR) || { error: 'not found' });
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
