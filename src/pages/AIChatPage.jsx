import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Paperclip,
  Plus,
  Trash2,
  X,
  Sparkles,
  Bot,
  User,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { sendAssistantMessage } from '../lib/api';

const STORAGE_KEY = 'smc-v7-ai-chat-v1';
const uid = () => `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readSaved = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export default function AIChatPage({ initialContext, symbol = 'XAUUSD', timeframe = '30m', onContextConsumed }) {
  const [conversations, setConversations] = useState(readSaved);
  const [activeId, setActiveId] = useState(() => readSaved()[0]?.id || null);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(true);

  const fileRef = useRef(null);
  const bottomRef = useRef(null);
  const attachmentsRef = useRef([]);
  attachmentsRef.current = attachments;

  const active = conversations.find((c) => c.id === activeId) || null;
  const messages = active?.messages || [];

  useEffect(() => {
    const serializable = conversations.map((conversation) => ({
      ...conversation,
      messages: (conversation.messages || []).map((message) => ({
        ...message,
        images: (message.images || []).map((image) => ({
          name: image.name,
          mimeType: image.mimeType,
        })),
      })),
    }));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
    } catch {}
  }, [conversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, busy]);

  useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) {
        if (item?.preview) URL.revokeObjectURL(item.preview);
      }
    };
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments((prev) => {
      for (const item of prev) {
        if (item?.preview) URL.revokeObjectURL(item.preview);
      }
      return [];
    });
  }, []);

  const createConversation = useCallback(
    (context = null) => {
      const targetSymbol = context?.symbol || symbol || 'XAUUSD';
      const item = {
        id: uid(),
        title: context ? `${targetSymbol} analysis` : 'New conversation',
        createdAt: new Date().toISOString(),
        context,
        messages: [],
      };
      setConversations((prev) => [item, ...prev]);
      setActiveId(item.id);
      setError('');
      setDraft('');
      clearAttachments();
    },
    [clearAttachments, symbol]
  );

  useEffect(() => {
    if (initialContext) {
      createConversation(initialContext);
      onContextConsumed?.();
    }
  }, [initialContext, createConversation, onContextConsumed]);

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    const valid = files.filter((f) => ['image/jpeg', 'image/png', 'image/webp'].includes(f.type));
    if (valid.length !== files.length) {
      setError('Only JPG, PNG, and WebP images are supported.');
    }
    if (attachments.length + valid.length > 3) {
      setError('You can attach up to 3 images per message.');
      return;
    }
    const oversized = valid.find((f) => f.size > 5 * 1024 * 1024);
    if (oversized) {
      setError(`${oversized.name} is larger than 5 MB.`);
      return;
    }

    try {
      const next = await Promise.all(
        valid.map(async (file) => ({
          name: file.name,
          mimeType: file.type,
          data: await fileToBase64(file),
          preview: URL.createObjectURL(file),
        }))
      );
      setAttachments((prev) => [...prev, ...next]);
      if (valid.length === files.length) setError('');
    } catch (e) {
      setError(e.message || 'Unable to process image attachment.');
    }
  };

  const removeAttachment = (index) => {
    setAttachments((prev) => {
      const target = prev[index];
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const send = async () => {
    const text = draft.trim();
    if ((!text && !attachments.length) || busy) return;

    const targetId = active?.id || uid();
    const targetContext = active?.context || initialContext || { symbol, timeframe };
    const existingMessages = active?.messages || [];
    const titleFallback = text.slice(0, 42) || `${targetContext?.symbol || symbol} chart discussion`;

    const outgoingImages = attachments.map(({ name, mimeType, data, preview }) => ({
      name,
      mimeType,
      data,
      preview,
    }));

    const userMessage = {
      id: uid(),
      role: 'user',
      text,
      images: outgoingImages.map(({ name, mimeType, preview }) => ({ name, mimeType, preview })),
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...existingMessages, userMessage];

    setConversations((prev) => {
      const exists = prev.some((c) => c.id === targetId);
      if (exists) {
        return prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                title: c.messages.length ? c.title : titleFallback,
                messages: nextHistory,
              }
            : c
        );
      }
      return [
        {
          id: targetId,
          title: titleFallback,
          createdAt: new Date().toISOString(),
          context: targetContext,
          messages: nextHistory,
        },
        ...prev,
      ];
    });

    setActiveId(targetId);
    setDraft('');
    setAttachments([]);
    setBusy(true);
    setError('');

    try {
      const response = await sendAssistantMessage({
        message: text,
        history: existingMessages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          text: m.text,
        })),
        images: outgoingImages.map(({ mimeType, data }) => ({ mimeType, data })),
        context: targetContext,
      });

      const assistantMessage = {
        id: uid(),
        role: 'assistant',
        text: response?.reply || 'No response text returned.',
        createdAt: new Date().toISOString(),
      };

      setConversations((prev) =>
        prev.map((c) => (c.id === targetId ? { ...c, messages: [...c.messages, assistantMessage] } : c))
      );
    } catch (e) {
      setError(e.message || 'The assistant could not respond. Please try again.');
    } finally {
      for (const img of outgoingImages) {
        if (img.preview) URL.revokeObjectURL(img.preview);
      }
      setBusy(false);
    }
  };

  const deleteConversation = (id) => {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const suggestions = useMemo(
    () => [
      'Explain the latest market structure in simple terms.',
      'What would invalidate this setup?',
      'Help me understand the liquidity and FVG evidence.',
    ],
    []
  );

  return (
    <section className="smc-page smc-page-chat smc-view-chat min-h-[calc(100vh-150px)] border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden flex flex-col lg:flex-row">
      <aside
        className={`${
          showHistory ? 'flex' : 'hidden'
        } w-full lg:w-[276px] shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--smc-border)] bg-[var(--smc-surface-raised)] flex-col`}
      >
        <div className="p-4 border-b border-[var(--smc-border)] flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase tracking-[0.22em] font-bold text-[var(--smc-muted)]">Workspace</p>
            <h2 className="text-lg font-semibold tracking-tight mt-1">Conversations</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowHistory(false)}
            className="lg:hidden p-2 border border-[var(--smc-border)] text-[var(--smc-muted)] hover:text-[var(--smc-accent)]"
            aria-label="Hide conversations"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => createConversation()}
          className="m-3 flex items-center justify-center gap-2 border border-[var(--smc-accent)] bg-[var(--smc-accent)] text-white py-3 text-xs font-bold uppercase tracking-wider hover:opacity-95 transition"
        >
          <Plus size={16} /> New conversation
        </button>

        <div className="px-3 pb-3 space-y-1 overflow-y-auto max-h-[250px] lg:max-h-none">
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center gap-2 border transition ${
                c.id === activeId
                  ? 'border-[var(--smc-accent)] bg-[var(--smc-accent-soft)]'
                  : 'border-transparent hover:border-[var(--smc-border)]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveId(c.id);
                  setError('');
                }}
                className="min-w-0 flex-1 text-left px-3 py-3"
              >
                <span className="block text-xs font-semibold truncate">{c.title}</span>
                <span className="block text-[10px] text-[var(--smc-muted)] mt-1">
                  {new Date(c.createdAt).toLocaleDateString()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => deleteConversation(c.id)}
                className="p-2 mr-1 text-[var(--smc-muted)] hover:text-rose-600 transition"
                aria-label="Delete conversation"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {!conversations.length && (
            <p className="text-xs text-[var(--smc-muted)] px-3 py-4">Your conversations will appear here.</p>
          )}
        </div>

        <div className="mt-auto p-4 border-t border-[var(--smc-border)] text-[10px] text-[var(--smc-muted)] leading-relaxed">
          Separate from the signal engine. Chat cannot execute trades or alter signals.
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-[620px]">
        <header className="px-4 sm:px-6 py-4 border-b border-[var(--smc-border)] flex items-center gap-3 bg-[var(--smc-surface)]">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="p-2 border border-[var(--smc-border)] text-[var(--smc-muted)] hover:border-[var(--smc-accent)] hover:text-[var(--smc-accent)] transition"
            aria-label="Toggle conversation list"
          >
            {showHistory ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
          <div className="w-9 h-9 border border-[var(--smc-accent)] bg-[var(--smc-accent-soft)] flex items-center justify-center text-[var(--smc-accent)]">
            <Sparkles size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-wide uppercase">SMC Analysis Assistant</h1>
            <p className="text-[10px] text-[var(--smc-muted)] truncate">
              {active?.context?.symbol
                ? `${active.context.symbol} · setup context attached`
                : `${symbol} · ${timeframe} · ask about charts or analysis`}
            </p>
          </div>
          <span className="ml-auto text-[9px] font-bold uppercase tracking-[0.2em] border border-[var(--smc-border)] px-2.5 py-1 text-[var(--smc-muted)]">
            Visual chat
          </span>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!messages.length && (
            <div className="max-w-2xl mx-auto py-8 sm:py-14">
              <div className="w-12 h-12 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] flex items-center justify-center mb-5 text-[var(--smc-accent)]">
                <Bot size={22} />
              </div>
              <p className="text-[10px] uppercase tracking-[0.22em] text-[var(--smc-accent)] font-bold">
                Analysis, explained
              </p>
              <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight mt-2">
                Make the chart make sense.
              </h2>
              <p className="text-sm text-[var(--smc-muted)] mt-3 leading-6">
                Ask follow-up questions about a setup, upload a chart screenshot, or get a clearer explanation of
                market structure and risk.
              </p>
              <div className="grid sm:grid-cols-2 gap-2 mt-8">
                {suggestions.map((s) => (
                  <button
                    type="button"
                    key={s}
                    onClick={() => setDraft(s)}
                    className="text-left p-3.5 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] text-xs leading-5 transition"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex gap-3 max-w-4xl ${m.role === 'user' ? 'ml-auto flex-row-reverse' : ''}`}
            >
              <div
                className={`w-8 h-8 shrink-0 border flex items-center justify-center ${
                  m.role === 'user'
                    ? 'bg-[var(--smc-surface-raised)] border-[var(--smc-accent)] text-[var(--smc-accent)]'
                    : 'bg-[var(--smc-surface-raised)] border-[var(--smc-border)] text-[var(--smc-accent)]'
                }`}
              >
                {m.role === 'user' ? <User size={15} /> : <Bot size={15} />}
              </div>
              <div
                className={`min-w-0 max-w-[88%] border px-4 py-3 ${
                  m.role === 'user'
                    ? 'bg-[var(--smc-accent-soft)] border-[var(--smc-accent)]'
                    : 'bg-[var(--smc-surface-raised)] border-[var(--smc-border)]'
                }`}
              >
                {!!m.images?.length && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {m.images.map((img, idx) =>
                      img.preview ? (
                        <img
                          key={idx}
                          src={img.preview}
                          alt={img.name || 'Uploaded chart'}
                          className="max-h-48 max-w-full border border-[var(--smc-border)] object-contain"
                        />
                      ) : (
                        <span
                          key={idx}
                          className="text-[10px] border border-[var(--smc-border)] px-2 py-1 text-[var(--smc-muted)]"
                        >
                          {img.name}
                        </span>
                      )
                    )}
                  </div>
                )}
                <p className="text-[13px] leading-6 whitespace-pre-wrap break-words">{m.text}</p>
                <p className="text-[9px] text-[var(--smc-muted)] mt-2">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>
          ))}

          {busy && (
            <div className="flex items-center gap-3 text-xs text-[var(--smc-muted)]">
              <div className="w-8 h-8 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] flex items-center justify-center text-[var(--smc-accent)]">
                <LoaderCircle size={16} className="animate-spin" />
              </div>
              Reviewing your question{attachments.length ? ' and image' : ''}…
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-3 sm:p-5">
          {error && (
            <div className="mb-3 flex items-start justify-between gap-3 border border-rose-500/40 bg-rose-500/10 text-rose-700 px-3 py-2 text-xs">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}

          {!!attachments.length && (
            <div className="flex flex-wrap gap-2 mb-3">
              {attachments.map((a, i) => (
                <div
                  key={`${a.name}-${i}`}
                  className="relative w-20 h-20 border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden"
                >
                  <img src={a.preview} alt={a.name} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removeAttachment(i)}
                    className="absolute top-1 right-1 bg-black/80 text-white p-1"
                    aria-label={`Remove ${a.name}`}
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 border border-[var(--smc-border)] bg-[var(--smc-surface)] p-2 focus-within:border-[var(--smc-accent)]">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="p-2.5 text-[var(--smc-muted)] hover:text-[var(--smc-accent)] hover:bg-[var(--smc-accent-soft)] transition"
              aria-label="Attach chart images"
            >
              <Paperclip size={18} />
            </button>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Ask about a setup, upload a chart, or request an explanation…"
              rows={2}
              className="flex-1 min-w-0 resize-none bg-transparent outline-none text-sm leading-6 py-2 placeholder:text-[var(--smc-muted)]"
            />
            <button
              type="button"
              onClick={send}
              disabled={busy || (!draft.trim() && !attachments.length)}
              className="p-3 border border-[var(--smc-accent)] bg-[var(--smc-accent)] text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
              aria-label="Send message"
            >
              <ArrowUp size={18} />
            </button>
          </div>

          <div className="flex flex-wrap justify-between gap-2 mt-2 px-1 text-[9px] uppercase tracking-wider text-[var(--smc-muted)]">
            <span>JPG · PNG · WebP · Up to 3 images, 5 MB each</span>
            <span>Enter to send · Shift + Enter for a new line</span>
          </div>
        </div>
      </div>
    </section>
  );
}
