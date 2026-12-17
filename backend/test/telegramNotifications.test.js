import test from 'node:test';
import assert from 'node:assert/strict';
import { TelegramNotificationService } from '../src/services/telegramNotifications.js';

test('Telegram notifier safely skips when credentials are absent', async () => {
  const notifier = new TelegramNotificationService({ token: '', chatId: '' });
  assert.equal((await notifier.notify({ type: 'TEST' })).reason, 'TELEGRAM_NOT_CONFIGURED');
  assert.equal(notifier.status().configured, false);
});

test('Telegram notifier sends a formatted paper-only event', async () => {
  let request;
  const notifier = new TelegramNotificationService({ token: 'test-token', chatId: '123', fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) }; }, now: () => 1000 });
  const result = await notifier.notify({ type: 'OPPORTUNITY_DISCOVERED', symbol: 'XAUUSD', timeframe: '15m', opportunityId: 'abc' });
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
  const event = { type: 'TP_HIT', opportunityId: 'same', state: 'TP1_HIT' };
  assert.equal((await notifier.notify(event)).delivered, true);
  assert.equal((await notifier.notify(event)).reason, 'DUPLICATE_EVENT');
  assert.equal(calls, 1);
  now += 24 * 60 * 60 * 1000 + 1;
  assert.equal((await notifier.notify(event)).delivered, true);
  assert.equal(calls, 2);
});

test('Telegram delivery failure is recorded but does not throw', async () => {
  const notifier = new TelegramNotificationService({ token: 't', chatId: 'c', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ ok: false, description: 'Unauthorized' }) }) });
  const result = await notifier.notify({ type: 'TEST' });
  assert.equal(result.delivered, false);
  assert.equal(result.error, 'Unauthorized');
  assert.equal(notifier.status().metrics.failed, 1);
});
