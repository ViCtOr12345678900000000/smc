import { Router } from 'express';
import { authorizeTrade } from '../services/tradeAuthorization.js';
export const authorizationRouter = Router();
authorizationRouter.post('/evaluate', (req, res) => {
  const result = authorizeTrade(req.body, req.body?.authorizationOptions ?? {});
  res.status(result.status === 'REJECTED' && result.reasons.includes('INVALID_INPUT') ? 400 : 200).json(result);
});
