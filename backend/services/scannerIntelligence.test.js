import test from 'node:test';
import assert from 'node:assert/strict';
import { auditScannerFeed, buildCrossInstrumentContext, rankScannerOpportunity } from './scannerIntelligence.js';

const candle = (time, close, extra={}) => ({ time, open:close-1, high:close+1, low:close-2, close, complete:true, ...extra });

test('scanner feed audit blocks stale, malformed and duplicate intraday candles', () => {
  const result = auditScannerFeed({
    '30m':[candle(1,10),candle(1,11)],
    '1H':[candle(1,10),candle(2,11,{_stale:true})],
    '4H':[candle(1,10),candle(2,11,{high:8})],
  });
  assert.equal(result.state,'DEGRADED');
  assert.equal(result.confirmationBlocked,true);
  assert.ok(result.blockers.some(x=>x.includes('DUPLICATE')));
  assert.ok(result.blockers.some(x=>x.includes('STALE')));
  assert.ok(result.blockers.some(x=>x.includes('MALFORMED')));
});

test('scanner feed audit accepts clean completed intraday data', () => {
  const result = auditScannerFeed({
    '30m':[candle(1800000,10),candle(3600000,11)],
    '1H':[candle(3600000,10),candle(7200000,11)],
    '4H':[candle(14400000,10),candle(28800000,11)],
  });
  assert.equal(result.state,'HEALTHY');
  assert.equal(result.confirmationBlocked,false);
});

test('cross-instrument context reports observed return correlation without forcing a direction', () => {
  const a=[], b=[];
  for(let i=0;i<16;i++) { a.push(candle(Date.UTC(2026,0,i+1),100+i)); b.push(candle(Date.UTC(2026,0,i+1),200+2*i)); }
  const result=buildCrossInstrumentContext('XAUUSD',{XAUUSD:{daily:a},DXY:{daily:b}});
  assert.equal(result.state,'AVAILABLE');
  assert.equal(result.peers[0].correlation,1);
  assert.match(result.note,/not causation/);
});

test('scanner priority is a ranking aid, not trade permission, and degrades on bad data', () => {
  const good=rankScannerOpportunity({status:'CONFIRMED',hybridScore:90,rr:2.5,dataHealth:'HEALTHY'});
  const bad=rankScannerOpportunity({status:'CONFIRMED',hybridScore:90,rr:2.5,dataHealth:'DEGRADED'});
  assert.equal(good.isTradePermission,false);
  assert.ok(good.score>bad.score);
  assert.equal(bad.score,0);
});


test('scanner ranking accepts every RR above 1R without imposing a 2R cutoff', () => {
  for (const rr of [1.1, 1.5, 1.7]) {
    const result = rankScannerOpportunity({ status:'CONFIRMED', hybridScore:80, rr, dataHealth:'HEALTHY' });
    assert.ok(result.score > 0, `${rr}R should remain eligible for ranking`);
    assert.ok(!result.reasons.some(reason => /below minimum 1:2|2R minimum/i.test(reason)));
  }
  const invalid = rankScannerOpportunity({ status:'CONFIRMED', hybridScore:80, rr:1, dataHealth:'HEALTHY' });
  assert.ok(invalid.reasons.some(reason => /strictly greater than 1:1/.test(reason)));
});
