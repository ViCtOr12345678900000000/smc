import test from 'node:test';
import assert from 'node:assert/strict';

test('durable publication claim uses atomic cross-origin opportunity unique-key insert', async () => {
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const oldFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-service-role-key';
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url:String(url), options});
    return new Response(JSON.stringify(calls.length === 1 ? [{signal_id:'one',lease_owner:'worker-1',lease_token:1}] : []), {status:201,headers:{'Content-Type':'application/json'}});
  };
  try {
    const module = await import(`./persist.js?durable-claim-test=${Date.now()}`);
    assert.equal(module.getPersistenceStatus().mode, 'SUPABASE_CONFIGURED_UNVERIFIED');
    const opportunity = {symbol:'XAUUSD',tf:'1H',entryTf:'1H',side:'BUY',entry:200,sl:198,tp1:204,setupCategory:'OB_RETEST',activeZone:{id:'ZONE-DURABLE-1',originTime:'2026-12-19T10:00:00Z',low:199,high:201,type:'ORDER_BLOCK'}};
    assert.equal(typeof await module.claimSignalPublication('ENGINE','signal-1',opportunity), 'object');
    assert.equal(await module.claimSignalPublication('GEMINI','different-source-id',opportunity), false);
    assert.equal(module.getPersistenceStatus().mode, 'PUBLICATION_PERSISTENCE_OPERATIONAL');
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /smc_signal_publications/);
    assert.match(calls[0].url, /on_conflict=opportunity_id/);
    assert.match(calls[0].options.headers.Prefer, /resolution=ignore-duplicates/);
    const body = JSON.parse(calls[0].options.body);
    assert.ok(body.opportunity_id);
    assert.equal(body.publication_state, 'CLAIMED');
    assert.equal(body.history_state, 'PENDING');
    assert.equal(body.lease_token, 1);
    assert.equal(body.telegram_state, 'PENDING');
    assert.equal(body.website_state, 'PENDING');
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = oldKey;
  }
});

test('durable delivery attempts are conditionally claimed so concurrent recovery workers cannot both send', async () => {
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const oldFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-service-role-key';
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url:String(url),options});
    const n = calls.length;
    const body = n === 1 ? [{opportunity_id:'OPP-test',lease_owner:'publication-worker',lease_token:1}] : n === 2 ? [{lease_owner:'delivery-worker',lease_token:1}] : [];
    return new Response(JSON.stringify(body), {status:200,headers:{'Content-Type':'application/json'}});
  };
  try {
    const module = await import(`./persist.js?delivery-lease-test=${Date.now()}`);
    const signal={symbol:'XAUUSD',tf:'1H',side:'BUY',setupCategory:'OB_RETEST',activeZone:{id:'ZONE-LEASE-1',originTime:'2026-12-19T10:00:00Z',low:199,high:201,type:'OB'}};
    assert.equal(typeof await module.claimSignalPublication('ENGINE','claim-1',signal), 'object');
    assert.equal(typeof await module.claimSignalDelivery('OPP-test','telegram'), 'object');
    assert.equal(await module.claimSignalDelivery('OPP-test','telegram'), false);
    const rpcCalls=calls.filter(x=>x.url.includes('/rpc/claim_smc_delivery'));
    assert.equal(rpcCalls.length,2);
    assert.equal(JSON.parse(rpcCalls[0].options.body).p_channel,'telegram');
  } finally {
    globalThis.fetch=oldFetch;
    if(oldUrl===undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL=oldUrl;
    if(oldKey===undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY=oldKey;
  }
});

test('Supabase connectivity does not imply publication schema availability', async () => {
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const oldFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://schema-check.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-service-role-key';
  globalThis.fetch = async url => {
    if (String(url).includes('/smc_kv?')) return new Response('[]', { status:200, headers:{'Content-Type':'application/json'} });
    return new Response('{"message":"relation smc_signal_publications does not exist"}', { status:404, headers:{'Content-Type':'application/json'} });
  };
  try {
    const module = await import(`./persist.js?schema-check=${Date.now()}`);
    const status = await module.verifyPersistenceConnection();
    assert.equal(status.connected, true);
    assert.equal(status.publicationSchemaVerified, false);
    assert.equal(status.durable, false);
    assert.equal(status.mode, 'SUPABASE_CONNECTED_PUBLICATION_SCHEMA_MISSING');
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = oldKey;
  }
});
