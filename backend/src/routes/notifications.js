import { Router } from 'express';
export function createNotificationsRouter(notifier) {
  const router = Router();
  router.get('/status', (_req, res) => res.json(notifier.status()));
  return router;
}
