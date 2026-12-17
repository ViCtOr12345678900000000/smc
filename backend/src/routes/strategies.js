import { Router } from 'express';
import { strategyDefinitions, validateStrategyCandidate } from '../services/strategyValidation.js';
export const strategiesRouter = Router();
strategiesRouter.get('/definitions', (_req, res) => res.json({ methodologyVersion: 'pti-strategy-validation-1.6.0', definitions: strategyDefinitions() }));
strategiesRouter.post('/validate', (req, res) => {
  const result = validateStrategyCandidate(req.body?.candidate, req.body?.evidence ?? {});
  res.status(result.status === 'REJECTED' && result.reasons?.includes('INVALID_OR_UNSUPPORTED_CANDIDATE') ? 400 : 200).json(result);
});
