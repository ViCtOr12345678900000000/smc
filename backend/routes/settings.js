// GOD MODE — Trades better than human by NOT trading like human
export const DEFAULT_SETTINGS = {
  mode: 'GOD', // GOD = A+ only
  minScore: 15, // A+ ONLY. 15-16/16. No A, no B. Human takes B, AI doesn't.
  minRR: 2.5, // Not 2.0. Human settles for 2.0, AI waits for 2.5
  maxTradesPerDay: 2, // Per symbol. After 2, AI stops for the day. Human revenge-trades, AI doesn't.
  maxTradesPerZone: 1, // 1 zone = 1 trade. No re-entry. Zone is dead after 1 loss/win.
  requireSweep: true, // A+ must have sweep. No sweep = no trade.
  requireDisplacement: true,
  requireHTFAlignment: true,
  requireFreshZone: true,
  requireHTFZone: true, // Must be in HTF zone. No chasing at market.
  blockAsiaUnlessAPlus: true, // No Asia trades unless A+ + sweep + displacement
  blockNewsMinutes: 30, // Block 30 min before/after high-impact news
  geminiEnabled: true,
  symbols: ['XAUUSD','XAGUSD','BTCUSD','ETHUSD','GBPUSD','EURUSD','AUDUSD'],
  rulesFrozen: true,
  frozenRules: { minRR: 2.5, minScore: 15, requireSweep: true, requireDisplacement: true, requireHTFAlignment: true, requireFreshZone: true },
};

let current = { ...DEFAULT_SETTINGS };
export function getSettings() { return current; }
export function updateSettings(patch) { current = { ...current, ...patch }; return current; }