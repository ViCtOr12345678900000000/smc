// Pure event dispatcher: the monitor chooses when to request Gemini; the normal
// analysis route and existing zone confirmation evaluator retain decision authority.
export async function executeGeminiEvent(event, snapshot, deps = {}) {
  const base = deps.baseUrl || '';
  const requestAnalysis = deps.getAnalysis;
  const confirm = deps.confirmAtZone;
  if (typeof requestAnalysis !== 'function' || typeof confirm !== 'function') throw new TypeError('Gemini event dependencies are required');
  if (event.type === 'PERIODIC_RECHECK') return confirm(base, event.symbol, { ...snapshot, currentPrice: event.price });
  if (event.type === 'ZONE_ENTRY') {
    const analysis = await requestAnalysis(base, event.symbol, '4H', false, '30M', true);
    if (String(analysis?.status || analysis?.validatedStatus || '').toUpperCase() !== 'CONFIRMED') {
      await confirm(base, event.symbol, { ...snapshot, currentPrice: event.price });
    }
    return analysis;
  }
  return requestAnalysis(base, event.symbol, '4H', false, '30M', true);
}
