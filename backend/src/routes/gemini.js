import { Router } from 'express';
import { analyseWithGemini, geminiConfigurationStatus } from '../services/geminiIntelligence.js';
import { AnalysisGate } from '../services/analysisGate.js';
export const geminiRouter = Router();
const gate = new AnalysisGate({ cooldownMs: Number(process.env.PTI_GEMINI_COOLDOWN_MS || 60_000), cacheTtlMs: Number(process.env.PTI_GEMINI_CACHE_TTL_MS || 300_000) });
geminiRouter.get('/status', (_req, res) => res.json({ ...geminiConfigurationStatus(), requestGate: gate.status() }));
const runAnalysis = async (req, res, next) => {
  try {
    const decision = gate.check(req.body, { force: req.body?.forceAnalysis === true });
    if (!decision.allowed) {
      if (decision.cachedResult) return res.json({ ...decision.cachedResult, deduplicated: true, gateReason: decision.reason });
      return res.status(429).json({ ok: false, status: 'THROTTLED', error: decision.reason, retryAfterMs: decision.retryAfterMs, analysis: null });
    }
    const result = await analyseWithGemini(req.body);
    if (result.ok) gate.store(decision.key, decision.fingerprint, result);
    const status = result.ok ? 200 : result.status === 'NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json(result);
  } catch (error) { next(error); }
};
geminiRouter.post('/analyse', runAnalysis);
geminiRouter.post('/challenge', runAnalysis);
