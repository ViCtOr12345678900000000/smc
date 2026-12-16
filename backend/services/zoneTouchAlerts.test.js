import test from 'node:test';
import assert from 'node:assert/strict';
import { collectTouchZones, createZoneTouchMonitor, formatZoneTouchMessage } from './zoneTouchAlerts.js';

test('collects independent Engine reaction/SR zones and Gemini reaction/SR zones', () => {
  const row = { symbol:'USDJPY', price:150, systems:{
    engine:{ marketLocations:{ reactionZones:[{id:'e-rz',type:'BULLISH_REACTION',low:149.8,high:150.1,tf:'4H'}], supportResistance:[{id:'e-sr',type:'SUPPORT',price:149.5,tf:'1D'}] } },
    gemini:{ reactionZones:[{id:'g-rz',type:'BEARISH_REACTION',low:150.5,high:150.8,tf:'4H'}], geminiSR:[{id:'g-sr',type:'RESISTANCE',low:151,high:151.1,tf:'1D'}] }
  }};
  const zones = collectTouchZones(row);
  assert.equal(zones.filter(z=>z.system==='ENGINE').length, 2);
  assert.equal(zones.filter(z=>z.system==='GEMINI').length, 2);
});

test('notifies once when price enters a zone and again only after it leaves and re-enters', async () => {
  const messages=[]; let time=100000;
  const monitor=createZoneTouchMonitor({send:async message=>{messages.push(message);return true;},now:()=>time,cooldownMs:1000});
  monitor.setSnapshot([{symbol:'BTCUSD',systems:{engine:{marketLocations:{supportResistance:[{id:'s1',type:'SUPPORT',low:99000,high:99100}]}}}}]);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99200});
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  await monitor.onPriceTick({symbol:'BTCUSD',price:99040});
  assert.equal(messages.length,1);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99200});
  time+=1001;
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  assert.equal(messages.length,2);
});

test('alert clearly says touch is not a trade signal', () => {
  const message=formatZoneTouchMessage({symbol:'USDJPY',system:'GEMINI',category:'REACTION ZONE',type:'BULLISH_REACTION',low:150,high:150.1,tf:'4H'},150.05,new Date('2026-12-15T10:00:00Z'));
  assert.match(message,/GEMINI/);
  assert.match(message,/not a BUY\/SELL signal/);
});


test('detects a first live tick entering a zone using the scanner price baseline', async () => {
  const messages=[];
  const monitor=createZoneTouchMonitor({send:async message=>{messages.push(message);return true;}});
  monitor.setSnapshot([{symbol:'XAUUSD',price:2000,systems:{engine:{marketLocations:{reactionZones:[{id:'first-touch',type:'BULLISH_REACTION',low:1998,high:1999}]}}}}]);
  await monitor.onPriceTick({symbol:'XAUUSD',price:1998.5});
  assert.equal(messages.length,1);
  assert.match(messages[0],/ENGINE/);
});

test('does not start cooldown when Telegram delivery fails; retries on next valid touch', async () => {
  let time=100000; let attempts=0;
  const monitor=createZoneTouchMonitor({send:async()=>++attempts > 1,now:()=>time,cooldownMs:1000});
  monitor.setSnapshot([{symbol:'BTCUSD',price:99200,systems:{gemini:{reactionZones:[{id:'g-retry',type:'BEARISH_REACTION',low:99000,high:99100}]}}}]);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  await monitor.onPriceTick({symbol:'BTCUSD',price:99200});
  time+=1001;
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  assert.equal(attempts,2);
});

test('collects Engine support and resistance arrays from marketLocations', () => {
  const zones=collectTouchZones({symbol:'EURUSD',price:1.1,systems:{engine:{marketLocations:{supportResistance:[{id:'sr-support',type:'SUPPORT',price:1.099}]}}}});
  assert.equal(zones.length,1);
  assert.equal(zones[0].category,'SUPPORT / RESISTANCE');
});

test('logs and detects an Engine or Gemini touch using the live tick source', async () => {
  const messages=[];
  const monitor=createZoneTouchMonitor({send:async (message, zone)=>{messages.push({message,zone});return true;}});
  monitor.setSnapshot([{symbol:'BTCUSD',price:99200,systems:{
    engine:{reactionZones:[{id:'e-live',type:'BULLISH_REACTION',low:99000,high:99100}]},
    gemini:{reactionZones:[{id:'g-live',type:'BEARISH_REACTION',low:98900,high:98950}]},
  }}]);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050,source:'BINANCE'});
  await monitor.onPriceTick({symbol:'BTCUSD',price:98925,source:'BINANCE'});
  assert.equal(messages.length,2);
  assert.deepEqual(messages.map(x=>x.zone.system).sort(),['ENGINE','GEMINI']);
  assert.equal(monitor.getDiagnostics().engineZones,1);
  assert.equal(monitor.getDiagnostics().geminiZones,1);
});

test('does not invent a touch when there is no scanner or prior-price baseline', async () => {
  let attempts=0;
  const monitor=createZoneTouchMonitor({send:async()=>{attempts++;return true;}});
  monitor.setSnapshot([{symbol:'EURUSD',systems:{engine:{reactionZones:[{id:'no-base',type:'BULLISH_REACTION',low:1.09,high:1.10}]}}}]);
  await monitor.onPriceTick({symbol:'EURUSD',price:1.095,source:'OANDA'});
  assert.equal(attempts,0);
});
