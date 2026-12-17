import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'

try { document.documentElement.dataset.smcTheme = localStorage.getItem('smc-v7-theme') || 'obsidian' } catch {}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)