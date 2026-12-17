import { Router } from 'express';
export const healthRouter = Router();

// Liveness: confirms the Node process and HTTP application are responsive.
healthRouter.get('/', (_req, res) => res.json({ status: 'ok', service: 'pti-backend', mode: 'OPTION_A_SIGNAL_ONLY', brokerExecution: false, timestamp: new Date().toISOString() }));
healthRouter.get('/live', (_req, res) => res.status(200).json({ status: 'alive', timestamp: new Date().toISOString() }));

// Readiness is deliberately distinct from liveness. It does not claim that external
// market-data providers, Gemini, Telegram, or trading performance have been verified.
healthRouter.get('/ready', (req, res) => {
  const state = req.app.locals.ptiRuntime || {};
  const ready = state.startupComplete === true && state.shuttingDown !== true;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', startupComplete: state.startupComplete === true, shuttingDown: state.shuttingDown === true, timestamp: new Date().toISOString() });
});
