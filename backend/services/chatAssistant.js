import { GoogleGenerativeAI } from '@google/generative-ai';

const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash';
const SYSTEM_INSTRUCTION = `You are the SMC V7 Analysis Assistant. Help users understand market structure, price action, liquidity, support/resistance, order blocks, fair value gaps, risk and the reasoning behind analyses. Be precise, educational and candid about uncertainty. When reading chart screenshots, describe only what is visible; do not invent prices, timeframes, symbols or indicators. Ask for clarification when labels are unreadable. Distinguish screenshot observations from live market facts: you do not have live prices unless they are explicitly supplied in the conversation. Never claim to have checked current market data unless it is included in the request. Do not execute trades, change signals, or modify Engine/Gemini trading decisions. Explain invalidation and risk clearly. This is analysis and education, not financial advice.`;

function getApiKey() {
  return process.env.GEMINI_API_KEY_CHAT || process.env.GEMINI_API_KEY_SIGNALS || process.env.GEMINI_API_KEY_SCANNER || process.env.GEMINI_API_KEY;
}

function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-16).filter(m => ['user', 'model'].includes(m?.role) && typeof m?.text === 'string' && m.text.trim())
    .map(m => ({ role: m.role, parts: [{ text: m.text.slice(0, 12000) }] }));
}

export async function replyToChat({ message, history = [], images = [], context = null }) {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('Gemini chat API key is not configured. Set GEMINI_API_KEY_CHAT or an existing Gemini API key.');
  const text = String(message || '').trim();
  if (!text && (!Array.isArray(images) || images.length === 0)) throw new Error('Add a message or attach an image.');
  if (!Array.isArray(images) || images.length > 3) throw new Error('Attach no more than 3 images per message.');

  const imageParts = images.map((image) => {
    const mimeType = String(image?.mimeType || '');
    const data = String(image?.data || '').replace(/^data:[^;]+;base64,/, '');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw new Error('Only JPG, PNG and WebP images are supported.');
    if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) throw new Error('An uploaded image could not be read. Please try again.');
    if (Buffer.from(data, 'base64').length > 5 * 1024 * 1024) throw new Error('Each image must be 5 MB or smaller.');
    return { inlineData: { mimeType, data } };
  });

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: CHAT_MODEL,
    systemInstruction: SYSTEM_INSTRUCTION,
    generationConfig: { temperature: 0.35, maxOutputTokens: 1800 },
  });
  const chat = model.startChat({ history: cleanHistory(history) });
  const contextText = context && typeof context === 'object'
    ? `\n\nAttached SMC V7 context (reference only; do not treat as a fresh market update):\n${JSON.stringify(context).slice(0, 8000)}` : '';
  const prompt = `${text || 'Please analyse the attached chart image and explain what is visible.'}${contextText}`;
  const result = await chat.sendMessage([...imageParts, prompt]);
  const response = result.response;
  return { reply: response.text() || 'I could not produce a text response. Please try again.', model: CHAT_MODEL };
}
