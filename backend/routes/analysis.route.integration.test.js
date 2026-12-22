import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { stableOpportunityId } from '../services/persist.js';
import { retryFailedDeliveries } from '../services/signalPublisher.js';

import express from 'express';

const candles = Array.from({ length: 80 }, (_, i) => ({
  time: 1_700_000_000 + i * 3600, open: 100, high: 101, low: 99, close: 100,
  complete: true,
}));

// This test imports and mounts the actual backend/routes/analysis.js router.
// Only external/data-provider boundaries are mocked; the route and shared publisher are real.
test('actual analysis Express route verifies cross-origin deduplication, independent opportunities, fail-closed persistence and delivery recovery', async t => {
  const engineFingerprintSignal = { symbol:'XAUUSD', tf:'1H', side:'BUY', setupCategory:'OB_RETEST', activeZone:{ id:'ZONE-ROUTE-ORIGIN-1', type:'BULLISH_REACTION', originTime:1_700_000_000 + 60*3600, low:99, high:101 }, triggerEvidence:{ candleTime:1_700_000_000 + 79*3600, type:'BULLISH_REJECTION' }, livePrice:100 };
  const geminiFingerprintSignal = { ...engineFingerprintSignal, signalOrigin:'GEMINI', entry:100.5, livePrice:101 };
  const opportunityId = stableOpportunityId(engineFingerprintSignal);
  assert.equal(stableOpportunityId(geminiFingerprintSignal), opportunityId);
  assert.notEqual(stableOpportunityId({ ...geminiFingerprintSignal, activeZone:{ ...geminiFingerprintSignal.activeZone, id:'ZONE-DIFFERENT-ORIGIN' } }), opportunityId);
  const claimed = new Set();
  const publicationRows = new Map();
  const deliveryStates = new Map();
  const deliveries = { website: [], telegram: [], history: [] };
  let persistenceAvailable = true;
  let failNextTelegram = false;
  const claim = async (origin, id, signal, opportunityId) => {
    if (!persistenceAvailable || claimed.has(opportunityId)) return false;
    claimed.add(opportunityId);
    publicationRows.set(opportunityId, { opportunity_id:opportunityId, payload:signal, publication_state:'CLAIMED', history_state:'PENDING', telegram_state:'PENDING', website_state:'PENDING', signal_origin:origin, signal_id:id });
    return { lease_owner:'route-test-publication', lease_token:1 };
  };
  const update = async (id, patch) => {
    const row = publicationRows.get(id);
    if (!row) return false;
    Object.assign(row, patch);
    return true;
  };
  const claimDelivery = async (id, channel) => {
    const key = `${id}:${channel}`;
    const row = publicationRows.get(id);
    const state = row?.[`${channel}_state`];
    if (!row || !['PENDING','FAILED'].includes(state)) return false;
    deliveryStates.set(key, (deliveryStates.get(key) || 0) + 1);
    row[`${channel}_state`] = 'SENDING';
    return { lease_owner:`route-test-${channel}`, lease_token:deliveryStates.get(key) };
  };

  let engineContext = {
    direction:'Bullish', entry:100, sl:98, tp1:104, tp2:108,
    score:{ total:18, breakdown:{} }, grade:'A', entryModel:'OB_RETEST', setupCategory:'OB_RETEST',
    reactionConfirmed:true, reactionEvent:{ status:'REACTION_CONFIRMED', candleTime:1_700_000_000 + 79*3600 },
    activeZone:{ id:'ZONE-ROUTE-ORIGIN-1', type:'BULLISH_REACTION', direction:'Bullish', originTime:1_700_000_000 + 60*3600, low:99, high:101, status:'REJECTED' },
    marketRegime:{ regime:'BULLISH_CONTINUATION' }, continuationContext:{}, triggerEvidence:{ candleTime:1_700_000_000 + 79*3600, type:'BULLISH_REJECTION' },
    triggerConfirmed:true, orderBlocks:[], fvgs:[], liquidity:{}, structure:{}, displacement:{ isDisplacement:true },
    marketLocations:{ reactionZones:[] }, reason:'Test deterministic Engine candidate', candidateModels:[], rejectionDiagnostics:null,
  };
  const htfContext = { direction:'Bullish', marketRegime:{ directionalBias:'BULLISH', regime:'BULLISH_CONTINUATION' }, trend:'Bullish' };

  const modules = [
    ['../services/marketData.js', { getCandles:async()=>candles, normalizeSymbol:value=>String(value).toUpperCase() }],
    ['../services/cache.js', { getCached:()=>null, setCached:()=>true }],
    ['../engine/index.js', { runSMCEngine:(_rows,_symbol,_bias,tf)=>tf==='1H'?engineContext:htfContext }],
    ['../engine/zones.js', { calcATR:()=>1 }],
    ['../engine/publicationQualification.js', { hasAllowedIndependentTrigger:()=>true, qualifyGeminiPublication:()=>({ pass:true, levels:{ entry:100, sl:98, tp1:104, tp2:108, rr:2 } }) }],
    ['../engine/structure.js', { getEMAAlignment:()=>({ emaAligned:true }), getSession:()=>({ sessionAligned:true }) }],
    ['../services/gemini.js', { interpretWithGemini:async()=>({ validatedStatus:'CONFIRMED', side:'BUY', direction:'BUY', activeZone:{ ...engineContext.activeZone, status:'REJECTED' }, reactionConfirmed:true, setupCategory:'OB_RETEST', entryModel:'OB_RETEST', triggerEvidence:engineContext.triggerEvidence, reactionEvent:engineContext.reactionEvent, triggerConfirmed:true, orderBlocks:[{id:'OB-1'}], alertType:'BUY SIGNAL', alertReason:'Test confirmation', aiExplanation:'Independent Gemini confirmation', geminiSR:[], score20:18 }) }],
    ['../services/history.js', { addTrade:async value=>{ deliveries.history.push(value); return true; }, getTradesToday:async()=>[], getTradesForZone:async()=>[] }],
    ['../services/settings.js', { getSettings:async()=>({ geminiEnabled:true, maxTradesPerDay:2, minRR:2, minScore:15, mode:'paper' }) }],
    ['../services/telegram.js', { decimalsFor:()=>2, fmt:(_symbol,value)=>String(value), sendTradeAlert:async signal=>{ deliveries.telegram.push(signal); if (failNextTelegram) { failNextTelegram=false; return false; } return true; } }],
    ['../services/alerts.js', { calcProbability:()=>0.8, buildEntryZone:()=>({}) }],
    ['../engine/priceAction.js', { analyzePriceAction:()=>({ fvg:null, orderBlock:null, structure:null, displacement:null, sweepReversal:null }) }],
    ['../engine/reactionZone.js', { runReactionZoneEngine:()=>null }],
    ['../engine/regime.js', { runRegimeEngine:()=>({ regime:'BULLISH_CONTINUATION' }) }],
    ['../engine/breakout.js', { runBreakoutEngine:()=>null }],
    ['../engine/srLevels.js', { buildStaticSR:()=>({ weekly:[], daily:[], h4:[], h1:[] }) }],
    ['../engine/institutionalReactionZones.js', { detectInstitutional4HReactionZones:()=>({ zones:[], diagnostics:{} }) }],
    ['../services/priceWS.js', { getLatestPrice:()=>({ price:100, time:Date.now() }) }],
    ['../services/evaluations.js', { recordSystemEvaluation:async()=>true }],
    ['../services/persist.js', {
      stableOpportunityId, claimSignalPublication:claim, updateSignalPublication:update,
      claimSignalDelivery:claimDelivery, claimPublicationRecovery:async id=>({ lease_owner:'route-test-recovery', lease_token:99 }), loadRecoverablePublications:async()=>[],
      saveStaticSR:async()=>true, saveZoneSnapshot:async()=>true, saveZoneRegistry:async(_symbol,payload)=>payload.categories,
      loadZoneRegistry:async()=>null, loadStaticSR:async()=>null, loadZoneSnapshot:async()=>null,
      saveScanner:async()=>true, loadScanner:async()=>null,
    }],
  ];

  for (const [specifier, exports] of modules) {
    const resolved = new URL(specifier, import.meta.url).href;
    mock.module(resolved, { exports });
  }

  const oldBroadcast = globalThis.__broadcastAlert;
  globalThis.__broadcastAlert = async signal => { deliveries.website.push(signal); return true; };
  t.after(() => {
    if (oldBroadcast === undefined) delete globalThis.__broadcastAlert;
    else globalThis.__broadcastAlert = oldBroadcast;
    mock.restoreAll();
  });

  const { default: analysisRouter } = await import(`./analysis.js?route-integration=${Date.now()}`);
  const app = express();
  app.use(express.json());
  app.use('/analysis', analysisRouter);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/analysis/XAUUSD?tf=1H`;
    const request = async () => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      return response.json();
    };

    // A. Engine and Gemini independently identify the same structural opportunity.
    const body = await request();
    assert.equal(body.engineSignal?.status, 'CONFIRMED');
    assert.equal(body.status, 'CONFIRMED');
    assert.equal(claimed.size, 1, 'only Gemini should create a publication claim');
    assert.equal([...publicationRows.values()][0].signal_origin, 'GEMINI', 'Engine-originated trades must never enter publication');
    assert.equal(deliveries.website.length, 1, 'only one confirmed website alert may be dispatched');
    assert.equal(deliveries.telegram.length, 1, 'only one Telegram notification may be sent');
    assert.equal(deliveries.history.length, 1, 'trade history must be written once for the shared opportunity');

    // B. A genuinely different Gemini setup/trigger is independently publishable.
    engineContext = { ...engineContext,
      activeZone:{ ...engineContext.activeZone, id:'ZONE-ROUTE-ORIGIN-2', originTime:1_700_000_000 + 61*3600 },
      triggerEvidence:{ candleTime:1_700_000_000 + 80*3600, type:'BULLISH_REJECTION' },
      reactionEvent:{ status:'REACTION_CONFIRMED', candleTime:1_700_000_000 + 80*3600 },
    };
    const second = await request();
    assert.equal(second.status, 'CONFIRMED');
    assert.equal(claimed.size, 2, 'a different structural opportunity must receive an independent claim');
    assert.equal(deliveries.website.length, 2);
    assert.equal(deliveries.telegram.length, 2);
    assert.equal(deliveries.history.length, 2);

    // C. Missing durable persistence fails closed for a third opportunity.
    engineContext = { ...engineContext,
      activeZone:{ ...engineContext.activeZone, id:'ZONE-ROUTE-ORIGIN-3', originTime:1_700_000_000 + 62*3600 },
      triggerEvidence:{ candleTime:1_700_000_000 + 81*3600, type:'BULLISH_REJECTION' },
      reactionEvent:{ status:'REACTION_CONFIRMED', candleTime:1_700_000_000 + 81*3600 },
    };
    persistenceAvailable = false;
    await request();
    assert.equal(claimed.size, 2, 'unavailable durable persistence must not create a publication claim');
    assert.equal(deliveries.website.length, 2, 'no website trade alert without a durable claim');
    assert.equal(deliveries.telegram.length, 2, 'no Telegram trade alert without a durable claim');
    persistenceAvailable = true;

    // D. A failed Telegram delivery is persisted and retried without repeating website/history.
    engineContext = { ...engineContext,
      activeZone:{ ...engineContext.activeZone, id:'ZONE-ROUTE-ORIGIN-4', originTime:1_700_000_000 + 63*3600 },
      triggerEvidence:{ candleTime:1_700_000_000 + 82*3600, type:'BULLISH_REJECTION' },
      reactionEvent:{ status:'REACTION_CONFIRMED', candleTime:1_700_000_000 + 82*3600 },
    };
    failNextTelegram = true;
    await request();
    const failedRow = [...publicationRows.values()].find(row => row.signal_id?.includes('ZONE-ROUTE-ORIGIN-4') || row.payload?.activeZone?.id === 'ZONE-ROUTE-ORIGIN-4');
    assert.ok(failedRow, 'failed-delivery opportunity should be durably represented');
    assert.equal(failedRow.telegram_state, 'FAILED');
    assert.equal(failedRow.website_state, 'DISPATCHED');
    const websiteCountBeforeRecovery = deliveries.website.length;
    const historyCountBeforeRecovery = deliveries.history.length;
    const recovery = await retryFailedDeliveries([failedRow], {
      sendTelegram:async signal=>{ deliveries.telegram.push(signal); return true; },
      broadcast:async signal=>{ deliveries.website.push(signal); return true; },
      updatePublication:update, claimDeliveryAttempt:claimDelivery,
      claimPublicationRecovery:async()=>({ lease_owner:'route-test-recovery', lease_token:99 }),
      recordTrade:async signal=>{ deliveries.history.push(signal); },
      logger:{ warn(){}, error(){} },
    });
    assert.equal(recovery.length, 1);
    assert.equal(failedRow.telegram_state, 'DELIVERED');
    assert.equal(failedRow.website_state, 'DISPATCHED');
    assert.equal(deliveries.website.length, websiteCountBeforeRecovery, 'successful website delivery must not be repeated');
    assert.equal(deliveries.history.length, historyCountBeforeRecovery, 'recorded history must not be duplicated');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
