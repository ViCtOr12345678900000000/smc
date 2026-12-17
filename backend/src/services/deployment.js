const TRUE_VALUES = new Set(['true', '1', 'yes']);

export function readDeploymentConfig(env = process.env) {
  const port = Number(env.PORT || 4000);
  const storageDriver = String(env.PTI_STORAGE_DRIVER || 'json').toLowerCase();
  const scanIntervalMs = Number(env.PTI_SCAN_INTERVAL_MS || 30000);
  const poolMax = Number(env.PTI_DATABASE_POOL_MAX || 5);
  const errors = [];
  const warnings = [];
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('PORT_MUST_BE_AN_INTEGER_BETWEEN_1_AND_65535');
  if (!['json', 'postgres'].includes(storageDriver)) errors.push('PTI_STORAGE_DRIVER_MUST_BE_JSON_OR_POSTGRES');
  if (storageDriver === 'postgres' && !env.DATABASE_URL) errors.push('DATABASE_URL_REQUIRED_WHEN_POSTGRES_STORAGE_SELECTED');
  if (!Number.isFinite(scanIntervalMs) || scanIntervalMs < 1000) errors.push('PTI_SCAN_INTERVAL_MS_MUST_BE_AT_LEAST_1000');
  if (!Number.isInteger(poolMax) || poolMax < 1 || poolMax > 50) errors.push('PTI_DATABASE_POOL_MAX_MUST_BE_BETWEEN_1_AND_50');
  if (TRUE_VALUES.has(String(env.PTI_BROKER_EXECUTION || '').toLowerCase())) errors.push('BROKER_EXECUTION_MUST_REMAIN_DISABLED');
  if (storageDriver === 'json' && String(env.NODE_ENV).toLowerCase() === 'production') warnings.push('JSON_STORAGE_IS_SINGLE_INSTANCE_AND_NOT_DURABLE_ACROSS_EPHEMERAL_REDEPLOYS');
  if (storageDriver === 'postgres' && !env.DATABASE_URL) warnings.push('DATABASE_CONNECTION_NOT_CONFIGURED');
  return { valid: errors.length === 0, port, storageDriver, scanIntervalMs, poolMax, errors, warnings, brokerExecution: false };
}

export function safeRuntimeDiagnostics(config, env = process.env) {
  return {
    nodeVersion: process.version,
    nodeEnvironment: env.NODE_ENV || 'development',
    port: config.port,
    storageDriver: config.storageDriver,
    scanIntervalMs: config.scanIntervalMs,
    brokerExecution: false,
    credentials: {
      marketData: env.TWELVEDATA_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED',
      gemini: env.GEMINI_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED',
      telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? 'CONFIGURED' : 'NOT_CONFIGURED',
      database: config.storageDriver === 'postgres' && env.DATABASE_URL ? 'CONFIGURED' : 'NOT_CONFIGURED',
    },
    warnings: config.warnings,
  };
}
