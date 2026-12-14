// Coalesces concurrent analysis requests per instrument. Ordinary concurrent
// callers share one result. A forced refresh arriving behind an in-flight
// request waits, then runs its own fresh analysis instead of inheriting a stale
// non-refresh response. This preserves manual responsiveness and event freshness.
const active = new Map();
export function coalesceAnalysisRequest(req, res, next) {
  if (req.method !== 'GET') return next();
  const routeSymbol = req.params?.symbol || String(req.path || '').split('/').filter(Boolean)[0] || '';
  const symbol = String(routeSymbol).trim().toUpperCase();
  if (!symbol) return next();
  const key = symbol;
  const existing = active.get(key);
  if (existing) {
    const wantsFresh = String(req.query?.refresh || '') === '1';
    existing.then(({ status, body }) => {
      if (res.headersSent || res.writableEnded) return;
      if (wantsFresh) return next();
      res.status(status);
      if (body === null || status === 204 || status === 304) res.end();
      else res.json(body);
    }).catch(next);
    return;
  }
  let settle;
  const pending = new Promise(resolve => { settle = resolve; });
  active.set(key, pending);
  let settled = false;
  const finish = body => {
    if (settled) return;
    settled = true;
    settle({ status: res.statusCode || 200, body });
    if (active.get(key) === pending) active.delete(key);
  };
  const originalJson = res.json.bind(res), originalEnd = res.end.bind(res);
  res.json = body => { finish(body); return originalJson(body); };
  res.end = (...args) => { finish(null); return originalEnd(...args); };
  res.on('close', () => { if (!settled) finish(null); });
  next();
}
export function isAnalysisInFlight(symbol) { return active.has(String(symbol || '').trim().toUpperCase()); }
export function activeAnalysisCount() { return active.size; }
