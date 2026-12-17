import test from 'node:test';
import assert from 'node:assert/strict';
import { readDeploymentConfig, safeRuntimeDiagnostics } from '../src/services/deployment.js';

test('deployment defaults preserve JSON storage and paper-only operation', () => {
  const config = readDeploymentConfig({});
  assert.equal(config.valid, true);
  assert.equal(config.storageDriver, 'json');
  assert.equal(config.port, 4000);
  assert.equal(config.brokerExecution, false);
});

test('existing Supabase service-role configuration is not required to be renamed', () => {
  const env = { PORT: '10000', NODE_ENV: 'production', SUPABASE_SERVICE_ROLE_KEY: 'present' };
  const config = readDeploymentConfig(env);
  assert.equal(config.valid, true);
  assert.equal(config.storageDriver, 'json');
  const diagnostics = safeRuntimeDiagnostics(config, env);
  assert.equal(JSON.stringify(diagnostics).includes('present'), false);
  assert.equal(JSON.stringify(diagnostics).includes('SUPABASE_SERVICE_ROLE_KEY'), false);
});

test('postgres requires DATABASE_URL only when explicitly selected', () => {
  assert.equal(readDeploymentConfig({ PTI_STORAGE_DRIVER: 'postgres' }).valid, false);
  assert.equal(readDeploymentConfig({ PTI_STORAGE_DRIVER: 'postgres', DATABASE_URL: 'postgres://example' }).valid, true);
});

test('invalid port, scan interval and unsafe broker setting fail closed', () => {
  const config = readDeploymentConfig({ PORT: '99999', PTI_SCAN_INTERVAL_MS: '10', PTI_BROKER_EXECUTION: 'true' });
  assert.equal(config.valid, false);
  assert.ok(config.errors.includes('BROKER_EXECUTION_MUST_REMAIN_DISABLED'));
});

test('production JSON mode warns about single-instance ephemeral storage', () => {
  const config = readDeploymentConfig({ NODE_ENV: 'production', PTI_STORAGE_DRIVER: 'json' });
  assert.ok(config.warnings.includes('JSON_STORAGE_IS_SINGLE_INSTANCE_AND_NOT_DURABLE_ACROSS_EPHEMERAL_REDEPLOYS'));
});
