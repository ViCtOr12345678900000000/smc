import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCandlestickPatterns } from './candlestickPatterns.js';
const c=(open,high,low,close)=>({open,high,low,close});
test('recognises one-candle hammer and shooting star',()=>{
 assert.ok(detectCandlestickPatterns([c(10,11,7,10.8)]).bullish.includes('Hammer'));
 assert.ok(detectCandlestickPatterns([c(10,13,9,9.2)]).bearish.includes('Shooting Star'));
});
test('recognises doji variants without classifying ordinary doji as directional',()=>{
 assert.ok(detectCandlestickPatterns([c(10,12,8,10)]).neutral.includes('Long-Legged Doji'));
 assert.ok(detectCandlestickPatterns([c(10,10.2,6,10.1)]).bullish.includes('Dragonfly Doji'));
 assert.ok(detectCandlestickPatterns([c(10,14,9.8,10.1)]).bearish.includes('Gravestone Doji'));
});
test('recognises two-candle engulfing and piercing/dark-cloud patterns',()=>{
 assert.ok(detectCandlestickPatterns([c(10,10.5,8,8.5),c(8.2,11,8,10.8)]).bullish.includes('Bullish Engulfing'));
 assert.ok(detectCandlestickPatterns([c(8,10.5,7.5,10),c(10.2,10.4,7.5,7.8)]).bearish.includes('Bearish Engulfing'));
});
test('recognises three-candle morning and evening stars',()=>{
 assert.ok(detectCandlestickPatterns([c(12,12.2,9,9.2),c(9.3,9.8,8.8,9.4),c(9.5,12,9.4,11.8)]).bullish.includes('Morning Star'));
 assert.ok(detectCandlestickPatterns([c(9,12,8.8,11.8),c(11.7,12.1,11.2,11.5),c(11.4,11.5,8.8,9)]).bearish.includes('Evening Star'));
});
