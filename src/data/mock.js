export const MARKETS = [
    { symbol: 'XAUUSD', price: 2648.32, bias4H: 'UPTREND', structure1H: 'BOS Up', liquidity: 'Buy-side Pool', zone: 'OB 2642-2638', confirm15M: 'Pending', status: 'TESTING', score: 11 },
    { symbol: 'XAGUSD', price: 31.24, bias4H: 'DOWNTREND', structure1H: 'CHOCH Down', liquidity: 'Sell-side Pool', zone: 'Breaker 31.45', confirm15M: 'None', status: 'WAITING', score: 6 },
    { symbol: 'BTCUSD', price: 97420, bias4H: 'UPTREND', structure1H: 'BOS Up', liquidity: 'Swept', zone: 'FVG 96800', confirm15M: 'Engulfing', status: 'CONFIRMED', score: 13 },
    { symbol: 'ETHUSD', price: 3421.5, bias4H: 'RANGE', structure1H: 'Range', liquidity: 'Equal Highs', zone: 'OB 3380', confirm15M: 'Pending', status: 'WAITING', score: 8 },
    { symbol: 'GBPUSD', price: 1.2712, bias4H: 'DOWNTREND', structure1H: 'BOS Down', liquidity: 'Sell-side Pool', zone: 'OB 1.2740', confirm15M: 'Rejection', status: 'CONFIRMED', score: 12 },
    { symbol: 'EURUSD', price: 1.0542, bias4H: 'RANGE', structure1H: 'CHOCH Up', liquidity: 'None', zone: '—', confirm15M: 'None', status: 'WAITING', score: 4 },
    { symbol: 'AUDUSD', price: 0.6521, bias4H: 'DOWNTREND', structure1H: 'Range', liquidity: 'Equal Lows', zone: 'FVG 0.6540', confirm15M: 'None', status: 'INVALIDATED', score: 3 },
];
export const EQUITY = Array.from({ length: 30 }, (_, i) => ({ day: `D${i + 1}`, equity: 10000 + i * 620 + Math.sin(i * 0.7) * 800 + (i > 18 ? 1200 : 0) }));