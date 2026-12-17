import { Component } from 'react';

/** Keeps a Market Workbench render failure isolated from the rest of the app. */
export default class MarketWorkbenchErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    console.error('[Market Workbench] Render failure:', error, errorInfo);
    try {
      sessionStorage.setItem('smc-market-workbench-last-error', JSON.stringify({
        message: error?.message || String(error),
        stack: error?.stack || '',
        componentStack: errorInfo?.componentStack || '',
        occurredAt: new Date().toISOString(),
      }));
    } catch {}
  }

  handleRetry = () => {
    this.setState({ error: null, errorInfo: null });
    this.props.onRetry?.();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error?.message || String(this.state.error);
    const details = [
      `Market Workbench error: ${message}`,
      this.state.error?.stack || '',
      this.state.errorInfo?.componentStack || '',
    ].filter(Boolean).join('\n\n');

    return (
      <section role="alert" className="rounded-2xl border border-rose-200 bg-white p-5 sm:p-7 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-rose-50 text-rose-700 p-2 text-lg" aria-hidden="true">!</div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-zinc-900">Market Workbench couldn't render</h2>
            <p className="mt-1 text-sm text-zinc-600">The rest of the platform is still available. This error has been isolated to the Market Workbench.</p>
            <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm font-mono text-rose-800 break-words">{message}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={this.handleRetry} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white">Try again</button>
              <button type="button" onClick={() => window.location.reload()} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-700">Reload app</button>
              <button type="button" onClick={() => {
                try { navigator.clipboard?.writeText(details); } catch {}
              }} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-700">Copy error details</button>
            </div>
            <details className="mt-4">
              <summary className="cursor-pointer text-xs font-semibold text-zinc-500">Technical details</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-950 p-3 text-[11px] text-zinc-100">{details}</pre>
            </details>
          </div>
        </div>
      </section>
    );
  }
}
