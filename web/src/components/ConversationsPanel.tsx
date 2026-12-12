import { useMemo, useState } from 'react';
import type { SessionSummary } from '@astra/shared';

export interface ConversationsPanelProps {
  readonly sessions: readonly SessionSummary[];
  readonly activeSessionId: string;
  onNewSession(): void;
  onLoadSession(sessionId: string): void;
  onRenameSession(sessionId: string, title: string): void;
  onDeleteSession(sessionId: string): void;
  onClose(): void;
}

function formatUpdatedAt(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function ConversationsPanel(props: ConversationsPanelProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.sessions;
    return props.sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) || s.sessionId.toLowerCase().includes(q),
    );
  }, [props.sessions, query]);

  return (
    <aside className="dock-card" aria-label="Saved Conversations">
      <div className="drawer-header">
        <h2>Conversations</h2>
        <div className="drawer-header-actions">
          <button type="button" className="btn-primary" onClick={props.onNewSession}>
            + New
          </button>
          <button type="button" className="btn-ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="drawer-body">
        <input
          className="text-input"
          placeholder="Search saved agy conversations..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <p className="hint-text">
          Conversations are saved automatically by agy CLI. Click any thread to restore its chat
          history and context.
        </p>

        <div className="conv-list">
          {filtered.length === 0 ? (
            <p className="hint-text">No saved conversations match your filter.</p>
          ) : (
            filtered.map((s) => {
              const isActive = s.sessionId === props.activeSessionId;
              const isEditing = editingId === s.sessionId;
              return (
                <div
                  key={s.sessionId}
                  className={`conv-item ${isActive ? 'conv-item-active' : ''}`}
                >
                  {isEditing ? (
                    <form
                      className="conv-rename-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (draftTitle.trim()) {
                          props.onRenameSession(s.sessionId, draftTitle.trim());
                        }
                        setEditingId(null);
                      }}
                    >
                      <input
                        className="text-input"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        autoFocus
                      />
                      <button type="submit" className="btn-primary">
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="conv-select-btn"
                        onClick={() => props.onLoadSession(s.sessionId)}
                      >
                        <span className="conv-title">{s.title}</span>
                        <span className="conv-meta">
                          {formatUpdatedAt(s.updatedAt)} · {s.sessionId.slice(0, 8)}
                        </span>
                      </button>
                      <div className="conv-item-actions">
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            setEditingId(s.sessionId);
                            setDraftTitle(s.title);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn-ghost danger"
                          onClick={() => props.onDeleteSession(s.sessionId)}
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}
