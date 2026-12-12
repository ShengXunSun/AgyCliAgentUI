import { useState } from 'react';
import type { AuthMethod } from '@astra/shared';

export interface AuthPromptState {
  readonly authMethods: readonly AuthMethod[];
  readonly message: string;
  readonly authenticating: boolean;
}

export interface SetupPromptState {
  readonly message: string;
  readonly downloadUrl: string;
}

export interface AuthGateProps {
  readonly authPrompt: AuthPromptState | null;
  readonly setupPrompt: SetupPromptState | null;
  onAuthenticate(methodId: string, apiKey?: string): void;
  onRetryConnect(): void;
}

export function AuthGate({
  authPrompt,
  setupPrompt,
  onAuthenticate,
  onRetryConnect,
}: AuthGateProps) {
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [apiKey, setApiKey] = useState('');

  if (setupPrompt) {
    return (
      <div className="auth-overlay" role="dialog" aria-modal="true" aria-label="Setup required">
        <div className="auth-card">
          <div className="auth-badge">First-time setup</div>
          <h2>Install Antigravity CLI</h2>
          <p className="auth-message">{setupPrompt.message}</p>
          <p className="auth-note">
            Astra Companion runs locally on top of your own Antigravity account. No developer
            account or credentials are bundled inside this app.
          </p>
          <div className="auth-actions">
            <a
              className="btn-primary auth-link-btn"
              href={setupPrompt.downloadUrl}
              target="_blank"
              rel="noreferrer"
            >
              Download Antigravity CLI
            </a>
            <button type="button" className="btn-secondary" onClick={onRetryConnect}>
              Check again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!authPrompt) return null;

  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-label="Sign in">
      <div className="auth-card">
        <div className="auth-badge">Sign in required</div>
        <h2>Connect your account</h2>
        <p className="auth-message">{authPrompt.message}</p>
        <p className="auth-note">
          Sign in with your own Google account or Gemini API key. Credentials stay in your local
          operating system keyring.
        </p>

        <div className="auth-method-list">
          {authPrompt.authMethods.map((method) => {
            const isApiKey = method.id === 'gemini-api-key';
            return (
              <div key={method.id} className="auth-method-wrap">
                <button
                  type="button"
                  className={method.id === 'oauth-personal' ? 'btn-primary auth-method-btn' : 'btn-secondary auth-method-btn'}
                  disabled={authPrompt.authenticating}
                  onClick={() => {
                    if (isApiKey) {
                      setShowKeyInput((v) => !v);
                    } else {
                      onAuthenticate(method.id);
                    }
                  }}
                >
                  <span>{method.name}</span>
                  {method.description && <small>{method.description}</small>}
                </button>

                {isApiKey && showKeyInput && (
                  <form
                    className="api-key-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!apiKey.trim()) return;
                      onAuthenticate(method.id, apiKey.trim());
                      setApiKey('');
                    }}
                  >
                    <input
                      type="password"
                      className="text-input"
                      placeholder="Paste your Google AI Studio GEMINI_API_KEY"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      disabled={authPrompt.authenticating}
                    />
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={authPrompt.authenticating || apiKey.trim().length === 0}
                    >
                      Use API key
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>

        <div className="auth-footer">
          <button
            type="button"
            className="btn-ghost"
            onClick={onRetryConnect}
            disabled={authPrompt.authenticating}
          >
            Refresh connection
          </button>
        </div>
      </div>
    </div>
  );
}
