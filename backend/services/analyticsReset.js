let runtimeReset = null;
export function registerAnalyticsRuntimeReset(handler) { runtimeReset = typeof handler === 'function' ? handler : null; }
export async function resetAnalyticsRuntime() { if (runtimeReset) await runtimeReset(); }
