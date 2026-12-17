import { Router } from 'express';
import { runMarketConnectivityCheck } from '../services/marketConnectivity.js';

export function createOperationalRouter({ providerRegistry, streamManager, scanner }) {
  const router = Router();
  router.get('/status', (_req, res) => res.json({
    scanner: scanner?.status?.() ?? { available: false },
    streaming: streamManager?.status?.() ?? { available: false },
    brokerExecution: false,
    mode: 'SIGNAL_ONLY_PAPER_EVALUATION',
  }));
  router.get('/market-connectivity', async (req, res) => {
    const symbols = String(req.query.symbols || 'BTCUSD,XAUUSD').split(',').map(s => s.trim()).filter(Boolean).slice(0, 12);
    const timeframe = String(req.query.timeframe || '1m');
    if (!symbols.length || !/^(1m|3m|5m|15m|30m|1h|2h|4h|1d)$/.test(timeframe)) {
      return res.status(400).json({ error: 'INVALID_CONNECTIVITY_PROBE_PARAMETERS' });
    }
    const result = await runMarketConnectivityCheck({ provider: providerRegistry, registry: providerRegistry, probes: symbols.map(symbol => ({ symbol, timeframe })) });
    const status = result.status === 'CONNECTIVITY_CHECK_PASSED' ? 200 : 503;
    return res.status(status).json(result);
  });
  return router;
}
