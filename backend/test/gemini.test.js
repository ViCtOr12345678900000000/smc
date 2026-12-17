import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseWithGemini, geminiConfigurationStatus } from '../src/services/geminiIntelligence.js';

const valid = {
 status:'ANALYSED', instrument:'XAUUSD', timeframe_context:'4H/1H/15M', market_read:'Mixed structure.',
 bullish_thesis:{case:'Potential bullish case',supporting_evidence:[],weaknesses:[]},
 bearish_thesis:{case:'Potential bearish case',supporting_evidence:[],weaknesses:[]},
 counter_thesis:{challenges_proposed_direction:'No proposed direction supplied.',contradictory_evidence:[]},
 reaction_zones_review:{bullish:'Not established',bearish:'Not established',limitations:[]},
 missing_information:[], invalidation_conditions:[], analyst_conclusion:'No trade conclusion.', not_a_trade_authorization:true
};

test('Gemini returns explicit not-configured status without a key', async () => {
 const result = await analyseWithGemini({instrument:'XAUUSD'}, {apiKey:''});
 assert.equal(result.status, 'NOT_CONFIGURED');
 assert.equal(result.ok, false);
});

test('Gemini parses structured response and marks it non-authorizing', async () => {
 const fetchImpl = async () => ({ ok:true, json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(valid)}]}}],usageMetadata:{totalTokenCount:10}}) });
 const result = await analyseWithGemini({instrument:'XAUUSD', evidence:[]}, {apiKey:'test-key', fetchImpl});
 assert.equal(result.ok, true);
 assert.equal(result.analysis.not_a_trade_authorization, true);
});

test('Gemini rejects incomplete structured response', async () => {
 const fetchImpl = async () => ({ ok:true, json:async()=>({candidates:[{content:{parts:[{text:'{"status":"ANALYSED"}'}]}}]}) });
 const result = await analyseWithGemini({instrument:'XAUUSD'}, {apiKey:'test-key', fetchImpl});
 assert.equal(result.ok, false);
 assert.equal(result.status, 'INVALID_RESPONSE');
});

test('configuration status never exposes API key', () => {
 const status = geminiConfigurationStatus();
 assert.equal('apiKey' in status, false);
 assert.equal(status.probabilityAuthority, false);
});

test('Gemini evidence audit accepts only references present in supplied evidence register', async () => {
 const cited = structuredClone(valid);
 cited.bullish_thesis.supporting_evidence = [{claim:'A supplied structural event supports the case.',evidence_refs:['ev-1']}];
 const fetchImpl = async () => ({ ok:true, json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(cited)}]}}]}) });
 const result = await analyseWithGemini({instrument:'XAUUSD',evidence:[{id:'ev-1',type:'BOS',direction:'BULLISH'}]}, {apiKey:'test-key',fetchImpl});
 assert.equal(result.ok,true);
 assert.equal(result.analysis.evidence_integrity.assessment,'SUPPORTED');
 assert.deepEqual(result.analysis.evidence_integrity.unresolved_evidence_refs,[]);
});

test('Gemini flags fabricated or unknown evidence references as a conflict', async () => {
 const cited = structuredClone(valid);
 cited.counter_thesis.contradictory_evidence = [{claim:'Unsupported claim.',evidence_refs:['made-up-id']}];
 const fetchImpl = async () => ({ ok:true, json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(cited)}]}}]}) });
 const result = await analyseWithGemini({instrument:'XAUUSD',evidence:[{id:'ev-1',type:'BOS'}]}, {apiKey:'test-key',fetchImpl});
 assert.equal(result.ok,true);
 assert.equal(result.analysis.status,'CONFLICT');
 assert.equal(result.analysis.evidence_integrity.assessment,'UNSUPPORTED');
 assert.deepEqual(result.analysis.evidence_integrity.unresolved_evidence_refs,['made-up-id']);
});

test('Gemini configuration exposes independent review role but no probability or authorization authority', () => {
 const status = geminiConfigurationStatus();
 assert.equal(status.evidenceReferenceAudit,true);
 assert.equal(status.independentCounterThesis,true);
 assert.equal(status.probabilityAuthority,false);
 assert.equal(status.tradeAuthorization,false);
});

test('Gemini request includes supplied chart image as multimodal inline data', async () => {
 let captured;
 const fetchImpl = async (_url, options) => { captured = JSON.parse(options.body); return { ok:true, json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(valid)}]}}]}) }; };
 const result = await analyseWithGemini({instrument:'XAUUSD', evidence:[], chartImageBase64:Buffer.from('chart-image').toString('base64'), chartMimeType:'image/png'}, {apiKey:'test-key', fetchImpl});
 assert.equal(result.ok,true);
 const parts = captured.contents[0].parts;
 assert.equal(parts[1].inlineData.mimeType,'image/png');
 assert.equal(parts[1].inlineData.data,Buffer.from('chart-image').toString('base64'));
 assert.match(parts[0].text,/visualChartAttached/);
});

test('Gemini rejects malformed or oversized chart image payloads', async () => {
 await assert.rejects(() => analyseWithGemini({instrument:'XAUUSD',chartImageBase64:'not valid!'}, {apiKey:'test-key',fetchImpl:async()=>{throw new Error('should not fetch')}}), /INVALID_OR_OVERSIZED_CHART_IMAGE/);
});
