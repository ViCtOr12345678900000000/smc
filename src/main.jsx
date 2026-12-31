import './index.css'
import { applyTheme } from './theme.js'
applyTheme()
import { startContrastGuard } from './lib/contrast.js'
startContrastGuard()
import React, { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'

class AppErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null, componentStack: '' } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error, info) {
    console.error('[SMC React render error]', error, info)
    this.setState({ componentStack: info?.componentStack || '' })
  }
  copyDiagnostic = async () => {
    const error = this.state.error
    const report = [
      `Message: ${error?.message || String(error)}`,
      `Route: ${window.location.pathname}`,
      `Stack: ${error?.stack || 'No JavaScript stack supplied'}`,
      `React component stack: ${this.state.componentStack || 'Not supplied'}`,
      `User agent: ${navigator.userAgent}`,
    ].join('\n\n')
    try { await navigator.clipboard.writeText(report); window.alert('Diagnostic copied.'); }
    catch { window.prompt('Copy this diagnostic:', report); }
  }
  render() {
    if (this.state.error) {
      const error = this.state.error
      const message = error?.message || (typeof error === 'string' ? error : 'A non-standard value was thrown during rendering.')
      return (
        <main style={{minHeight:'100vh',padding:'24px',fontFamily:'system-ui,sans-serif',background:'var(--smc-subtle)',color:'#172033'}}>
          <section style={{maxWidth:760,margin:'8vh auto',padding:24,border:'1px solid #fecaca',borderRadius:18,background:'var(--smc-surface)',boxShadow:'0 16px 50px rgba(15,23,42,.08)'}}>
            <h1 style={{fontSize:24,fontWeight:800,margin:'0 0 10px'}}>SMC could not load this page</h1>
            <p style={{fontSize:14,lineHeight:1.6,marginBottom:16}}>A React component failed while rendering. The message below identifies the error; the stack and component path help locate the failing component.</p>
            <h2 style={{fontSize:12,fontWeight:800,textTransform:'uppercase',letterSpacing:'.08em',color:'#9f1239',margin:'0 0 6px'}}>Error message</h2>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:12,borderRadius:10,background:'var(--smc-subtle)',color:'#881337',fontSize:13,fontWeight:700}}>{String(message)}</pre>
            <h2 style={{fontSize:12,fontWeight:800,textTransform:'uppercase',letterSpacing:'.08em',color:'#475569',margin:'14px 0 6px'}}>JavaScript stack</h2>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:220,overflow:'auto',padding:12,borderRadius:10,background:'var(--smc-subtle)',fontSize:11}}>{String(error?.stack || 'No JavaScript stack supplied')}</pre>
            <h2 style={{fontSize:12,fontWeight:800,textTransform:'uppercase',letterSpacing:'.08em',color:'#475569',margin:'14px 0 6px'}}>React component path</h2>
            <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:160,overflow:'auto',padding:12,borderRadius:10,background:'var(--smc-subtle)',fontSize:11}}>{this.state.componentStack || 'React did not provide a component stack.'}</pre>
            <div style={{display:'flex',flexWrap:'wrap',gap:10,marginTop:14}}>
              <button onClick={this.copyDiagnostic} style={{padding:'11px 16px',borderRadius:10,border:0,background:'var(--smc-ink)',color:'#fff',fontWeight:700}}>Copy diagnostic</button>
              <button onClick={() => window.location.reload()} style={{padding:'11px 16px',borderRadius:10,border:'1px solid #cbd5e1',background:'var(--smc-surface)',color:'#172033',fontWeight:700}}>Reload application</button>
            </div>
            <p style={{fontSize:11,color:'#64748b',marginTop:12}}>Route: {window.location.pathname}</p>
          </section>
        </main>
      )
    }
    return this.props.children
  }
}

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing #root element in index.html')
createRoot(rootElement).render(
  <StrictMode>
    <AppErrorBoundary>
      <BrowserRouter><App /></BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>,
)
