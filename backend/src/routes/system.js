import { Router } from 'express';
import { buildSystemReadiness, evaluateIntegratedCandidate } from '../services/systemIntegration.js';

export function createSystemRouter(dependencies) {
  const router = Router();
  router.get('/readiness', (_req, res) => {
    const result = buildSystemReadiness(dependencies);
    res.status(result.deploymentReady ? 200 : 503).json(result);
  });
  router.get('/diagnostics', (_req, res) => res.json({
    project: 'Probability Trading Intelligence',
    version: '2.5.0',
    mode: 'SIGNAL_ONLY_PAPER_EVALUATION',
    brokerExecution: false,
    components: {
      marketData: 'PROVIDER_ADAPTERS_AVAILABLE_CONFIGURATION_DEPENDENT',
      multiTimeframe: 'SYNCHRONIZATION_SERVICE_AVAILABLE_CALLER_MUST_SUPPLY_ALL_REQUIRED_FRAMES',
      structure: 'DETERMINISTIC_ANALYSIS_AVAILABLE',
      regime: 'RULE_BASED_CLASSIFIER_AVAILABLE',
      opportunityDiscovery: 'CANDIDATE_DISCOVERY_AVAILABLE_NOT_AUTHORIZATION',
      strategyValidation: 'EXPLICIT_EVIDENCE_GATES_AVAILABLE',
      probability: 'HISTORICAL_RESEARCH_ONLY_UNTIL_VALIDATED',
      gemini: 'OPTIONAL_CONTEXTUAL_REVIEW_NOT_AUTHORITY',
      authorization: 'PAPER_ONLY_RULE_GATE_AVAILABLE',
      lifecycle: 'TRADE_LIFECYCLE_AND_SCANNER_TRACKING_AVAILABLE',
      persistence: dependencies.storageDriver === 'postgres' ? 'POSTGRESQL_SHARED_PERSISTENCE_SCHEMA_INITIALIZED' : 'LOCAL_JSON_SINGLE_INSTANCE_ONLY',
    },
  }));
  router.post('/evaluate-candidate', (req, res) => {
    const result = evaluateIntegratedCandidate(req.body);
    res.status(result.status === 'REJECTED' ? 422 : result.publishable ? 200 : 202).json(result);
  });
  return router;
}
