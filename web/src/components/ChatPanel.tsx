import { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { TurnPhase } from '@astra/shared';
import type { ChatMessage } from '../hooks/useCompanion.js';

export interface ChatPanelProps {
  readonly messages: readonly ChatMessage[];
  readonly phase: TurnPhase;
  readonly glassOpacity: number;
  readonly open: boolean;
  onSend(text: string): void;
  onStop(): void;
}

function renderSafeMarkdown(text: string): string {
  const html = marked.parse(text, { async: false, breaks: true }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

export function ChatTranscript({
  messages,
  glassOpacity,
}: {
  readonly messages: readonly ChatMessage[];
  readonly glassOpacity: number;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const rendered = useMemo(
    () =>
      messages.map((m) => ({
        ...m,
        html: m.role === 'user' ? null : renderSafeMarkdown(m.text),
      })),
    [messages],
  );

  return (
    <div
      className="chat-transcript"
      style={{ backgroundColor: `rgba(11, 14, 30, ${glassOpacity.toFixed(2)})` }}
    >
      {rendered.length === 0 ? (
        <div className="chat-empty">
          <p className="chat-empty-title">Astra is ready.</p>
          <p className="chat-empty-sub">
            Ask anything, check your Google Calendar or Drive, or open Tweaks to customize the
            stage and bibibobo voice.
          </p>
        </div>
      ) : (
        rendered.map((m) => (
          <article key={m.id} className={`msg msg-${m.role}`}>
            {m.role === 'loop' && <div className="msg-loop-tag">Loop: {m.label}</div>}
            {m.html !== null ? (
              <div
                className="msg-markdown"
                dangerouslySetInnerHTML={{ __html: m.html }}
              />
            ) : (
              <p className="msg-plain">{m.text}</p>
            )}
          </article>
        ))
      )}
      <div ref={endRef} />
    </div>
  );
}

export function ComposerBar({
  phase,
  glassOpacity,
  onSend,
  onStop,
}: {
  readonly phase: TurnPhase;
  readonly glassOpacity: number;
  onSend(text: string): void;
  onStop(): void;
}) {
  const [draft, setDraft] = useState('');
  const busy = phase === 'thinking' || phase === 'speaking';

  const submit = () => {
    const clean = draft.trim();
    if (clean.length === 0) return;
    onSend(clean);
    setDraft('');
  };

  return (
    <div
      className="composer-bar"
      style={{ backgroundColor: `rgba(13, 17, 36, ${Math.min(0.92, glassOpacity + 0.14).toFixed(2)})` }}
    >
      <textarea
        className="composer-input"
        rows={1}
        value={draft}
        placeholder="Message Astra (Enter to send, Shift+Enter for new line)..."
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {busy && (
        <button type="button" className="btn-stop" onClick={onStop}>
          Stop
        </button>
      )}
      <button type="button" className="btn-send" onClick={submit} disabled={draft.trim().length === 0}>
        Send
      </button>
    </div>
  );
}
