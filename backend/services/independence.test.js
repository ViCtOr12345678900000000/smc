import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, relative), 'utf8');

test('Gemini receives Engine intelligence but independently owns 4H reaction-zone discovery and trade analysis', async () => {
  const source = await read('../routes/analysis.js');
  const gemini = await read('../services/gemini.js');
  assert.match(source, /interpretWithGemini\(geminiIndependentFeed,\s*geminiOpts\)/);
  assert.match(source, /engineIntelligence/);
  assert.match(gemini, /autonomous lead trader/i);
  assert.match(gemini, /Gemini owns its independently detected 4H reaction zones/i);
  assert.match(gemini, /saveDailyGeminiMarketMap/);
  assert.match(gemini, /loadDailyGeminiMarketMap/);
  assert.match(gemini, /SAVED GEMINI 4H REACTION-ZONE PAIR \(PERSISTENT DAILY MAP\)/);
  assert.match(gemini, /savedDailyGeminiMap \|\| await loadDailyGeminiMarketMap/);
  assert.match(gemini, /source:'GEMINI', owner:'GEMINI'/);
  assert.match(source, /authorityMode:'GEMINI'/);
  assert.match(source, /authorityMode:'ENGINE_FALLBACK'/);
  assert.doesNotMatch(source, /ai\.reactionZones = \[\.\.\.engineIntelligence\.bullishReactionZones/);
});

test('Gemini is final trader while Engine supplies deterministic structural intelligence', async () => {
  const source = await read('../routes/analysis.js');
  const hybrid = await read('../services/hybridTrader.js');
  const scoring = await read('../services/hybridScoring.js');
  assert.match(source, /buildEngineIntelligence\(/);
  assert.match(source, /evaluateHybridTrade\(/);
  assert.match(hybrid, /finalTradeDecision: 'GEMINI_SUBJECT_TO_SYSTEM_RISK_VETO'/);
  assert.match(hybrid, /geminiTraderScore/);
  assert.match(hybrid, /selectedLocationOwner/);
  assert.match(scoring, /scoreGeminiConfirmation/);
  assert.match(source, /GEMINI UNAVAILABLE — ENGINE FALLBACK ACTIVE/);
  assert.doesNotMatch(source, /await publishEngineSignal\(/);
});

test('Gemini can use both its own 4H reaction zones and Engine structural locations', async () => {
  const source = await read('../services/gemini.js');
  assert.match(source, /Gemini independently owns its 4H bullish\/bearish reaction-zone discovery/);
  assert.match(source, /exact Engine-owned S\/R, OB, breaker or FVG location/);
  assert.match(source, /selectedLocationId/);
  assert.match(source, /selectedGeminiZoneId/);
});

test('background SMC Engine scanner runs every ten minutes without invoking Gemini', async () => {
  const server = await read('../server.js');
  const route = await read('../routes/analysis.js');
  assert.match(server, /BACKGROUND_SCANNER_INTERVAL_MS\s*=\s*10\s*\*\s*60\s*\*\s*1000/);
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly,\s*includeGemini:\s*false\s*\}\)/);
});

test('interactive scanner keeps Gemini analysis enabled while background Engine scan opts out explicitly', async () => {
  const route = await read('../routes/analysis.js');
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly\s*=\s*false,\s*includeGemini\s*=\s*true\s*\}\s*=\s*\{\}\)/);
  assert.match(route, /const job = buildIndependentScannerResults\(\);/);
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly,\s*includeGemini:\s*false\s*\}\)/);
});

test('scanner lifecycle Telegram publication uses the current symbol and releases failed reservations', async () => {
  const route = await read('../routes/analysis.js');
  assert.match(route, /reserveGeminiPublication\(s,\s*'1H',\s*lifecycleAlert,\s*'trade-telegram'\)/);
  assert.match(route, /releaseGeminiPublication\(s,\s*'1H',\s*lifecycleAlert,\s*'trade-telegram'\)/);
});

test('Diagnostic Mode is analysis-only in interactive analysis and cannot publish a trade or alert', async () => {
  const source = await read('../routes/analysis.js');
  assert.match(source, /if \(settings\.diagnosticMode && finalStatus === 'CONFIRMED'\)[\s\S]*?finalStatus = 'TESTING'/);
  assert.match(source, /finalResult\.status==='CONFIRMED' && !settings\.diagnosticMode/);
  assert.match(source, /if\(!settings\.diagnosticMode && !zoneConfirmationOnly/);
});
