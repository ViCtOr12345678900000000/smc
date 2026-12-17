import test from 'node:test';
import assert from 'node:assert/strict';
import { getOandaConfig } from './oandaConfig.js';

test('OANDA defaults to practice and switches both services to live from one setting', () => {
  assert.equal(getOandaConfig({}).baseUrl, 'https://api-fxpractice.oanda.com');
  assert.equal(getOandaConfig({ OANDA_ENV: 'live' }).baseUrl, 'https://api-fxtrade.oanda.com');
  assert.equal(getOandaConfig({ OANDA_ENV: 'LIVE' }).environment, 'live');
});

test('OANDA config normalizes credentials', () => {
  const config = getOandaConfig({ OANDA_API_KEY: ' token ', OANDA_ACCOUNT_ID: ' account ' });
  assert.equal(config.token, 'token');
  assert.equal(config.accountId, 'account');
});
