import test from 'node:test';
import assert from 'node:assert/strict';
import { runRegimeEngine } from './regime.js';
const candles=(count,step=1)=>Array.from({length:count},(_,i)=>{const close=100+i*step;return {open:close-step*.2,high:close+step*.4+0.2,low:close-step*.4-0.2,close,complete:true};});
test('regime engine exposes 1H/4H/1D context and a non-authoritative playbook',()=>{const r=runRegimeEngine({candles1H:candles(50,.1),candles4H:candles(50,.5),candles1D:candles(50,.8)});assert.ok(r.timeframes);assert.ok(r.timeframes['4H']);assert.ok(['HIGH','MODERATE','LOW'].includes(r.confidence));assert.ok(r.playbook.preferred);assert.match(r.geminiHint,/not an entry trigger/);});
test('regime engine fails safely when there is insufficient candle history',()=>{const r=runRegimeEngine({candles1H:candles(10),candles4H:[],candles1D:[]});assert.equal(r.regime,'UNKNOWN');});
