import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Send, Shield } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { AuthUser, ChatMessage } from '../../shared/types';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  user: AuthUser | null;
  token: string | null;
  onOpenAuth: () => void;
}

export const FanChatPanel: React.FC<FanChatPanelProps> = ({
  matchId,
  messages,
  user,
  token,
  onOpenAuth,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  useEffect(() => {
    setErrorMsg(null);
    setText('');
  }, [matchId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setErrorMsg(null);
    try {
      await api.sendChat(matchId, trimmed, token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setErrorMsg(`Blocked by AI moderation: ${err.reason || err.message}`);
        } else if (err.status === 429) {
          const secs = err.retryAfterMs ? Math.ceil(err.retryAfterMs / 1000) : 5;
          setErrorMsg(`Slow down — max 5 messages per 10s. Try again in ${secs}s.`);
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Unable to send message right now.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="rounded-2xl bg-[#0D1E25] border border-white/10 flex flex-col h-[520px] lg:h-[600px] overflow-hidden"
    >
      <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-white">
            Live Fan Chat
          </h2>
          <p className="text-xs text-slate-400">
            AI-moderated · Max 5 messages per 10 seconds
          </p>
        </div>
        <Shield className="w-4 h-4 text-[#10B981] shrink-0" aria-hidden="true" />
      </div>

      {/* Messages Feed */}
      <div
        ref={scrollRef}
        aria-live="polite"
        className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-[#09151B]"
      >
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center text-xs text-slate-400 px-4">
            No messages in this match room yet. Start the banter!
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`rounded-xl px-3.5 py-2.5 text-sm ${
                  isMine
                    ? 'bg-[#10B981] text-[#042318] ml-6'
                    : 'bg-[#12262F] border border-white/10 text-slate-100 mr-6'
                }`}
              >
                <div
                  className={`flex items-center justify-between gap-2 text-[11px] mb-1 ${
                    isMine ? 'text-[#053524] font-semibold' : 'text-slate-400'
                  }`}
                >
                  <span className="font-semibold truncate">
                    {m.userName}
                    {m.role === 'admin' ? ' · Admin' : ''}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="break-words leading-snug">{m.text}</p>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <div className="p-3 border-t border-white/10 bg-[#0D1E25] shrink-0">
        {errorMsg && (
          <div
            role="alert"
            className="mb-2.5 px-3 py-2 rounded-lg bg-red-950/60 border border-red-500/40 text-xs text-red-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {user ? (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Write a fan chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              maxLength={280}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the delivery..."
              disabled={sending}
              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-white/15 bg-[#09151B] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#10B981]"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send chat message"
              className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#10B981] text-[#042318] flex items-center justify-center hover:bg-[#34D399] disabled:opacity-40 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full min-h-[44px] rounded-xl bg-[#10B981] text-[#042318] text-sm font-bold hover:bg-[#34D399] transition-colors"
          >
            Sign In to Join Fan Chat
          </button>
        )}
      </div>
    </section>
  );
};
