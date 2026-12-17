import test from 'node:test';
import assert from 'node:assert/strict';
import { determineStatus } from './confirmation.js';
const base = { inZone:true, rejection:true, score:{total:90,grade:'A+'}, entryModel:'SR_REJECTION', direction:'Bearish' };
test('Engine confirmation cannot pass when RR geometry is missing', () => { const r=determineStatus(base); assert.equal(r.status,'TESTING'); assert.ok(r.missing.some(x=>x.includes('Risk/reward unavailable'))); });
test('Engine confirmation accepts any RR strictly above 1R', () => { for (const rr of [1.01,1.5,1.7,2]) assert.equal(determineStatus({...base,rr}).status,'CONFIRMED'); });
test('Engine confirmation rejects 1R and below', () => { for (const rr of [1,0.99,0.5]) { const r=determineStatus({...base,rr}); assert.equal(r.status,'TESTING'); assert.ok(r.missing.some(x=>x.includes('> 1R'))); } });
test('Engine confirmation uses the 75/100 release threshold', () => { const below=determineStatus({...base,score:{total:74,grade:'B'},rr:1.5}); assert.equal(below.status,'TESTING'); assert.ok(below.missing.some(x=>x.includes('74/100 < 75'))); assert.equal(determineStatus({...base,score:{total:75,grade:'A'},rr:1.5}).status,'CONFIRMED'); });
