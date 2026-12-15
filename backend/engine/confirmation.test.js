import test from 'node:test';
import assert from 'node:assert/strict';
import { determineStatus } from './confirmation.js';

const base = { inZone: true, rejection: true, score: { total: 18, grade: 'A+' }, entryModel: 'SR_REJECTION', direction: 'Bearish' };

test('Engine confirmation cannot pass when RR geometry is missing', () => {
  const result = determineStatus(base);
  assert.equal(result.status, 'TESTING');
  assert.ok(result.missing.some(item => item.includes('Risk/reward unavailable')));
});

test('Engine confirmation rejects RR below 2R', () => {
  const result = determineStatus({ ...base, rr: 1.99 });
  assert.equal(result.status, 'TESTING');
  assert.ok(result.missing.some(item => item.includes('< 2R')));
});

test('Engine confirmation passes when every mandatory gate including RR is satisfied', () => {
  const result = determineStatus({ ...base, rr: 2 });
  assert.equal(result.status, 'CONFIRMED');
  assert.deepEqual(result.missing, []);
});

test('Engine confirmation uses the same 15/20 release threshold as scoring and route publication', () => {
  const below = determineStatus({ ...base, score: { total: 14, grade: 'B' }, rr: 2 });
  assert.equal(below.status, 'TESTING');
  assert.ok(below.missing.some(item => item.includes('14/20 < 15')));
  const at = determineStatus({ ...base, score: { total: 15, grade: 'A' }, rr: 2 });
  assert.equal(at.status, 'CONFIRMED');
});
