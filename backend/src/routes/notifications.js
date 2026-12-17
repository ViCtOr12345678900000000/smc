import { Router } from 'express';
export function createNotificationsRouter(notifier) {
  const router = Router();
  router.get('/status', (_req, res) => res.json(notifier.status()));
  router.post('/test', async (_req, res) => { const result = await notifier.notify({ type: 'TEST_ALERT', symbol: 'PTI SYSTEM', timeframe: 'N/A', state: 'TEST', reason: 'This is a test notification. No trading setup or execution is implied.' }, { dedupeKey: `manual-test:${Date.now()}` }); res.status(result.delivered ? 200 : 503).json(result); });
  return router;
}
