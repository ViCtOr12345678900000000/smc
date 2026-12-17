/** Telegram delivery adapter. Disabled safely when credentials are absent. */
export class TelegramNotificationService {
  constructor({ token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID, fetchImpl = globalThis.fetch, now = () => Date.now(), dedupeWindowMs = 24 * 60 * 60 * 1000 } = {}) {
    this.token = token; this.chatId = chatId; this.fetchImpl = fetchImpl; this.now = now; this.dedupeWindowMs = dedupeWindowMs;
    this.sent = new Map(); this.metrics = { attempted: 0, sent: 0, duplicates: 0, failed: 0, lastSentAt: null, lastError: null };
  }
  status() { return { configured: Boolean(this.token && this.chatId), enabled: Boolean(this.token && this.chatId), provider: 'TELEGRAM_BOT_API', metrics: { ...this.metrics }, dedupeEntries: this.sent.size }; }
  format(event) {
    const label = String(event.type || 'SYSTEM_EVENT').replaceAll('_', ' ');
    const lines = [`PTI | ${label}`, `Instrument: ${event.symbol || 'N/A'}`, `Timeframe: ${event.timeframe || 'N/A'}`];
    if (event.opportunityId) lines.push(`Opportunity: ${event.opportunityId}`);
    if (event.state) lines.push(`State: ${event.state}`);
    if (event.reason) lines.push(`Reason: ${event.reason}`);
    lines.push('Mode: SIGNAL-ONLY / PAPER EVALUATION', 'Broker execution: DISABLED');
    return lines.join('\n');
  }
  async notify(event, { dedupeKey } = {}) {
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
