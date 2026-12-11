const CLOSED_RESULTS = new Set(['WIN', 'LOSS', 'BE']);

export const DECIMALS = {
  XAUUSD: 2,
  XAGUSD: 2,
  BTCUSD: 0,
  ETHUSD: 2,
  EURUSD: 5,
  GBPUSD: 5,
  AUDUSD: 5,
  USDJPY: 3,
};

export function normalizeResult(trade) {
  return String(trade?.result || trade?.status || 'OPEN').trim().toUpperCase();
}

export function isClosedResult(trade) {
  return CLOSED_RESULTS.has(normalizeResult(trade));
}

export function isTerminalStatus(trade) {
  return ['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'].includes(normalizeResult(trade));
}

export function parsePnlR(trade) {
  const raw = trade?.pnlR ?? trade?.pnl_r ?? trade?.realizedR ?? trade?.realized_r;
  if (raw == null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

export function formatPrice(symbol, value, fallback = '—') {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return fallback;
  return Number(value).toFixed(DECIMALS[symbol] ?? 2);
}

export function formatNumber(value, decimals = 2, fallback = '—') {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return fallback;
  return Number(value).toFixed(decimals);
}

export function formatSignedR(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0.00R';
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}R`;
}

export function resolveTimestamp(trade) {
  const candidate =
    trade?.closedAt ||
    trade?.closed_at ||
    trade?.closeTime ||
    trade?.close_time ||
    trade?.resultAt ||
    trade?.result_at ||
    (isClosedResult(trade) ? (trade?.updatedAt || trade?.updated_at) : null) ||
    trade?.updatedAt ||
    trade?.updated_at ||
    trade?.createdAt ||
    trade?.created_at ||
    trade?.confirmedAt ||
    trade?.timestamp ||
    trade?.openedAt ||
    trade?.time ||
    0;
  const ms = new Date(candidate).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function resolveOrigin(trade) {
  const originVals = [
    trade?.signalOrigin,
    trade?.system,
    trade?.origin,
    trade?.signalSystem,
    trade?.aiSystem,
    trade?.strategy,
  ].map((v) => String(v || '').trim().toUpperCase());

  const sourceVals = [
    trade?.source,
    trade?.provider,
    trade?.aiProvider,
    trade?.model,
    trade?.geminiModel,
    trade?._usedModel,
    trade?.id,
  ]
    .map((v) => String(v || '').toUpperCase())
    .join(' ');

  if (originVals.some((v) => ['CONTEXTUAL', 'CONTEXTUAL_SETUP'].includes(v)) || sourceVals.includes('CONTEXTUAL-')) return 'CONTEXTUAL';

  if (
    originVals.some((v) => ['ENGINE', 'SMC_ENGINE', 'SMC ENGINE', 'ENGINE_INDEPENDENT'].includes(v)) ||
    sourceVals.includes('ENGINE_INDEPENDENT') ||
    sourceVals.includes('SMC-ENGINE') ||
    sourceVals.includes('ENGINE-')
  ) {
    return 'ENGINE';
  }

  if (
    originVals.some((v) => ['GEMINI', 'GOOGLE_GEMINI'].includes(v)) ||
    sourceVals.includes('GEMINI') ||
    sourceVals.includes('GEMINI-') ||
    Boolean(trade?.geminiModel || trade?._usedModel)
  ) {
    return 'GEMINI';
  }

  return 'UNKNOWN';
}

export function resolveSide(trade) {
  const raw = String(trade?.side || trade?.direction || trade?.finalDecision || trade?.bias || '').toLowerCase();
  if (raw.includes('buy') || raw.includes('bull') || raw.includes('long')) return 'LONG';
  if (raw.includes('sell') || raw.includes('bear') || raw.includes('short')) return 'SHORT';
  return 'SHORT';
}

export function extractHistoryRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.trades)) return payload.trades;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.history)) return payload.history;
  return [];
}

export function formatLagosDateTime(value) {
  if (!value) return 'Time TBC';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Time TBC';
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: 'short',
    }).format(date) + ' WAT'
  );
}
