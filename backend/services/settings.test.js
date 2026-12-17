import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSettings, DEFAULT_SETTINGS } from './settings.js';

test('settings migration removes legacy 2R/1.5R default floor and preserves strict >1R policy', () => {
  const migrated = cleanSettings({
    ...DEFAULT_SETTINGS,
    rrPolicyVersion: 1,
    minRR: 2,
    rulesFrozen: true,
    frozenRules: { minRR: 2, minScore: 15 },
  });
  assert.equal(migrated.minRR, 1);
  assert.equal(migrated.frozenRules.minRR, 1);
  assert.equal(migrated.rrPolicyVersion, 3);
});

test('legacy /20 Engine score settings migrate to canonical /100 while preserving the 15/20 equivalent threshold', () => {
  const migrated = cleanSettings({
    ...DEFAULT_SETTINGS,
    rulesFrozen: true,
    frozenRules: { minScore: 15, minRR: 1 },
    minScore: 15,
  });
  assert.equal(migrated.minScore100, 75);
  assert.equal(migrated.minScore, 75);
  assert.equal(migrated.frozenRules.minScore100, 75);
});

test('canonical /100 settings are not multiplied a second time', () => {
  const migrated = cleanSettings({ ...DEFAULT_SETTINGS, rulesFrozen:false, minScore100:75, minScore:75 });
  assert.equal(migrated.minScore100, 75);
});


test('legacy 12/20 default cannot silently lower the canonical 75/100 Engine release bar', () => {
  const migrated = cleanSettings({
    ...DEFAULT_SETTINGS,
    rulesFrozen:true,
    frozenRules:{ minScore:12, minRR:1.5 },
    minScore:12,
  });
  assert.equal(migrated.minScore100, 75);
  assert.equal(migrated.minScore, 75);
});


test('diagnostic mode is opt-in, persisted as a boolean, and defaults OFF', () => {
  assert.equal(cleanSettings({ ...DEFAULT_SETTINGS }).diagnosticMode, false);
  assert.equal(cleanSettings({ ...DEFAULT_SETTINGS, diagnosticMode: true }).diagnosticMode, true);
  assert.equal(cleanSettings({ ...DEFAULT_SETTINGS, diagnosticMode: 'yes' }).diagnosticMode, false);
});
