import test from 'node:test';
import assert from 'node:assert/strict';
import { collectTouchZones, createZoneTouchMonitor, formatZoneTouchMessage } from './zoneTouchAlerts.js';

test('collects only Engine-authoritative reaction and S/R zones, ignoring legacy Gemini zones', () => {
  const row = { symbol:'USDJPY', price:150, engineIntelligence:{ marketLocations:{ reactionZones:[{id:'e-rz',type:'BULLISH_REACTION',low:149.8,high:150.1,tf:'4H'}], supportResistance:[{id:'e-sr',type:'SUPPORT',price:149.5,tf:'1D'}] } }, systems:{
    gemini:{ reactionZones:[{id:'g-rz',type:'BEARISH_REACTION',low:150.5,high:150.8,tf:'4H'}], geminiSR:[{id:'g-sr',type:'RESISTANCE',low:151,high:151.1,tf:'1D'}] }
  }};
  const zones = collectTouchZones(row);
  assert.equal(zones.length, 2);
  assert.ok(zones.every(z=>z.system==='HYBRID'));
});

test('notifies once when price enters a zone and again only after it leaves and re-enters', async () => {
  const messages=[]; let time=100000;
  const monitor=createZoneTouchMonitor({send:async message=>{messages.push(message);return true;},now:()=>time,cooldownMs:1000});
  monitor.setSnapshot([{symbol:'BTCUSD',engineIntelligence:{marketLocations:{supportResistance:[{id:'s1',type:'SUPPORT',low:99000,high:99100}]}}}]);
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
  const message=formatZoneTouchMessage({symbol:'USDJPY',system:'HYBRID',category:'REACTION ZONE',type:'BULLISH_REACTION',low:150,high:150.1,tf:'4H'},150.05,new Date('2026-12-15T10:00:00Z'));
  assert.match(message,/SMC Engine/);
  assert.match(message,/not a BUY\/SELL signal/);
});


test('detects a first live tick entering a zone using the scanner price baseline', async () => {
  const messages=[];
  const monitor=createZoneTouchMonitor({send:async message=>{messages.push(message);return true;}});
  monitor.setSnapshot([{symbol:'XAUUSD',price:2000,engineIntelligence:{marketLocations:{reactionZones:[{id:'first-touch',type:'BULLISH_REACTION',low:1998,high:1999}]}}}]);
  await monitor.onPriceTick({symbol:'XAUUSD',price:1998.5});
  assert.equal(messages.length,1);
  assert.match(messages[0],/SMC Engine/);
});

test('does not start cooldown when Telegram delivery fails; retries on next valid touch', async () => {
  let time=100000; let attempts=0;
  const monitor=createZoneTouchMonitor({send:async()=>++attempts > 1,now:()=>time,cooldownMs:1000});
  monitor.setSnapshot([{symbol:'BTCUSD',price:99200,engineIntelligence:{marketLocations:{reactionZones:[{id:'engine-retry',type:'BEARISH_REACTION',low:99000,high:99100}]}}}]);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  await monitor.onPriceTick({symbol:'BTCUSD',price:99200});
  time+=1001;
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050});
  assert.equal(attempts,2);
});

test('collects Engine support and resistance arrays from marketLocations', () => {
  const zones=collectTouchZones({symbol:'EURUSD',price:1.1,engineIntelligence:{marketLocations:{supportResistance:[{id:'sr-support',type:'SUPPORT',price:1.099}]}}});
  assert.equal(zones.length,1);
  assert.equal(zones[0].category,'SUPPORT / RESISTANCE');
});

test('logs and detects only Engine-authoritative touches using the live tick source', async () => {
  const messages=[];
  const monitor=createZoneTouchMonitor({send:async (message, zone)=>{messages.push({message,zone});return true;}});
  monitor.setSnapshot([{symbol:'BTCUSD',price:99200,engineIntelligence:{reactionZones:[{id:'e-live',type:'BULLISH_REACTION',low:99000,high:99100}]}, systems:{gemini:{reactionZones:[{id:'g-live',type:'BEARISH_REACTION',low:98900,high:98950}]}}}]);
  await monitor.onPriceTick({symbol:'BTCUSD',price:99050,source:'BINANCE'});
  await monitor.onPriceTick({symbol:'BTCUSD',price:98925,source:'BINANCE'});
  assert.equal(messages.length,1);
  assert.deepEqual(messages.map(x=>x.zone.system),['HYBRID']);
  assert.equal(monitor.getDiagnostics().hybridZones,1);
});

test('does not invent a touch when there is no scanner or prior-price baseline', async () => {
  let attempts=0;
  const monitor=createZoneTouchMonitor({send:async()=>{attempts++;return true;}});
  monitor.setSnapshot([{symbol:'EURUSD',engineIntelligence:{reactionZones:[{id:'no-base',type:'BULLISH_REACTION',low:1.09,high:1.10}]}}]);
  await monitor.onPriceTick({symbol:'EURUSD',price:1.095,source:'OANDA'});
  assert.equal(attempts,0);
});

test('collects nested Engine 4H reaction zones and SR while ignoring nested Gemini SR', () => {
  const zones = collectTouchZones({
    symbol: 'XAUUSD', price: 44000,
    engineIntelligence: { htfMarketMap: { marketLocations: {
        reactionZones: [{ id: 'engine-nested-rz', type: 'BULLISH_REACTION', low: 43900, high: 44100, tf: '4H' }],
        supportResistance: [{ id: 'engine-nested-sr', type: 'SUPPORT', price: 43800, tf: '4H' }],
      } } },
    systems: { gemini: { geminiSMC: { geminiSR: [{ id: 'gemini-nested-sr', type: 'RESISTANCE', low: 44200, high: 44250, tf: '1D' }] } },
    },
  });
  assert.ok(zones.some(z => z.system === 'HYBRID' && z.category === 'REACTION ZONE' && z.key.includes('engine-nested-rz')));
  assert.ok(zones.some(z => z.system === 'HYBRID' && z.category === 'SUPPORT / RESISTANCE' && z.key.includes('engine-nested-sr')));
  assert.equal(zones.some(z => z.key.includes('gemini-nested-sr')), false);
});

test('sends Telegram touches only for Engine-owned S/R levels', async () => {
  const messages = [];
  const monitor = createZoneTouchMonitor({ send: async (message, zone) => { messages.push({ message, zone }); return true; } });
  monitor.setSnapshot([{ symbol: 'XAUUSD', price: 44300, engineIntelligence: { marketLocations: { supportResistance: [{ id: 'engine-res', type: 'RESISTANCE', low: 44200, high: 44220, tf: '4H' }] } }, systems: { gemini: { geminiSR: [{ id: 'gemini-res', type: 'RESISTANCE', low: 44100, high: 44120, tf: '4H' }] } } }]);
  await monitor.onPriceTick({ symbol: 'XAUUSD', price: 44210, source: 'TEST' });
  await monitor.onPriceTick({ symbol: 'XAUUSD', price: 44110, source: 'TEST' });
  assert.equal(messages.length, 1);
  assert.deepEqual(messages.map(x => `${x.zone.system}:${x.zone.category}`), ['HYBRID:SUPPORT / RESISTANCE']);
});
