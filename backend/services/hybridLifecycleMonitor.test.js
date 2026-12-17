import test from 'node:test';
import assert from 'node:assert/strict';
import { createHybridLifecycleMonitor, formatHybridLifecycleMessage } from './hybridLifecycleMonitor.js';

const signal = {
  symbol:'EURUSD', system:'HYBRID', signalOrigin:'HYBRID', status:'CONFIRMED', validatedStatus:'CONFIRMED', side:'BUY',
  price:1.1, entry:1.101, sl:1.095, tp1:1.11, tp2:1.12, tp3:1.13,
  entryZone:{id:'engine-demand',type:'BULLISH_REACTION',low:1.099,high:1.102,timeframe:'4H'},
  hybridDecision:{technicalValidation:{passed:true},scoring:{selectedZoneId:'engine-demand',finalHybrid:{total:82}}},
};

test('only validated HYBRID setups with an Engine-selected location are monitored', () => {
  const monitor=createHybridLifecycleMonitor();
  assert.equal(monitor.setSnapshot([signal,{...signal,symbol:'GBPUSD',system:'GEMINI'}]),1);
});

test('entry-zone and entry-price touches are separately notified and not reported as fills', async () => {
  const sent=[];
  const monitor=createHybridLifecycleMonitor({send:async message=>sent.push(message),now:()=>new Date('2026-12-16T12:00:00Z')});
  monitor.setSnapshot([signal]);
  await monitor.onPriceTick({symbol:'EURUSD',price:1.098});
  const events=await monitor.onPriceTick({symbol:'EURUSD',price:1.101});
  assert.ok(events.includes('ENTRY_ZONE_TOUCHED'));
  assert.ok(events.includes('ENTRY_LEVEL_REACHED'));
  assert.match(sent[0],/not proof that your manual order was filled/);
});

test('TP1/TP2/TP3 and SL level reaches are emitted once each without broker actions', async () => {
  const sent=[];
  const monitor=createHybridLifecycleMonitor({send:async message=>sent.push(message)});
  monitor.setSnapshot([signal]);
  await monitor.onPriceTick({symbol:'EURUSD',price:1.101});
  const events=await monitor.onPriceTick({symbol:'EURUSD',price:1.131});
  assert.ok(events.includes('TP1_REACHED'));
  assert.ok(events.includes('TP2_REACHED'));
  assert.ok(events.includes('TP3_REACHED'));
  assert.equal(events.filter(e=>e==='TP1_REACHED').length,1);
  assert.ok(sent.every(message=>message.includes('No order placement')));
});

test('stop level reach is a price alert, not automatic invalidation or close', async () => {
  const sent=[];
  const monitor=createHybridLifecycleMonitor({send:async message=>sent.push(message)});
  monitor.setSnapshot([signal]);
  await monitor.onPriceTick({symbol:'EURUSD',price:1.101});
  const events=await monitor.onPriceTick({symbol:'EURUSD',price:1.094});
  assert.ok(events.includes('SL_LEVEL_REACHED'));
  assert.match(sent.at(-1),/not proof that your manual order was filled/);
});

test('lifecycle formatting clearly identifies Engine location and hybrid score', () => {
  const message=formatHybridLifecycleMessage(signal,'TP1_REACHED',1.11);
  assert.match(message,/Engine location/);
  assert.match(message,/82\/100/);
  assert.match(message,/manual order was filled/);
});

test('opportunity-anchored hybrid setups are monitored and invalidation levels notify once', async () => {
  const sent=[]; const opportunitySignal={...signal, symbol:'XAUUSD', side:'BUY', entry:2000, sl:1980, tp1:2040, price:2005, invalidationPrice:1990,
    hybridDecision:{technicalValidation:{passed:true},scoring:{selectedOpportunityId:'FVG_RETRACEMENT:1',finalHybrid:{total:80}}}};
  const monitor=createHybridLifecycleMonitor({send:async message=>sent.push(message)});
  assert.equal(monitor.setSnapshot([opportunitySignal]),1);
  await monitor.onPriceTick({symbol:'XAUUSD',price:2001});
  const events=await monitor.onPriceTick({symbol:'XAUUSD',price:1989});
  assert.ok(events.includes('SETUP_INVALIDATED'));
});
