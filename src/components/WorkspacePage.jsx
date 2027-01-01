import React from 'react';
import { ArrowUpRight } from 'lucide-react';

const META = {
  scanner: ['MARKET DISCOVERY', 'Opportunity Scanner', 'A ranked view of every monitored instrument, with independent Engine and Gemini assessments.'],
  live: ['CHART WORKSPACE', 'Market Workbench', 'Inspect structure, reaction zones, support and resistance, and multi-timeframe context.'],
  signals: ['TRADE CANDIDATES', 'Signal Desk', 'Review live, testing and resolved setups without merging the two independent systems.'],
  news: ['MACRO INTELLIGENCE', 'News & Event Risk', 'Know what is scheduled, which markets may be affected, and whether protection is active.'],
  attention: ['ATTENTION CENTER', 'Attention Center', 'Protection, the economic calendar and which markets are open.'],
  'dual-lab': ['MODEL COMPARISON', 'Engine vs Gemini', 'Compare the two independent decision systems using their own signal and outcome records.'],
  backtest: ['HISTORICAL VALIDATION', 'Strategy Replay', 'Replay closed-candle history and inspect the evidence behind each result.'],
  optimization: ['RESEARCH WORKSPACE', 'Optimization Lab', 'Evaluate robustness and trade quality using historical outcomes.'],
  history: ['TRADE RECORD', 'Trade Journal', 'Review completed and pending records, outcomes, and execution notes.'],
  weekly: ['PERFORMANCE INTELLIGENCE', 'Weekly Performance', 'Week-by-week results, risk metrics, drawdown and consistency across every closed trade.'],
  tracker: ['POSITION MANAGEMENT', 'Trade Tracker', 'Track open positions and review structural decisions as a trade develops.'],
  analytics: ['PERFORMANCE INTELLIGENCE', 'Performance', 'Understand results across the Engine and Gemini without combining their ledgers.'],
  settings: ['SYSTEM CONFIGURATION', 'Settings', 'Manage markets, risk rules, alerts, integrations and appearance preferences.'],
};
export default function WorkspacePage({ page, children }) {
  const [eyebrow, title, description] = META[page] || ['SMC INTELLIGENCE', 'Workspace', ''];
  return <section className={`smc-page smc-page-${page}`} aria-label={`${title} workspace`}>
    <div className="smc-page-heading">
      <div><span className="smc-page-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>
      <span className="smc-page-mark"><span className="smc-live-dot"/> WORKSPACE <ArrowUpRight size={14}/></span>
    </div>
    <div className="smc-page-content">{children}</div>
  </section>;
}
