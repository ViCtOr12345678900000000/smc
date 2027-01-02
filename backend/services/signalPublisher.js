import { createHash } from 'node:crypto';
import { stableOpportunityId } from './persist.js';
import { scopeOpportunityToEntry } from './opportunityScope.js';

// Deterministic fallback when a confirmed signal lacks zone/trigger timestamps.
// Same Gemini signal id always yields the same canonical OPP- fingerprint, so dedupe still holds across restarts.
function fallbackOpportunityId(signal) {
  return `OPP-${createHash('sha256').update(String(signal.id)).digest('hex').slice(0, 32)}`;
}

async function writeState(updatePublication, opportunityId, patch, lease = null, leaseKind = 'publication') {
  if (typeof updatePublication !== 'function') throw new Error('Durable publication state updater is unavailable');
  const result = await updatePublication(opportunityId, patch, lease, leaseKind);
  if (result === false) throw new Error('Publication state update was rejected (missing row or stale fencing token)');
  return true;
}

async function deliverChannel({ channel, signal, deliver, updatePublication, claimDeliveryAttempt, logger, opportunityId }) {
  if (typeof deliver !== 'function') return { state: 'FAILED', error: `${channel} delivery handler is unavailable` };
  let deliveryLease = null;
  try {
    if (typeof claimDeliveryAttempt === 'function') {
      const acquired = await claimDeliveryAttempt(opportunityId, channel);
      if (!acquired) return { state: 'ALREADY_CLAIMED', error: null };
      if (typeof acquired === 'object') deliveryLease = acquired;
    }
    // Delivery must not depend on the publication-state database being available.
    const result = await deliver(signal, { idempotencyKey: opportunityId, opportunityId });
    if (result === false) throw new Error(`${channel} delivery returned false`);
    const state = channel === 'website' ? 'DISPATCHED' : 'DELIVERED';
    try { await writeState(updatePublication, opportunityId, { [`${channel}_state`]: state, last_error: null }, deliveryLease, channel); }
    catch (stateError) { logger.error?.(`[PUBLICATION STATE] ${channel} succeeded but state could not be persisted: ${stateError.message}`); }
    return { state, error: null };
  } catch (error) {
    logger.warn?.(`[PUBLICATION ${channel.toUpperCase()}] ${error.message}`);
    try { await writeState(updatePublication, opportunityId, { [`${channel}_state`]: 'FAILED', last_error: `${channel}: ${error.message}` }, deliveryLease, channel); }
    catch (stateError) { logger.error?.(`[PUBLICATION STATE] Could not persist ${channel} failure: ${stateError.message}`); }
    return { state: 'FAILED', error: error.message };
  }
}

async function deliverOutstanding(signal, opportunityId, deps, publicationLease = null, priorStates = {}) {
  const { sendTelegram, broadcast, updatePublication, claimDeliveryAttempt, logger = console } = deps;
  const publishedSignal = { ...signal, id: opportunityId, opportunityId, publicationId: opportunityId, status: 'CONFIRMED', validatedStatus: 'CONFIRMED', _trustedConfirmedPublication: true };
  const websiteSignal = { ...publishedSignal, type: 'alert', newStatus: 'CONFIRMED', prevStatus: 'FIRST_SEEN', time: Date.now() };
  const terminal = value => ['DELIVERED','DISPATCHED'].includes(String(value || '').toUpperCase());
  const [telegram, website] = await Promise.all([
    terminal(priorStates.telegram_state) ? { state: String(priorStates.telegram_state).toUpperCase(), error: null } :
      deliverChannel({ channel: 'telegram', signal: publishedSignal, deliver: sendTelegram, updatePublication, claimDeliveryAttempt, logger, opportunityId }),
    terminal(priorStates.website_state) ? { state: String(priorStates.website_state).toUpperCase(), error: null } :
      deliverChannel({ channel: 'website', signal: websiteSignal, deliver: broadcast, updatePublication, claimDeliveryAttempt, logger, opportunityId }),
  ]);
  const complete = ['DELIVERED', 'DISPATCHED', 'ALREADY_CLAIMED'].includes(telegram.state) && ['DELIVERED', 'DISPATCHED', 'ALREADY_CLAIMED'].includes(website.state);
  // ALREADY_CLAIMED means another live worker owns the delivery; do not mark complete.
  const safelyComplete = complete && telegram.state !== 'ALREADY_CLAIMED' && website.state !== 'ALREADY_CLAIMED';
  try {
    await writeState(updatePublication, opportunityId, {
      publication_state: safelyComplete && String(priorStates.history_state || 'RECORDED').toUpperCase() === 'RECORDED'
        ? 'DELIVERY_COMPLETE'
        : (safelyComplete ? 'HISTORY_FAILED' : 'DELIVERY_PENDING'),
      ...(safelyComplete && String(priorStates.history_state || 'RECORDED').toUpperCase() === 'RECORDED' ? { delivered_at: new Date().toISOString() } : {}),
    }, publicationLease);
  } catch (error) { logger.error?.(`[PUBLICATION STATE] ${error.message}`); }
  return { telegram, website };
}

export async function publishQualifiedSignal(signal, {
  origin = signal?.signalOrigin || signal?.system || 'UNKNOWN',
  claimPublication, updatePublication, claimDeliveryAttempt, recordTrade,
  sendTelegram, broadcast, logger = console, forceHistory = false,
} = {}) {
  if (!signal?.id || typeof recordTrade !== 'function') return false;
  const normalizedOrigin = String(origin || 'UNKNOWN').toUpperCase();
  const signalOrigin = String(signal.signalOrigin || '').toUpperCase();
  const signalSystem = String(signal.system || '').toUpperCase();
  if (normalizedOrigin !== 'GEMINI' || signalOrigin !== 'GEMINI' || (signalSystem && signalSystem !== 'GEMINI')) {
    logger.warn?.(`[${normalizedOrigin} PUBLICATION] Suppressed: only Gemini-originated signals may be published`);
    return false;
  }
  let opportunityId;
  try { opportunityId = stableOpportunityId(signal); }
  catch (error) {
    // Never drop a confirmed setup because its zone lacks a timestamp; use the stable signal-id fingerprint instead.
    opportunityId = fallbackOpportunityId(signal);
    logger.warn?.(`[${normalizedOrigin} DEDUPE] ${error.message}; using signal-id fingerprint ${opportunityId}`);
  }
  // Scope by entry so a new confirmed entry inside an already-published zone is not dropped as a duplicate.
  opportunityId = scopeOpportunityToEntry(opportunityId, signal.entry);
  let publicationLease;
  let publicationClaimed = false;
  if (typeof claimPublication === 'function') {
    try {
      const claimed = await claimPublication(normalizedOrigin, signal.id, signal, opportunityId);
      if (!claimed) return false; // A confirmed durable duplicate is intentionally not sent twice.
      publicationClaimed = true;
      if (typeof claimed === 'object') publicationLease = claimed;
    } catch (error) {
      logger.error?.(`[${normalizedOrigin} DEDUPE] ${error.message}; continuing with confirmed history and delivery`);
    }
  }

  const historySignal = { ...signal, id: opportunityId, opportunityId };
  let historyRecorded = false;
  try {
    await recordTrade(historySignal, { force: true, ...(forceHistory ? { sourceForce: true } : {}) });
    historyRecorded = true;
    await writeState(updatePublication, opportunityId, { history_state: 'RECORDED', publication_state: 'PUBLISHED', published_at: new Date().toISOString(), last_error: null }, publicationLease);
  } catch (error) {
    // History persistence must not suppress external delivery of an already-confirmed Gemini setup.
    // Keep the history state recoverable, but continue to Telegram and the website independently.
    logger.error?.(`[${normalizedOrigin} HISTORY] ${error.message}`);
    try {
      await writeState(updatePublication, opportunityId, {
        history_state: historyRecorded ? 'RECORDED' : 'HISTORY_FAILED',
        publication_state: historyRecorded ? 'PUBLISHED' : 'HISTORY_FAILED',
        ...(historyRecorded ? { published_at: new Date().toISOString() } : {}),
        last_error: `history: ${error.message}`,
      }, publicationLease);
    } catch (stateError) { logger.error?.(`[PUBLICATION STATE] ${stateError.message}`); }
  }
  // A failed/duplicate durable claim must not suppress an already-confirmed Gemini trade.
  // Only use delivery leases when this invocation owns the publication claim.
  await deliverOutstanding(signal, opportunityId, { sendTelegram, broadcast, updatePublication, claimDeliveryAttempt: publicationClaimed ? claimDeliveryAttempt : undefined, logger }, publicationLease, { history_state: historyRecorded ? 'RECORDED' : 'HISTORY_FAILED' });
  return true;
}

/** Recover claimed/history-failed publications and independently retry channel delivery. */
export async function retryFailedDeliveries(rows = [], {
  sendTelegram, broadcast, updatePublication, claimDeliveryAttempt,
  claimPublicationRecovery, recordTrade, logger = console,
} = {}) {
  const outcomes = [];
  for (const row of rows) {
    const opportunityId = row.opportunity_id;
    if (!opportunityId || !row.payload) continue;
    const recoveredOrigin = String(row.payload.signalOrigin || row.payload.system || '').toUpperCase();
    const storedOrigin = String(row.signal_origin || row.signalOrigin || '').toUpperCase();
    if (recoveredOrigin !== 'GEMINI' || (storedOrigin && storedOrigin !== 'GEMINI')) {
      logger.warn?.(`[PUBLICATION RECOVERY] Suppressed legacy ${recoveredOrigin || 'UNKNOWN'} publication ${opportunityId}; Gemini-only policy`);
      continue;
    }
    let recovered = row;
    let publicationLease = null;
    if (typeof claimPublicationRecovery === 'function') {
      try {
        const acquired = await claimPublicationRecovery(opportunityId);
        if (!acquired) continue;
        recovered = { ...row, ...acquired };
        publicationLease = acquired;
      } catch (error) { logger.error?.(`[PUBLICATION RECOVERY] ${opportunityId}: ${error.message}`); continue; }
    }
    const signal = { ...recovered.payload, id: opportunityId, opportunityId, publicationId: opportunityId };
    const state = String(recovered.publication_state || '').toUpperCase();
    if (String(recovered.history_state || '').toUpperCase() !== 'RECORDED') {
      try {
        if (typeof recordTrade !== 'function') throw new Error('Trade-history recovery handler is unavailable');
        await recordTrade(signal, { force: true });
        await writeState(updatePublication, opportunityId, { history_state: 'RECORDED', publication_state: 'PUBLISHED', published_at: recovered.published_at || new Date().toISOString(), last_error: null }, publicationLease);
        recovered.history_state = 'RECORDED';
      } catch (error) {
        logger.error?.(`[PUBLICATION HISTORY RECOVERY] ${opportunityId}: ${error.message}`);
        try { await writeState(updatePublication, opportunityId, { history_state: 'HISTORY_FAILED', publication_state: 'HISTORY_FAILED', last_error: `history recovery: ${error.message}` }, publicationLease); } catch {}
        outcomes.push({ opportunityId, history: 'FAILED', error: error.message });
        // History recovery failure is independent; still retry Telegram and website below.
      }
    } else if (!['PUBLISHED','DELIVERY_PENDING','DELIVERY_COMPLETE'].includes(state)) {
      await writeState(updatePublication, opportunityId, { publication_state: 'PUBLISHED', published_at: recovered.published_at || new Date().toISOString() }, publicationLease);
    }
    const delivery = await deliverOutstanding(signal, opportunityId, { sendTelegram, broadcast, updatePublication, claimDeliveryAttempt, logger }, publicationLease, recovered);
    outcomes.push({ opportunityId, ...delivery });
  }
  return outcomes;
}
