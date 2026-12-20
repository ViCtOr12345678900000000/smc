import { stableOpportunityId } from './persist.js';
import { isGeminiPublicationEligible } from '../engine/publicationQualification.js';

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
    } else {
      await writeState(updatePublication, opportunityId, { [`${channel}_state`]: 'SENDING' });
    }
    const result = await deliver(signal, { idempotencyKey: opportunityId, opportunityId });
    if (result === false) throw new Error(`${channel} delivery returned false`);
    const state = channel === 'website' ? 'DISPATCHED' : 'DELIVERED';
    await writeState(updatePublication, opportunityId, { [`${channel}_state`]: state, last_error: null }, deliveryLease, channel);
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
  const publishedSignal = { ...signal, id: opportunityId, opportunityId, publicationId: opportunityId };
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
      publication_state: safelyComplete ? 'DELIVERY_COMPLETE' : 'DELIVERY_PENDING',
      ...(safelyComplete ? { delivered_at: new Date().toISOString() } : {}),
    }, publicationLease);
  } catch (error) { logger.error?.(`[PUBLICATION STATE] ${error.message}`); }
  return { telegram, website };
}

export async function publishQualifiedSignal(signal, {
  origin = signal?.signalOrigin || signal?.system || 'UNKNOWN',
  claimPublication, updatePublication, claimDeliveryAttempt, recordTrade,
  sendTelegram, broadcast, logger = console, forceHistory = false, reserveCapacity, releaseCapacity,
} = {}) {
  if (!signal?.id || typeof claimPublication !== 'function' || typeof updatePublication !== 'function' || typeof recordTrade !== 'function') return false;
  const normalizedOrigin = String(origin || 'UNKNOWN').toUpperCase();
  // Snapshot the exact approved object before any await; callers cannot mutate
  // trade levels or evidence while publication is in flight.
  try { signal = structuredClone(signal); } catch { return false; }
  const freezeDeep = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) freezeDeep(child); } return value; };
  freezeDeep(signal);
  // Enforce the authority boundary at the shared publication choke point.
  if (normalizedOrigin !== 'GEMINI' || !isGeminiPublicationEligible(signal)) {
    logger.warn?.('[PUBLICATION] Rejected non-Gemini or unqualified signal');
    return false;
  }
  let opportunityId;
  try { opportunityId = stableOpportunityId(signal); }
  catch (error) { logger.error?.(`[${normalizedOrigin} DEDUPE] ${error.message}; signal suppressed`); return false; }
  const approval=signal.publicationApproval;
  if (typeof reserveCapacity !== 'function' || typeof releaseCapacity !== 'function' || !approval?.riskSnapshot || !approval?.riskLimits) {
    logger.warn?.('[PUBLICATION] Atomic risk reservation unavailable; publication suppressed'); return false;
  }
  let capacityReservation;
  try { capacityReservation=await reserveCapacity(opportunityId,approval.riskSnapshot,approval.riskLimits); }
  catch(error) { logger.warn?.(`[PUBLICATION] Atomic risk reservation failed closed: ${error.message}`); return false; }
  if (!capacityReservation) return false;
  if (!isGeminiPublicationEligible(signal)) { await releaseCapacity(capacityReservation.reservationId); return false; }
  let publicationLease;
  try {
    const claimed = await claimPublication(normalizedOrigin, signal.id, signal, opportunityId);
    if (!claimed) { await releaseCapacity(capacityReservation.reservationId); return false; }
    if (typeof claimed === 'object') publicationLease = claimed;
  } catch (error) {
    logger.error?.(`[${normalizedOrigin} DEDUPE] Publication claim failed; signal suppressed: ${error.message}`);
    try { await releaseCapacity(capacityReservation.reservationId); } catch {}
    return false;
  }

  if (!isGeminiPublicationEligible(signal)) {
    try { await releaseCapacity(capacityReservation.reservationId); } catch {}
    try { await writeState(updatePublication, opportunityId, { publication_state:'REJECTED', history_state:'REJECTED', last_error:'Gemini approval expired before history commit' }, publicationLease); } catch {}
    return false;
  }
  const historySignal = { ...signal, id: opportunityId, opportunityId };
  let historyRecorded=false;
  try {
    await recordTrade(historySignal, { force: true, ...(forceHistory ? { sourceForce: true } : {}) });
    historyRecorded=true;
    await writeState(updatePublication, opportunityId, { history_state: 'RECORDED', publication_state: 'PUBLISHED', published_at: new Date().toISOString(), last_error: null }, publicationLease);
    await releaseCapacity(capacityReservation.reservationId);
  } catch (error) {
    logger.error?.(`[${normalizedOrigin} HISTORY] ${error.message}`);
    if (!historyRecorded) { try { await releaseCapacity(capacityReservation.reservationId); } catch {} }
    try { await writeState(updatePublication, opportunityId, { history_state: 'HISTORY_FAILED', publication_state: 'HISTORY_FAILED', last_error: `history: ${error.message}` }, publicationLease); } catch (stateError) { logger.error?.(`[PUBLICATION STATE] ${stateError.message}`); }
    return true;
  }
  await deliverOutstanding(signal, opportunityId, { sendTelegram, broadcast, updatePublication, claimDeliveryAttempt, logger }, publicationLease);
  return true;
}

/** Recover claimed/history-failed publications and independently retry channel delivery. */
export async function retryFailedDeliveries(rows = [], {
  sendTelegram, broadcast, updatePublication, claimDeliveryAttempt,
  claimPublicationRecovery, recordTrade, reserveCapacity, reserveRecoveryCapacity, releaseCapacity, getRiskSnapshot, logger = console,
} = {}) {
  const outcomes = [];
  for (const row of rows) {
    const opportunityId = row.opportunity_id;
    if (!opportunityId || !row.payload) continue;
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
    let signal; try { signal = structuredClone({ ...recovered.payload, id: opportunityId, opportunityId, publicationId: opportunityId }); } catch { continue; }
    const freezeRecovery = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) freezeRecovery(child); } return value; };
    freezeRecovery(signal);
    // Never let legacy/Engine/unqualified rows enter history or external delivery.
    const persistedOrigin=String(recovered.signal_origin || recovered.origin || '').toUpperCase();
    if (persistedOrigin !== 'GEMINI' || !isGeminiPublicationEligible(signal)) {
      logger.warn?.(`[PUBLICATION RECOVERY] Rejected ineligible payload ${opportunityId}`);
      try { await writeState(updatePublication, opportunityId, { publication_state: 'REJECTED', history_state: 'REJECTED', telegram_state: 'REJECTED', website_state: 'REJECTED', last_error: 'Recovery rejected: not a qualified Gemini publication' }, publicationLease); } catch {}
      outcomes.push({ opportunityId, rejected: true, reason: 'INELIGIBLE_GEMINI_PUBLICATION' });
      continue;
    }
    const state = String(recovered.publication_state || '').toUpperCase();
    if (String(recovered.history_state || '').toUpperCase() !== 'RECORDED') {
      let recoveryReservation=null;
      let recoveryHistoryWritten=false;
      try {
        if (typeof recordTrade !== 'function') throw new Error('Trade-history recovery handler is unavailable');
        if (typeof reserveRecoveryCapacity !== 'function' || typeof releaseCapacity !== 'function' || typeof getRiskSnapshot !== 'function') throw new Error('Atomic recovery risk reservation is unavailable');
        const snapshot=await getRiskSnapshot();
        const alreadyInHistory=Array.isArray(snapshot?.trades) && snapshot.trades.some(t=>String(t.opportunityId||t.id||'')===String(opportunityId));
        const limits=signal.publicationApproval?.riskLimits;
        if (!limits) throw new Error('Original signed risk limits are missing');
        if (!alreadyInHistory) {
          recoveryReservation=await reserveRecoveryCapacity(opportunityId,snapshot,limits);
          if (!recoveryReservation) throw new Error('Recovery trade capacity reservation was denied');
          await recordTrade(signal, { force: true });
          recoveryHistoryWritten=true;
        }
        await writeState(updatePublication, opportunityId, { history_state: 'RECORDED', publication_state: 'PUBLISHED', published_at: recovered.published_at || new Date().toISOString(), last_error: null }, publicationLease);
        if (recoveryReservation?.reservationId) await releaseCapacity(recoveryReservation.reservationId);
        recovered.history_state = 'RECORDED';
      } catch (error) {
        if (recoveryReservation?.reservationId && !recoveryHistoryWritten) { try { await releaseCapacity(recoveryReservation.reservationId); } catch {} }
        logger.error?.(`[PUBLICATION HISTORY RECOVERY] ${opportunityId}: ${error.message}`);
        try { await writeState(updatePublication, opportunityId, { history_state: 'HISTORY_FAILED', publication_state: 'HISTORY_FAILED', last_error: `history recovery: ${error.message}` }, publicationLease); } catch {}
        outcomes.push({ opportunityId, history: 'FAILED', error: error.message });
        continue;
      }
    } else if (!['PUBLISHED','DELIVERY_PENDING','DELIVERY_COMPLETE'].includes(state)) {
      await writeState(updatePublication, opportunityId, { publication_state: 'PUBLISHED', published_at: recovered.published_at || new Date().toISOString() }, publicationLease);
    }
    const delivery = await deliverOutstanding(signal, opportunityId, { sendTelegram, broadcast, updatePublication, claimDeliveryAttempt, logger }, publicationLease, recovered);
    outcomes.push({ opportunityId, ...delivery });
  }
  return outcomes;
}
