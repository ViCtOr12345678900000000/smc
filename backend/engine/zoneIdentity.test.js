import test from 'node:test';
import assert from 'node:assert/strict';
import { stableCandleIdentity, stableZoneId, normalizeStructuralTimestamp } from './zoneIdentity.js';
import { buildMarketLocations } from './marketLocations.js';
import { buildStaticSR } from './srLevels.js';
import { stableOpportunityId } from '../services/persist.js';

function candles() {
  const rows=[]; let p=100;
  for(let i=0;i<80;i++){
    const o=p; let c=o+(i%8===0?0.25:(i%8===4?-0.2:0.01));
    let h=Math.max(o,c)+0.2, l=Math.min(o,c)-0.2;
    if([10,26,42,58].includes(i)){ l=98.8; h=Math.max(o,c)+0.2; c=o+0.12; }
    rows.push({time:1_700_000_000+i*3600,open:o,high:h,low:l,close:c}); p=c;
  }
  return rows;
}

test('reaction-zone identities survive repeated scans and rolling-window index shifts', () => {
  const initial = candles();
  const first = buildMarketLocations(initial, { symbol:'XAUUSD', tf:'1H' });
  const shifted = [...initial.slice(1), {time:1_700_000_000+80*3600,open:100,high:100.5,low:99.7,close:100.2}];
  const second = buildMarketLocations(shifted, { symbol:'XAUUSD', tf:'1H' });
  const byOrigin = new Map(second.reactionZones.map(zone => [String(zone.originTime), zone.id]));
  const shared = first.reactionZones.filter(zone => byOrigin.has(String(zone.originTime)));
  assert.ok(shared.length > 0, 'fixture must retain at least one detected zone across the rolling window');
  for (const zone of shared) assert.equal(byOrigin.get(String(zone.originTime)), zone.id, `zone from ${zone.originTime} changed identity`);
  assert.ok(first.reactionZones.every(zone => zone.id && !/^1H-(BULL|BEAR)-RZ-/.test(zone.id)));
});

test('support/resistance cluster IDs are deterministic across candle-array shifts', () => {
  const initial = candles();
  const first = buildMarketLocations(initial, { symbol:'XAUUSD', tf:'1H' });
  const shifted = [...initial.slice(1), {time:1_700_000_000+80*3600,open:100,high:100.5,low:99.7,close:100.2}];
  const second = buildMarketLocations(shifted, { symbol:'XAUUSD', tf:'1H' });
  const ids = new Set(second.supportResistance.map(zone => zone.id));
  const shared = first.supportResistance.filter(zone => ids.has(zone.id));
  assert.ok(shared.length > 0, 'fixture must retain a structural cluster across the rolling window');
  for (const zone of shared) assert.ok(ids.has(zone.id), `cluster ${zone.id} changed after shift`);
});


test('static support/resistance cluster IDs survive rolling-window shifts', () => {
  const rows=[]; let price=100;
  for(let i=0;i<100;i++){
    const open=price, close=open+(i%10===0?0.4:i%10===5?-0.4:0.02);
    let high=Math.max(open,close)+0.5, low=Math.min(open,close)-0.5;
    if([20,40,60,80].includes(i)){ high=103; low=99; }
    rows.push({time:1_700_000_000+i*3600,open,high,low,close}); price=close;
  }
  const first=buildStaticSR({h1:rows,currentPrice:100,symbol:'XAUUSD'}).h1;
  const shifted=[...rows.slice(1),{time:1_700_000_000+100*3600,open:100,high:100.5,low:99.7,close:100.2}];
  const second=buildStaticSR({h1:shifted,currentPrice:100,symbol:'XAUUSD'}).h1;
  const nextIds=new Set(second.map(zone=>zone.id));
  assert.ok(first.length>0);
  const retainedTimes=new Set(shifted.map(row=>String(row.time)));
  const retained=first.filter(zone=>retainedTimes.has(String(zone.originTime)));
  assert.ok(retained.length>0);
  for(const zone of retained) assert.ok(nextIds.has(zone.id), `static S/R cluster ${zone.id} changed after index shift`);
});

test('structural identities distinguish zones, directions, categories and boundaries', () => {
  const origin = { time:1700000000, open:100, high:102, low:99, close:101 };
  const base = { symbol:'XAUUSD', timeframe:'1H', direction:'Bullish', zoneType:'BULLISH_REACTION', originCandle:origin, low:99, high:101 };
  const id = stableZoneId(base);
  assert.equal(stableZoneId(base), id);
  assert.notEqual(stableZoneId({...base, low:99.1}), id);
  assert.notEqual(stableZoneId({...base, direction:'Bearish', zoneType:'BEARISH_REACTION'}), id);
  assert.notEqual(stableZoneId({...base, zoneType:'ORDER_BLOCK'}), id);
  assert.notEqual(stableZoneId({...base, timeframe:'4H'}), id);
  assert.notEqual(stableZoneId({...base, symbol:'EURUSD'}), id);
});

test('timestamp-less candle identity requires a unique contextual sequence', () => {
  const context = [
    {open:96,high:97,low:95,close:96.5,volume:10},
    {open:97,high:98,low:96,close:97.5,volume:11},
    {open:100,high:102,low:99,close:101,volume:50},
    {open:102,high:103,low:101,close:102.5,volume:12},
    {open:103,high:104,low:102,close:103.5,volume:13},
    {open:104,high:105,low:103,close:104.5,volume:14},
  ];
  assert.equal(stableCandleIdentity(context[2], context), stableCandleIdentity({...context[2]}, context));
  assert.ok(stableZoneId({timeframe:'1H',direction:'Bullish',zoneType:'BULLISH_REACTION',originCandle:context[2],originContext:context,low:99,high:101}));
  assert.equal(stableCandleIdentity(context[2]), null, 'OHLCV alone is insufficient');
  const repeated = [...context, ...context];
  assert.equal(stableCandleIdentity(repeated[2], repeated), null, 'repeated contextual sequences are ambiguous');
  const identical = {open:100,high:102,low:99,close:101};
  assert.equal(stableCandleIdentity(identical, [identical, identical, identical, identical, identical]), null);
  assert.equal(stableZoneId({timeframe:'1H',direction:'Bullish',zoneType:'BULLISH_REACTION',low:99,high:101}), null, 'boundaries alone cannot identify an event');
  assert.equal(stableZoneId({timeframe:'1H',direction:'Bullish',zoneType:'BULLISH_REACTION',anchor:'PIVOT:100',low:99,high:101}), null, 'anchor and boundaries alone cannot identify an event');
});


test('ENGINE and GEMINI share the same opportunity fingerprint while distinct structures remain separate', () => {
  const engine = { symbol:'XAUUSD', tf:'1H', entryTf:'1H', side:'BUY', setupCategory:'OB_RETEST', activeZone:{ id:'ZONE-ENGINE-STRUCTURE-1', type:'BULLISH_REACTION', originTime:1700000000, low:1990, high:1995 }, triggerEvidence:{ candleTime:1700003600, type:'BULLISH_REJECTION' }, livePrice:1992 };
  const gemini = { ...engine, signalOrigin:'GEMINI', entryModel:'OB_RETEST', livePrice:1998, entry:1996, sl:1990, tp1:2008 };
  assert.equal(stableOpportunityId(engine), stableOpportunityId(gemini));
  const engineFingerprint = stableOpportunityId(engine);
  assert.equal(stableOpportunityId({...gemini, opportunityId:engineFingerprint}), engineFingerprint, 'carried Engine fingerprint must remain byte-for-byte stable for Gemini');
  assert.notEqual(stableOpportunityId(engine), stableOpportunityId({...gemini, setupCategory:'FVG_RETEST'}));
  assert.notEqual(stableOpportunityId(engine), stableOpportunityId({...gemini, activeZone:{...gemini.activeZone,id:'ZONE-ENGINE-STRUCTURE-2'}}));
  assert.notEqual(stableOpportunityId(engine), stableOpportunityId({...gemini, side:'SELL'}));
});

test('opportunity fingerprint remains stable across price changes and module restart', async () => {
  const signal = { symbol:'XAUUSD', tf:'1H', side:'BUY', setupCategory:'OB_RETEST', activeZone:{id:'ZONE-STRUCTURAL-ABC',type:'BULLISH_REACTION',originTime:1700000000,low:1990,high:1995}, triggerEvidence:{candleTime:1700003600,type:'BULLISH_REJECTION'}, entry:1993, sl:1988, tp1:2003, livePrice:1994 };
  const first = stableOpportunityId(signal);
  const changedPrice = stableOpportunityId({...signal, livePrice:2001, entry:1994.5});
  const restartedModule = await import(`../services/persist.js?restart-identity=${Date.now()}`);
  assert.equal(changedPrice, first);
  assert.equal(restartedModule.stableOpportunityId(signal), first);
});


test('malformed timestamps are rejected and valid timestamp representations are canonicalized', () => {
  const malformed = { time:'not-a-real-timestamp', open:100, high:102, low:99, close:101 };
  assert.equal(stableCandleIdentity(malformed), null);
  assert.equal(stableZoneId({ symbol:'XAUUSD', timeframe:'1H', direction:'Bullish', zoneType:'BULLISH_REACTION', originTime:'not-a-real-timestamp', low:99, high:101 }), null);
  assert.equal(normalizeStructuralTimestamp('1700000000'), normalizeStructuralTimestamp(1700000000));
  assert.equal(normalizeStructuralTimestamp('2023-11-14T22:13:20.000Z'), normalizeStructuralTimestamp(1700000000));
  assert.equal(normalizeStructuralTimestamp(''), null);
  assert.equal(normalizeStructuralTimestamp('invalid'), null);
});

test('same zone boundaries with distinct reliable structural origins produce distinct IDs', () => {
  const base = { symbol:'XAUUSD', timeframe:'1H', direction:'Bullish', zoneType:'BULLISH_REACTION', low:1990, high:1995 };
  const first = stableZoneId({ ...base, originTime:1700000000 });
  const second = stableZoneId({ ...base, originTime:1700003600 });
  assert.ok(first && second);
  assert.notEqual(first, second);
});


test('identical OHLCV values at distinct valid candle timestamps remain distinct events', () => {
  const a = { time:1700000000, open:100, high:102, low:99, close:101 };
  const b = { time:1700003600, open:100, high:102, low:99, close:101 };
  assert.notEqual(stableCandleIdentity(a), stableCandleIdentity(b));
});

test('structural timestamp normalization rejects negative, empty, malformed and rolled-over dates', () => {
  for (const value of [-1, '-1', '', '   ', 'not-a-date', '2023-02-30', '2023-13-01', '2023-01-01T24:00:00Z', '2023-01-01T12:61:00Z']) {
    assert.equal(normalizeStructuralTimestamp(value), null, `expected rejection for ${JSON.stringify(value)}`);
  }
  assert.equal(normalizeStructuralTimestamp(1700000000), 'MS:1700000000000');
  assert.equal(normalizeStructuralTimestamp('1700000000000'), 'MS:1700000000000');
  assert.equal(normalizeStructuralTimestamp('2023-11-14T22:13:20Z'), 'MS:1700000000000');
  assert.equal(normalizeStructuralTimestamp('2023-11-14T22:13:20'), 'MS:1700000000000');
  assert.equal(normalizeStructuralTimestamp('2023-11-14'), normalizeStructuralTimestamp('2023-11-14T00:00:00Z'));
});

test('explicit invalid candle and zone timestamps cannot fall back to contextual identities', () => {
  const context = [
    {open:1,high:2,low:0,close:1.5}, {open:2,high:3,low:1,close:2.5},
    {open:3,high:4,low:2,close:3.5}, {open:4,high:5,low:3,close:4.5},
    {open:5,high:6,low:4,close:5.5}, {open:6,high:7,low:5,close:6.5},
  ];
  assert.equal(stableCandleIdentity({...context[2], time:'-1'}, context), null);
  assert.equal(stableCandleIdentity({...context[2], time:''}, context), null);
  assert.equal(stableZoneId({symbol:'XAUUSD',timeframe:'1H',direction:'BUY',zoneType:'OB',originTime:'2023-02-30',originCandle:context[2],originContext:context,low:1,high:2}), null);
});
