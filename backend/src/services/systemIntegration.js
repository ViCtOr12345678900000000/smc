import { validateStrategyCandidate } from './strategyValidation.js';
import { authorizeTrade } from './tradeAuthorization.js';

/** Composes existing engine outputs without fabricating missing evidence or promoting candidates. */
export function evaluateIntegratedCandidate(input, options = {}) {
  const issues = [];
  const synchronization = input?.synchronization;
  if (synchronization?.synchronized !== true || synchronization?.publicationAllowed !== true) {
    issues.push('MULTI_TIMEFRAME_SYNCHRONIZATION_NOT_HEALTHY');
  }
  const strategy = validateStrategyCandidate(input?.candidate, {
    ...(input?.strategyEvidence ?? {}),
    completedCandles: input?.market?.latestCandleComplete === true,
    feedHealthy: input?.market?.dataHealth === 'HEALTHY',
    timeframeSynchronized: synchronization?.synchronized === true && synchronization?.publicationAllowed === true,
  });
  if (!strategy.valid) {
    return {
      status: strategy.status === 'REJECTED' ? 'REJECTED' : 'WAITING',
      publishable: false,
      strategyValidation: strategy,
      authorization: null,
      reasons: [...new Set([...issues, ...strategy.reasons])],
      publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION',
      brokerExecution: false,
    };
  }
  const authorization = authorizeTrade({ ...input, confirmations: { ...(input?.confirmations ?? {}), strategyValidated: strategy.valid, timeframeSynchronized: synchronization?.synchronized === true } }, options);
  return {
    status: authorization.status,
    publishable: authorization.status === 'AUTHORIZED_FOR_PAPER_PUBLICATION',
    strategyValidation: strategy,
    authorization,
    reasons: [...new Set([...issues, ...(authorization.reasons ?? [])])],
    publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION',
    brokerExecution: false,
  };
}

export function buildSystemReadiness({ env = process.env, providerRegistry, scanner, streamManager, storageDriver = 'json' } = {}) {
  const providerStatus = providerRegistry?.status?.() ?? null;
  const scannerStatus = scanner?.status?.() ?? null;
  const streamStatus = streamManager?.status?.() ?? null;
  const checks = [
    { id: 'market_data_provider_registry', status: providerRegistry ? 'AVAILABLE' : 'MISSING', detail: providerStatus },
    { id: 'scanner', status: scanner ? 'AVAILABLE' : 'MISSING', detail: scannerStatus ? { running: scannerStatus.running, instrumentsConfigured: scannerStatus.instruments?.length ?? 0, timeframesConfigured: scannerStatus.timeframes?.length ?? 0 } : null },
    { id: 'stream_manager', status: streamManager ? 'AVAILABLE' : 'MISSING', detail: streamStatus ? { running: streamStatus.running, providers: streamStatus.providers ?? null } : null },
    { id: 'gemini_credentials', status: env.GEMINI_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED', detail: 'Optional contextual reviewer; never an authorization authority.' },
    { id: 'twelve_data_credentials', status: env.TWELVEDATA_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED', detail: 'Required for configured Twelve Data FX/metals requests.' },
    { id: 'persistent_database', status: storageDriver === 'postgres' && env.DATABASE_URL ? 'CONFIGURED_SCHEMA_INITIALIZED' : 'NOT_CONFIGURED', detail: storageDriver === 'postgres' ? 'PostgreSQL adapter selected; application startup verifies connection and applies the initial schema.' : 'Local JSON persistence is single-instance only. Set PTI_STORAGE_DRIVER=postgres and DATABASE_URL to enable PostgreSQL.' },
    { id: 'telegram', status: env.TELEGRAM_BOT_TOKEN ? 'CONFIGURED_NOT_CONNECTION_VERIFIED' : 'NOT_CONFIGURED', detail: 'Notifications are optional and not required for analysis.' },
    { id: 'paper_only_safety', status: env.PTI_BROKER_EXECUTION === 'true' ? 'UNSAFE_CONFIGURATION' : 'SAFE', detail: 'Broker execution is disabled by this application.' },
    { id: 'deployment_instance_model', status: storageDriver === 'postgres' ? 'POSTGRES_SHARED_PERSISTENCE' : 'SINGLE_INSTANCE_FILE_STORE', detail: storageDriver === 'postgres' ? 'Opportunity records and lifecycle events use shared PostgreSQL persistence.' : 'JSON opportunity persistence is single-instance only; select PostgreSQL before horizontal scaling.' },
  ];
  const blockers = checks.filter(x => ['MISSING', 'UNSAFE_CONFIGURATION'].includes(x.status));
  const warnings = checks.filter(x => ['NOT_CONFIGURED', 'CONFIGURED_NOT_CONNECTION_VERIFIED', 'SINGLE_INSTANCE_FILE_STORE'].includes(x.status));
  const deploymentReady = blockers.length === 0 && warnings.length === 0;
  return {
    status: deploymentReady ? 'READY' : 'NOT_PRODUCTION_READY',
    deploymentReady,
    operatingMode: 'SIGNAL_ONLY_PAPER_EVALUATION',
    brokerExecution: false,
    checks,
    blockers,
    warnings,
    generatedAt: new Date().toISOString(),
    note: 'Configuration presence is not proof of external connectivity, data quality, profitability, or production readiness.',
  };
}
