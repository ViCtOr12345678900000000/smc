// Single source of truth for OANDA environment selection.
// OANDA_ENV must be explicitly set to "live" to use the live endpoint.
export function getOandaConfig(env = process.env) {
  const environment = String(env.OANDA_ENV || 'practice').trim().toLowerCase();
  const live = environment === 'live';
  return {
    environment: live ? 'live' : 'practice',
    baseUrl: live ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com',
    token: String(env.OANDA_API_KEY || env.OANDA_TOKEN || '').trim(),
    accountId: String(env.OANDA_ACCOUNT_ID || '').trim(),
  };
}
