/** Telegram delivery adapter. Disabled safely when credentials are absent. */
export class TelegramNotificationService {
  constructor({ token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID, fetchImpl = globalThis.fetch, now = () => Date.now(), dedupeWindowMs = 24 * 60 * 60 * 1000 } = {}) {
    this.token = token; this.chatId = chatId; this.fetchImpl = fetchImpl; this.now = now; this.dedupeWindowMs = dedupeWindowMs;
    this.sent = new Map(); this.metrics = { attempted: 0, sent: 0, duplicates: 0, failed: 0, lastSentAt: null, lastError: null };
  }
  status() { return { configured: Boolean(this.token && this.chatId), enabled: Boolean(this.token && this.chatId), provider: 'TELEGRAM_BOT_API', metrics: { ...this.metrics }, dedupeEntries: this.sent.size }; }
  format(event) {
    if (event.type === 'TEST_ALERT') return 'PTI | TEST ALERT\nThis is a delivery test only. No trading setup or execution is implied.\nMode: SIGNAL-ONLY / PAPER EVALUATION\nBroker execution: DISABLED';
    if (event.type !== 'CONFIRMED_SETUP_AUTHORIZED') throw new Error('TELEGRAM_CONFIRMED_SETUP_ONLY');
    const label = String(event.type || 'SYSTEM_EVENT').replaceAll('_', ' ');
    const lines = [`PTI | ${label}`, `Instrument: ${event.symbol || 'N/A'}`, `Timeframe: ${event.timeframe || 'N/A'}`];
    if (event.opportunityId) lines.push(`Opportunity: ${event.opportunityId}`);
    if (event.state) lines.push(`State: ${event.state}`);
    if (event.direction) lines.push(`Direction: ${event.direction}`);
    if (event.strategy) lines.push(`Setup: ${event.strategy}`);
    if (event.evidenceStatus) lines.push(`Evidence: ${event.evidenceStatus}`);
    if (event.entry != null) lines.push(`Entry: ${event.entry}`);
    if (event.stopLoss != null) lines.push(`Stop loss: ${event.stopLoss}`);
    if (event.takeProfit != null) lines.push(`Take profit: ${event.takeProfit}`);
    if (event.rewardRiskRatio != null) lines.push(`R:R: ${event.rewardRiskRatio}`);
    const validatedProbability = event.probability?.probability ?? event.validatedProbability;
    if (validatedProbability != null) lines.push(`Validated probability: ${(validatedProbability * 100).toFixed(1)}%`);
    if (event.geminiAssessment) lines.push(`Gemini review: ${event.geminiAssessment}`);
    if (event.confirmationEvidence?.length) lines.push(`Confirmation: ${event.confirmationEvidence.join('; ')}`);
    if (event.invalidation) lines.push(`Invalidation: ${event.invalidation}`);
    lines.push('Mode: SIGNAL-ONLY / PAPER EVALUATION', 'Broker execution: DISABLED');
    return lines.join('\n');
  }
  async notify(event, { dedupeKey } = {}) {
    const levels = event?.tradeLevels;
    const probability = event?.probability;
    const probabilityVerified = probability?.status === 'ESTIMATED' && probability?.authorized === true && probability?.outOfSampleValidated === true && probability?.calibrated === true && Number.isFinite(probability?.probability) && probability.probability >= 0 && probability.probability <= 1;
    const geminiVerified = event?.gemini?.ok === true && event?.gemini?.status === 'COMPLETED' && event?.gemini?.analysis?.not_a_trade_authorization === true && event?.gemini?.analysis?.status === 'ANALYSED' && event?.gemini?.analysis?.evidence_integrity?.assessment === 'SUPPORTED';
    const levelsVerified = levels && Number.isFinite(levels.entry) && Number.isFinite(levels.stopLoss) && Number.isFinite(levels.takeProfit);
    if (event?.type !== 'TEST_ALERT' && !(event?.type === 'CONFIRMED_SETUP_AUTHORIZED' && event?.authorization?.authorized === true && event?.authorization?.status === 'AUTHORIZED_FOR_PAPER_PUBLICATION' && event?.strategyValidation?.strategyValidated === true && event?.confirmed === true && levelsVerified && probabilityVerified && geminiVerified)) {
      return { delivered: false, skipped: true, reason: 'CONFIRMED_AUTHORIZED_SETUP_REQUIRED' };
    }
    if (!this.token || !this.chatId) return { delivered: false, skipped: true, reason: 'TELEGRAM_NOT_CONFIGURED' };
    const key = dedupeKey || `${event.type}:${event.opportunityId || event.symbol || ''}:${event.state || ''}`;
    const previous = this.sent.get(key);
    if (previous && this.now() - previous < this.dedupeWindowMs) { this.metrics.duplicates += 1; return { delivered: false, skipped: true, reason: 'DUPLICATE_EVENT' }; }
    this.metrics.attempted += 1;
    try {
      if (typeof this.fetchImpl !== 'function') throw new Error('FETCH_UNAVAILABLE');
      const response = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: this.chatId, text: this.format(event), disable_web_page_preview: true }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok !== true) throw new Error(payload.description || `TELEGRAM_HTTP_${response.status}`);
      this.sent.set(key, this.now());
      for (const [oldKey, timestamp] of this.sent) if (this.now() - timestamp > this.dedupeWindowMs) this.sent.delete(oldKey);
      this.metrics.sent += 1; this.metrics.lastSentAt = new Date(this.now()).toISOString(); this.metrics.lastError = null;
      return { delivered: true, messageId: payload.result?.message_id ?? null };
    } catch (error) { this.metrics.failed += 1; this.metrics.lastError = error.message; return { delivered: false, error: error.message }; }
  }
}
