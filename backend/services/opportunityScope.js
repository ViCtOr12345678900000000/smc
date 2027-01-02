import { createHash } from 'node:crypto';

// The structural fingerprint (symbol, timeframe, side, setup, zone, trigger) does not include the entry price.
// Two confirmed entries inside the same zone therefore collapsed into one publication, so the second was never
// alerted or journalled. Scoping the fingerprint by entry keeps repeats of the same entry deduplicated while a new
// entry in the same zone is published and recorded. Existing fingerprints are left untouched.
export function scopeOpportunityToEntry(opportunityId, entry) {
  if (!/^OPP-[a-f0-9]{32}$/i.test(String(opportunityId || ''))) {
    throw new Error('Opportunity id must be a canonical OPP- fingerprint');
  }
  const e = Number(entry);
  if (!Number.isFinite(e) || e <= 0) return opportunityId;
  const digest = createHash('sha256').update(`${opportunityId}:entry:${e.toFixed(6)}`).digest('hex').slice(0, 32);
  return `OPP-${digest}`;
}
