import { Router } from 'express';
import { evaluateTradeLifecycle } from '../services/tradeLifecycle.js';
export function createScannerRouter(scanner, store, notifier = null) {
  const router = Router();
  router.get('/status', (_req, res) => res.json(scanner.status()));
  router.post('/start', (_req, res) => { try { res.json(scanner.start()); } catch (e) { res.status(503).json({ error: e.message, running: false }); } });
  router.post('/stop', (_req, res) => res.json(scanner.stop()));
  router.post('/cycle', async (_req, res, next) => { try { res.json(await scanner.runCycle()); } catch (e) { next(e); } });
  router.get('/opportunities', async (req, res, next) => { try { res.json({ opportunities: await store.list({ state: req.query.state, limit: Number(req.query.limit ?? 100) }) }); } catch (e) { next(e); } });
  router.get('/events', async (req, res, next) => { try { res.json({ events: await store.events({ limit: Number(req.query.limit ?? 100) }) }); } catch (e) { next(e); } });
  router.post('/opportunities/:id/evaluate-lifecycle', async (req, res, next) => {
    try {
      const record = (await store.list({ limit: 500 })).find(item => item.id === req.params.id);
      if (!record) return res.status(404).json({ error: 'OPPORTUNITY_NOT_FOUND' });
      const tradeLevels = req.body?.tradeLevels ?? record.lifecycle?.tradeLevels ?? record.candidate.tradeLevels;
      const evaluationRecord = { ...record, lifecycle: { ...(record.lifecycle ?? {}), tradeLevels, expiresAt: req.body?.expiresAt ?? record.lifecycle?.expiresAt } };
      const evaluation = evaluateTradeLifecycle(evaluationRecord, req.body?.candles ?? []);
      const updated = await store.applyLifecycleEvaluation(record.id, evaluation, { tradeLevels, expiresAt: evaluationRecord.lifecycle.expiresAt });
      if (notifier && evaluation?.state) await notifier.notify({ type: 'LIFECYCLE_STATE_CHANGED', opportunityId: record.id, symbol: record.metadata?.symbol, timeframe: record.metadata?.timeframe, state: evaluation.state, reason: evaluation.reason });
      return res.json({ opportunity: updated, evaluation, brokerExecution: false });
    } catch (e) { next(e); }
  });
  return router;
}
