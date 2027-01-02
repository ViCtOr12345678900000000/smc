import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopeOpportunityToEntry } from './opportunityScope.js';

const BASE = 'OPP-' + 'a'.repeat(32);

test('same zone, different entry gives a different publication id', () => {
  const first = scopeOpportunityToEntry(BASE, 1531.21);
  const second = scopeOpportunityToEntry(BASE, 1535.12);
  assert.notEqual(first, second);
});

test('same entry is stable, so repeated confirmations still deduplicate', () => {
  assert.equal(scopeOpportunityToEntry(BASE, 1531.21), scopeOpportunityToEntry(BASE, 1531.21));
});

test('result is a canonical OPP- fingerprint that persist.js will accept', () => {
  assert.match(scopeOpportunityToEntry(BASE, 1531.21), /^OPP-[a-f0-9]{32}$/);
});

test('missing or invalid entry leaves the original id unchanged', () => {
  assert.equal(scopeOpportunityToEntry(BASE, null), BASE);
  assert.equal(scopeOpportunityToEntry(BASE, 0), BASE);
});

test('rejects a malformed base id', () => {
  assert.throws(() => scopeOpportunityToEntry('not-an-id', 1531.21), /canonical/);
});
