import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSystemScore, identifyScoreSystem, selectSystemBreakdown } from './scoreSelection.js';
test('Engine and Gemini scores remain independent across positively-owned records',()=>{const engine={system:'ENGINE',engineScore20:6,score20:6};const gemini={system:'GEMINI',geminiScore20:17,score20:17};assert.equal(selectSystemScore(engine,'ENGINE'),6);assert.equal(selectSystemScore(engine,'GEMINI'),null);assert.equal(selectSystemScore(gemini,'GEMINI'),17);assert.equal(selectSystemScore(gemini,'ENGINE'),null);});
test('missing Gemini score never falls back to Engine score',()=>{assert.equal(selectSystemScore({engineScore20:15,score20:15,geminiScore20:null},'GEMINI'),null);});
test('genuine Gemini zero remains zero',()=>{assert.equal(selectSystemScore({system:'GEMINI',engineScore20:12,geminiScore20:0},'GEMINI'),0);});
test('Gemini score is selected from its explicit field only on Gemini-owned records',()=>{assert.equal(selectSystemScore({system:'GEMINI',score20:6,geminiScore20:14},'GEMINI'),14);});

test('individual analysis and scanner selections preserve 6 Engine versus 17 Gemini',()=>{const response={systems:{engine:{system:'ENGINE',score20:6},gemini:{system:'GEMINI',score20:17,geminiScore20:17}}};assert.equal(selectSystemScore(response.systems.engine,'ENGINE'),6);assert.equal(selectSystemScore(response.systems.gemini,'GEMINI'),17);});
test('15 Engine remains visible while missing Gemini stays unavailable',()=>{const response={systems:{engine:{system:'ENGINE',score20:15},gemini:{system:'GEMINI',score20:null,geminiScore20:null}}};assert.equal(selectSystemScore(response.systems.engine,'ENGINE'),15);assert.equal(selectSystemScore(response.systems.gemini,'GEMINI'),null);});
test('Gemini zero is distinct from unavailable beside Engine 12',()=>{const response={systems:{engine:{system:'ENGINE',score20:12},gemini:{system:'GEMINI',score20:0,geminiScore20:0}}};assert.equal(selectSystemScore(response.systems.engine,'ENGINE'),12);assert.equal(selectSystemScore(response.systems.gemini,'GEMINI'),0);});

test('detailed analysis Gemini record uses its system-local score20', () => {
  assert.equal(selectSystemScore({ system: 'GEMINI', signalOrigin: 'GEMINI', score20: 17 }, 'GEMINI'), 17);
});
test('detailed analysis Gemini score never falls back to top-level Engine score', () => {
  assert.equal(selectSystemScore({ system: 'GEMINI', signalOrigin: 'GEMINI', score20: null, engineScore20: 15 }, 'GEMINI'), null);
});
test('Engine and Gemini nested API records remain independent', () => {
  const response = { systems: {
    engine: { system: 'ENGINE', signalOrigin: 'ENGINE', score20: 6 },
    gemini: { system: 'GEMINI', signalOrigin: 'GEMINI', score20: 17 }
  }};
  assert.equal(selectSystemScore(response, 'ENGINE'), 6);
  assert.equal(selectSystemScore(response, 'GEMINI'), 17);
});
test('invalid and whitespace scores are unavailable, not zero', () => {
  assert.equal(selectSystemScore({ system: 'GEMINI', score20: '   ' }, 'GEMINI'), null);
  assert.equal(selectSystemScore({ system: 'GEMINI', score20: true }, 'GEMINI'), null);
  assert.equal(selectSystemScore({ system: 'GEMINI', score20: 'not-a-score' }, 'GEMINI'), null);
});
test('genuine system-local Gemini zero remains zero', () => {
  assert.equal(selectSystemScore({ system: 'GEMINI', score20: 0 }, 'GEMINI'), 0);
});

test('conflicting Engine and Gemini ownership markers make generic scores unavailable', () => {
  const ambiguous = { system: 'ENGINE', signalOrigin: 'GEMINI', score20: 17, engineScore20: 6, geminiScore20: 18 };
  assert.equal(selectSystemScore(ambiguous, 'ENGINE'), null);
  assert.equal(selectSystemScore(ambiguous, 'GEMINI'), null);
});

test('conflicting markers in any ownership field are rejected regardless of order or case', () => {
  const ambiguous = { system: ' gemini ', sourceSystem: 'engine', score20: 9 };
  assert.equal(selectSystemScore(ambiguous, 'ENGINE'), null);
  assert.equal(selectSystemScore(ambiguous, 'GEMINI'), null);
});

test('identifyScoreSystem does not assign an ambiguous record to its first marker', async () => {
  const { identifyScoreSystem } = await import('./scoreSelection.js');
  assert.equal(identifyScoreSystem({ system: 'ENGINE', origin: 'GEMINI' }), null);
});

test('a single consistent owner marker remains valid when repeated', async () => {
  const { identifyScoreSystem } = await import('./scoreSelection.js');
  const record = { system: 'gemini', signalOrigin: 'GEMINI', sourceSystem: 'gemini', score20: 0 };
  assert.equal(identifyScoreSystem(record), 'GEMINI');
  assert.equal(selectSystemScore(record, 'GEMINI'), 0);
  assert.equal(selectSystemScore(record, 'ENGINE'), null);
});

test('unknown ownership does not make a generic score either system score', () => {
  const record = { system: 'MODEL_OUTPUT', score20: 16 };
  assert.equal(identifyScoreSystem(record), null);
  assert.equal(selectSystemScore(record, 'GEMINI'), null);
  assert.equal(selectSystemScore(record, 'ENGINE'), null);
});

test('conflicting nested record cannot leak a score through aggregate selection', () => {
  const response = { systems: { gemini: { system: 'ENGINE', signalOrigin: 'GEMINI', score20: 19 } } };
  assert.equal(selectSystemScore(response, 'GEMINI'), null);
});


test('unowned and unknown generic scores are unavailable to both systems', () => {
  for (const record of [{ score20: 18 }, { system: 'UNKNOWN', score20: 18 }, { score: { total: 18 } }]) {
    assert.equal(selectSystemScore(record, 'ENGINE'), null);
    assert.equal(selectSystemScore(record, 'GEMINI'), null);
  }
});

test('the requested conflicting marker example is rejected by both systems', () => {
  const record = { system: 'ENGINE', signalOrigin: 'GEMINI', score20: 17 };
  assert.equal(selectSystemScore(record, 'ENGINE'), null);
  assert.equal(selectSystemScore(record, 'GEMINI'), null);
  assert.equal(identifyScoreSystem(record), null);
});

test('system-specific aliases cannot cross an explicitly-owned record boundary', () => {
  assert.equal(selectSystemScore({ system: 'ENGINE', geminiScore20: 19 }, 'GEMINI'), null);
  assert.equal(selectSystemScore({ system: 'GEMINI', engineScore20: 19 }, 'ENGINE'), null);
});

test('parent and nested ownership contradictions invalidate nested score selection', () => {
  const engineParent = { system: 'ENGINE', systems: { gemini: { system: 'GEMINI', score20: 19 } } };
  const geminiParent = { system: 'GEMINI', systems: { engine: { system: 'ENGINE', score20: 18 } } };
  assert.equal(selectSystemScore(engineParent, 'GEMINI'), null);
  assert.equal(selectSystemScore(geminiParent, 'ENGINE'), null);
});

test('aggregate records select independently-owned child records', () => {
  const aggregate = { systems: {
    engine: { system: 'ENGINE', score20: 16 },
    gemini: { system: 'GEMINI', score20: 0 }
  } };
  assert.equal(selectSystemScore(aggregate, 'ENGINE'), 16);
  assert.equal(selectSystemScore(aggregate, 'GEMINI'), 0);
});

test('source ownership participates in conflict detection', () => {
  const record = { system: 'ENGINE', source: 'GEMINI', score20: 17 };
  assert.equal(identifyScoreSystem(record), null);
  assert.equal(selectSystemScore(record, 'ENGINE'), null);
  assert.equal(selectSystemScore(record, 'GEMINI'), null);
});

test('breakdowns are only exposed for positively-owned matching systems', () => {
  const engine = { system: 'ENGINE', scoreBreakdown: { structure: 2 } };
  const gemini = { system: 'GEMINI', scoreBreakdown: { liquidity: 2 }, geminiScoreBreakdown: { structure: 1 } };
  assert.deepEqual(selectSystemBreakdown(engine, 'ENGINE'), engine.scoreBreakdown);
  assert.equal(selectSystemBreakdown(engine, 'GEMINI'), null);
  assert.deepEqual(selectSystemBreakdown(gemini, 'GEMINI'), gemini.geminiScoreBreakdown);
  assert.equal(selectSystemBreakdown({ system: 'GEMINI', scoreBreakdown: { structure: 2 } }, 'GEMINI'), null);
  assert.equal(selectSystemBreakdown({ scoreBreakdown: { structure: 2 } }, 'ENGINE'), null);
});
