import { Router } from 'express';
import { replyToChat } from '../services/chatAssistant.js';

const router = Router();
router.post('/message', async (req, res) => {
  try {
    const { message, history, images, context } = req.body || {};
    if (typeof message !== 'string' || message.length > 12000) return res.status(400).json({ error: 'Message must be 12,000 characters or fewer.' });
    const result = await replyToChat({ message, history, images, context });
    res.set('Cache-Control', 'no-store');
    res.json(result);
  } catch (error) {
    const message = String(error?.message || 'AI chat request failed');
    console.error('[AI Chat]', message);
    const status = /attach|image|message|5 MB|12,000/i.test(message) ? 400 : (/not configured|GEMINI_API_KEY_CHAT/i.test(message) ? 503 : 502);
    res.status(status).json({ error: message });
  }
});
export default router;
