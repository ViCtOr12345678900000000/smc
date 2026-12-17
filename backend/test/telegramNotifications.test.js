import test from 'node:test';
import assert from 'node:assert/strict';
import { TelegramNotificationService } from '../src/services/telegramNotifications.js';

test('Telegram notifier safely skips when credentials are absent', async () => {
  const notifier = new TelegramNotificationService({ token: '', chatId: '' });
  assert.equal((await notifier.notify({ type: 'TEST_ALERT' })).reason, 'TELEGRAM_NOT_CONFIGURED');
  assert.equal(notifier.status().configured, false);
});

test('Telegram notifier sends a formatted paper-only event', async () => {
  let request;
  const notifier = new TelegramNotificationService({ token: 'test-token', chatId: '123', fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) }; }, now: () => 1000 });
  const result = await notifier.notify(confirmedEvent());
  assert.equal(result.delivered, true);
  assert.match(request.url, /bottest-token\/sendMessage$/);
  const body = JSON.parse(request.options.body);
  assert.equal(body.chat_id, '123');
  assert.match(body.text, /Broker execution: DISABLED/);
  assert.equal(notifier.status().metrics.sent, 1);
});

test('duplicate Telegram events are suppressed within the dedupe window', async () => {
  let calls = 0; let now = 1000;
  const notifier = new TelegramNotificationService({ token: 't', chatId: 'c', now: () => now, fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ ok: true }) }; } });
  const event = { ...confirmedEvent(), opportunityId: 'same' };
  assert.equal((await notifier.notify(event)).delivered, true);
  assert.equal((await notifier.notify(event)).reason, 'DUPLICATE_EVENT');
  assert.equal(calls, 1);
  now += 24 * 60 * 60 * 1000 + 1;
  assert.equal((await notifier.notify(event)).delivered, true);
  assert.equal(calls, 2);
});

test('Telegram delivery failure is recorded but does not throw', async () => {
  const notifier = new TelegramNotificationService({ token: 't', chatId: 'c', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ ok: false, description: 'Unauthorized' }) }) });
  const result = await notifier.notify({ type: 'TEST_ALERT' });
  assert.equal(result.delivered, false);
  assert.equal(result.error, 'Unauthorized');
  assert.equal(notifier.status().metrics.failed, 1);
});

function confirmedEvent() { return { type:'CONFIRMED_SETUP_AUTHORIZED', confirmed:true, symbol:'XAUUSD', timeframe:'1h', opportunityId:'abc', strategyValidation:{strategyValidated:true}, authorization:{authorized:true,status:'AUTHORIZED_FOR_PAPER_PUBLICATION'}, probability:{status:'ESTIMATED',authorized:true,probability:0.68,outOfSampleValidated:true,calibrated:true}, gemini:{ok:true,status:'COMPLETED',analysis:{status:'ANALYSED',not_a_trade_authorization:true,evidence_integrity:{assessment:'SUPPORTED'}}}, tradeLevels:{entry:2500,stopLoss:2490,takeProfit:2520}, entry:2500,stopLoss:2490,takeProfit:2520 }; }

test('Telegram refuses discovered, waiting, lifecycle and malformed setup events', async () => {
 const notifier = new TelegramNotificationService({token:'t',chatId:'c',fetchImpl:async()=>{throw new Error('must not send');}});
 for (const type of ['OPPORTUNITY_DISCOVERED','OPPORTUNITY_WAITING_FOR_CONFIRMATION','TP_HIT','SCANNER_ERROR']) {
  const result = await notifier.notify({type}); assert.equal(result.delivered,false); assert.equal(result.reason,'CONFIRMED_AUTHORIZED_SETUP_REQUIRED');
 }
 const incomplete = confirmedEvent(); delete incomplete.tradeLevels;
 assert.equal((await notifier.notify(incomplete)).reason,'CONFIRMED_AUTHORIZED_SETUP_REQUIRED');
});

test('Telegram refuses an otherwise authorized event without independently validated probability or Gemini review', async () => {
 const notifier = new TelegramNotificationService({token:'t',chatId:'c',fetchImpl:async()=>{throw new Error('must not send');}});
 const noProbability = confirmedEvent(); delete noProbability.probability;
 assert.equal((await notifier.notify(noProbability)).reason,'CONFIRMED_AUTHORIZED_SETUP_REQUIRED');
 const noGemini = confirmedEvent(); delete noGemini.gemini;
 assert.equal((await notifier.notify(noGemini)).reason,'CONFIRMED_AUTHORIZED_SETUP_REQUIRED');
 const conflictedGemini = confirmedEvent(); conflictedGemini.gemini.analysis.status='CONFLICT';
 assert.equal((await notifier.notify(conflictedGemini)).reason,'CONFIRMED_AUTHORIZED_SETUP_REQUIRED');
});
