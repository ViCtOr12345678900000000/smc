import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import { healthRouter } from './routes/health.js';
import { createMarketDataRouter } from './routes/marketData.js';
import { MarketDataProviderRegistry } from './market-data/providerRegistry.js';
import { RegistryMarketDataService } from './market-data/registryMarketDataService.js';
import { structureRouter } from './routes/structure.js';
import { regimeRouter } from './routes/regime.js';
import { opportunitiesRouter } from './routes/opportunities.js';
import { probabilityRouter } from './routes/probability.js';
import { geminiRouter } from './routes/gemini.js';
import { authorizationRouter } from './routes/authorization.js';
import { createScannerRouter } from './routes/scanner.js';
import { AutonomousScanner } from './scanner/scannerService.js';
import { OpportunityStore } from './scanner/opportunityStore.js';
import { PostgresOpportunityStore } from './storage/postgresOpportunityStore.js';
import { MarketStreamManager } from './market-data/streaming/marketStreamManager.js';
import { createStreamingRouter } from './routes/streaming.js';
import { createMultiTimeframeRouter } from './routes/multiTimeframe.js';
import { strategiesRouter } from './routes/strategies.js';
import { backtestingRouter } from './routes/backtesting.js';
import { createSystemRouter } from './routes/system.js';
import { TelegramNotificationService } from './services/telegramNotifications.js';
import { readDeploymentConfig, safeRuntimeDiagnostics } from './services/deployment.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createOperationalRouter } from './routes/operational.js';
import { PaperTradingJournal } from './services/paperTradingJournal.js';
import { createPaperTradingRouter } from './routes/paperTrading.js';

const deploymentConfig = readDeploymentConfig(process.env);
if (!deploymentConfig.valid) throw new Error(`INVALID_DEPLOYMENT_CONFIGURATION:${deploymentConfig.errors.join(',')}`);
const app = express();
app.locals.ptiRuntime = { startupComplete: false, shuttingDown: false };
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.get('/api/diagnostics', (_req, res) => res.json({
  project: 'Probability Trading Intelligence',
  version: '3.10.0',
  operatingMode: 'OPTION_A',
  publicationMode: 'SIGNAL_ONLY_PAPER_EVALUATION',
  brokerExecution: false,
  integrations: { marketData: process.env.OANDA_API_KEY && process.env.OANDA_ACCOUNT_ID ? 'OANDA_CONFIGURED_BINANCE_PUBLIC' : 'OANDA_CREDENTIALS_REQUIRED_BINANCE_PUBLIC', gemini: process.env.GEMINI_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED', database: storageDriver === 'postgres' ? 'POSTGRES_CONFIGURED_SCHEMA_INITIALIZED' : 'JSON_SINGLE_INSTANCE', telegram: process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID ? 'CONFIGURED' : 'NOT_CONFIGURED' },
  pipeline: { productionMarketDataAdapters: 'BINANCE_SPOT_AND_OANDA_V20_REST_IMPLEMENTED', candleIntegrity: 'IMPLEMENTED', marketDataService: 'IMPLEMENTED_BINANCE_CRYPTO_OANDA_FX_METALS', structurePrimitives: 'IMPLEMENTED', institutionalStructure: 'IMPLEMENTED_DETERMINISTIC_CANDIDATE_ENGINE', regime: 'IMPLEMENTED_RULE_BASED_CLASSIFIER', opportunityDiscovery: 'IMPLEMENTED_DETERMINISTIC_CANDIDATE_DETECTORS', strategyValidation: 'IMPLEMENTED_EVIDENCE_GATES_VALIDATION_ONLY', probabilityResearch: 'HISTORICAL_COHORTS_AND_HOLDOUT_CALIBRATION_RESEARCH_ONLY', geminiAnalysis: 'INDEPENDENT_THESIS_CHALLENGE_WITH_EVIDENCE_REFERENCE_AUDIT', authorization: 'STRICT_RULE_BASED_GATE_IMPLEMENTED_PAPER_ONLY', continuousScanner: 'IMPLEMENTED_ORCHESTRATOR_PROVIDER_PENDING' },
}));
app.use('/api/health', healthRouter);
app.get('/api/deployment/diagnostics', (_req, res) => res.json(safeRuntimeDiagnostics(deploymentConfig, process.env)));
const providerRegistry = new MarketDataProviderRegistry();
const marketDataService = new RegistryMarketDataService(providerRegistry);
app.use('/api/market-data', createMarketDataRouter(providerRegistry, marketDataService));
app.use('/api/market-data/multi-timeframe', createMultiTimeframeRouter(marketDataService));
app.use('/api/structure', structureRouter);
app.use('/api/regime', regimeRouter);
app.use('/api/opportunities', opportunitiesRouter);
app.use('/api/probability', probabilityRouter);
app.use('/api/backtesting', backtestingRouter);
const paperJournal = new PaperTradingJournal(process.env.PTI_PAPER_JOURNAL_PATH || './data/paper-trades.json');
app.use('/api/paper-trading', createPaperTradingRouter(paperJournal));
app.use('/api/gemini', geminiRouter);
app.use('/api/authorization', authorizationRouter);
app.use('/api/strategies', strategiesRouter);
const storageDriver = deploymentConfig.storageDriver;
let databasePool = null;
let opportunityStore;
if (storageDriver === 'postgres') {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_REQUIRED_WHEN_PTI_STORAGE_DRIVER_POSTGRES');
  const { Pool } = await import('pg');
  databasePool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PTI_DATABASE_SSL === 'false' ? false : { rejectUnauthorized: process.env.PTI_DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }, max: Number(process.env.PTI_DATABASE_POOL_MAX || 5), idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
  opportunityStore = new PostgresOpportunityStore(databasePool);
  await opportunityStore.initialize();
} else if (storageDriver === 'json') {
  opportunityStore = new OpportunityStore(process.env.PTI_STATE_PATH || './data/opportunities.json');
} else {
  throw new Error(`UNSUPPORTED_PTI_STORAGE_DRIVER:${storageDriver}`);
}
// Provider routing is explicit. Per-symbol feed and quote checks still gate every scanner publication.
const telegramNotifier = new TelegramNotificationService();
const scanner = new AutonomousScanner({ marketData: marketDataService, store: opportunityStore, instruments: (process.env.PTI_INSTRUMENTS || 'XAUUSD,XAGUSD,BTCUSD,ETHUSD,EURUSD,GBPUSD').split(',').map(x => x.trim()).filter(Boolean), timeframes: (process.env.PTI_TIMEFRAMES || '30m,1h,2h,4h,1d').split(',').map(x => x.trim()).filter(Boolean), intervalMs: Number(process.env.PTI_SCAN_INTERVAL_MS || 30000), maxMarketsPerCycle: Number(process.env.PTI_MAX_MARKETS_PER_CYCLE || 6) });
app.use('/api/scanner', createScannerRouter(scanner, opportunityStore, telegramNotifier));
app.use('/api/notifications', createNotificationsRouter(telegramNotifier));
const streamManager = new MarketStreamManager({ instruments: scanner.instruments, oandaProvider: providerRegistry.oanda, timeframes: (process.env.PTI_STREAM_TIMEFRAMES || '15m,30m,1h,2h,4h,1d').split(',').map(x=>x.trim()).filter(Boolean) });
app.use('/api/streaming', createStreamingRouter(streamManager, providerRegistry));
app.use('/api/operational', createOperationalRouter({ providerRegistry, streamManager, scanner }));
app.use('/api/system', createSystemRouter({ env: process.env, providerRegistry, scanner, streamManager, storageDriver }));
const streamScanTimers = new Map();
const normalizeMarketSymbol = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/USDT$/, 'USD');
streamManager.on('candle', candle => {
  if (!candle.complete || !candle.symbol || !candle.timeframe || !scanner.running) return;
  const symbol = scanner.instruments.find(item => normalizeMarketSymbol(item) === normalizeMarketSymbol(candle.symbol));
  if (!symbol || !scanner.timeframes.includes(candle.timeframe)) return;
  const key = `${symbol}:${candle.timeframe}`; if (streamScanTimers.has(key)) clearTimeout(streamScanTimers.get(key));
  const timer = setTimeout(() => { streamScanTimers.delete(key); if (scanner.running) scanner.runQueuedMarket({ symbol, timeframe: candle.timeframe }).catch(error => scanner.recordError(error)); }, Number(process.env.PTI_STREAM_SCAN_DEBOUNCE_MS || 1500));
  timer.unref?.(); streamScanTimers.set(key, timer);
});
if (process.env.PTI_STREAM_AUTOSTART !== 'false') streamManager.start();
// Start the configured default universe automatically; scanner remains signal-only.
if (scanner.instruments.length && process.env.PTI_SCANNER_AUTOSTART !== 'false') {
  try { scanner.start(); } catch (error) { console.warn('PTI_SCANNER_AUTOSTART_SKIPPED', error.message); }
}
const frontendDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
if (existsSync(frontendDist)) {
  app.use(express.static(frontendDist, { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => res.sendFile(path.join(frontendDist, 'index.html')));
}
app.use((err, _req, res, _next) => {
  console.error('PTI_REQUEST_ERROR', err?.message || 'unknown');
  if (res.headersSent) return;
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
});

const server = app.listen(deploymentConfig.port, '0.0.0.0', () => {
  app.locals.ptiRuntime.startupComplete = true;
  console.log(`PTI ${process.env.NODE_ENV === 'production' ? 'production' : 'API'} server listening on ${deploymentConfig.port}`);
  if (deploymentConfig.warnings.length) console.warn('PTI_DEPLOYMENT_WARNINGS', deploymentConfig.warnings.join(';'));
});
server.requestTimeout = Number(process.env.PTI_REQUEST_TIMEOUT_MS || 30000);
server.headersTimeout = Number(process.env.PTI_HEADERS_TIMEOUT_MS || 35000);
server.keepAliveTimeout = Number(process.env.PTI_KEEPALIVE_TIMEOUT_MS || 5000);

let shutdownPromise;
async function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.log(`PTI_SHUTDOWN ${signal}`);
    app.locals.ptiRuntime.shuttingDown = true;
    app.locals.ptiRuntime.startupComplete = false;
    scanner.stop();
    streamManager.stop();
    for (const timer of streamScanTimers.values()) clearTimeout(timer);
    streamScanTimers.clear();
    const forceTimer = setTimeout(() => { console.error('PTI_SHUTDOWN_TIMEOUT'); process.exit(1); }, Number(process.env.PTI_SHUTDOWN_TIMEOUT_MS || 10000));
    forceTimer.unref?.();
    await new Promise(resolve => server.close(resolve));
    await opportunityStore.close?.();
    clearTimeout(forceTimer);
    process.exit(0);
  })();
  return shutdownPromise;
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
