import { useState } from 'react';
import type {
  CliPluginSummary,
  WorkspaceServiceId,
  WorkspaceStatus,
} from '@astra/shared';

export interface PluginsPanelProps {
  readonly workspace: WorkspaceStatus;
  readonly cliPlugins: readonly CliPluginSummary[];
  readonly pluginsBusy: string | null;
  onSaveOAuthClient(clientId: string, clientSecret: string): void;
  onImportOAuthJson(rawJson: string): void;
  onClearOAuthClient(): void;
  onConnectServices(services: readonly WorkspaceServiceId[]): void;
  onDisconnect(service?: WorkspaceServiceId): void;
  onTestService(service: WorkspaceServiceId): void;
  onRefreshPlugins(): void;
  onTogglePlugin(name: string, enabled: boolean): void;
  onInstallPlugin(target: string): void;
  onClose(): void;
}

const ALL_SERVICES: readonly WorkspaceServiceId[] = [
  'gmail',
  'gcalendar',
  'gdrive',
  'gdocs',
  'gsheets',
];

export function PluginsPanel(props: PluginsPanelProps) {
  const [tab, setTab] = useState<'connections' | 'plugins'>('connections');
  const [showSetupForm, setShowSetupForm] = useState(!props.workspace.hasOAuthClient);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [installTarget, setInstallTarget] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const connectedCount = props.workspace.services.filter((s) => s.connected).length;
  const setupVisible = !props.workspace.hasOAuthClient || showSetupForm;

  const handleSaveManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId.trim() || !clientSecret.trim()) {
      setLocalError('Enter both Client ID and Client Secret, or import the JSON file.');
      return;
    }
    setLocalError(null);
    props.onSaveOAuthClient(clientId.trim(), clientSecret.trim());
    setClientId('');
    setClientSecret('');
    setShowSetupForm(false);
  };

  const handleJsonUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setLocalError(null);
      props.onImportOAuthJson(text);
      setShowSetupForm(false);
    } catch {
      setLocalError('Could not read the selected JSON file.');
    }
  };

  const handleInstallPlugin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!installTarget.trim()) return;
    props.onInstallPlugin(installTarget.trim());
    setInstallTarget('');
  };

  return (
    <aside className="dock-card" aria-label="Plugins and Connections">
      <div className="drawer-header">
        <h2>Plugins &amp; Connections</h2>
        <button type="button" className="btn-ghost" onClick={props.onClose}>
          Close
        </button>
      </div>

      <div className="tab-strip two-tabs">
        <button
          type="button"
          className={`tab-btn ${tab === 'connections' ? 'active' : ''}`}
          onClick={() => setTab('connections')}
        >
          Google ({connectedCount}/5)
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'plugins' ? 'active' : ''}`}
          onClick={() => setTab('plugins')}
        >
          CLI Plugins ({props.cliPlugins.length})
        </button>
      </div>

      <div className="drawer-body">
        {tab === 'connections' && (
          <>
            <div className="conn-summary-card">
              <div className="conn-summary-top">
                <div>
                  <strong>Google Workspace</strong>
                  <div className="loop-meta">
                    {props.workspace.accountEmail
                      ? `Signed in as ${props.workspace.accountEmail}`
                      : props.workspace.hasOAuthClient
                        ? `OAuth client ready (${props.workspace.clientIdPreview})`
                        : 'Add your free Google Cloud Desktop OAuth client once'}
                  </div>
                </div>
                {props.workspace.hasOAuthClient && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setShowSetupForm((v) => !v)}
                  >
                    {setupVisible ? 'Hide setup' : 'OAuth client'}
                  </button>
                )}
              </div>

              {props.workspace.hasOAuthClient && (
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={props.workspace.oauthInProgress}
                    onClick={() => props.onConnectServices(ALL_SERVICES)}
                  >
                    {connectedCount === ALL_SERVICES.length
                      ? 'Reconnect all 5'
                      : 'Connect all 5 services'}
                  </button>
                  {connectedCount > 0 && (
                    <button
                      type="button"
                      className="btn-ghost danger"
                      onClick={() => props.onDisconnect()}
                    >
                      Disconnect all
                    </button>
                  )}
                </div>
              )}

              {props.workspace.oauthInProgress && (
                <div className="conn-waiting-banner">
                  <span>Finish Google sign-in in your browser tab...</span>
                  {props.workspace.authUrl && (
                    <a
                      href={props.workspace.authUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="conn-link"
                    >
                      Open sign-in link
                    </a>
                  )}
                </div>
              )}

              {(localError || props.workspace.lastError) && (
                <div className="conn-error-banner">{localError ?? props.workspace.lastError}</div>
              )}
            </div>

            {setupVisible && (
              <div className="conn-setup-card">
                <div className="field-label">One-time Google Cloud Desktop OAuth setup</div>
                <ol className="conn-steps">
                  <li>
                    Open{' '}
                    <a
                      href="https://console.cloud.google.com/projectcreate"
                      target="_blank"
                      rel="noreferrer"
                      className="conn-link"
                    >
                      Google Cloud Console
                    </a>{' '}
                    and create a free project.
                  </li>
                  <li>
                    In <strong>APIs &amp; Services -&gt; Library</strong>, enable{' '}
                    <strong>Gmail API</strong>, <strong>Google Calendar API</strong>,{' '}
                    <strong>Google Drive API</strong>, <strong>Google Docs API</strong>, and{' '}
                    <strong>Google Sheets API</strong>.
                  </li>
                  <li>
                    In <strong>Google Auth Platform -&gt; Audience</strong>, choose{' '}
                    <strong>External</strong>, keep status on <strong>Testing</strong>, and add your
                    Gmail under <strong>Test users</strong>.
                  </li>
                  <li>
                    In <strong>Clients</strong>, click <strong>Create client -&gt; Desktop app</strong>
                    , then click <strong>Download JSON</strong> and import it below.
                  </li>
                </ol>

                <div className="row-actions">
                  <label className="btn-secondary file-btn">
                    Import client_secret.json
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => void handleJsonUpload(e.target.files?.[0])}
                    />
                  </label>
                  {props.workspace.hasOAuthClient && (
                    <button
                      type="button"
                      className="btn-ghost danger"
                      onClick={() => {
                        props.onClearOAuthClient();
                        setShowSetupForm(true);
                      }}
                    >
                      Remove OAuth client
                    </button>
                  )}
                </div>

                <form className="loop-form" onSubmit={handleSaveManual}>
                  <input
                    className="text-input"
                    placeholder="Or paste OAuth Client ID (...apps.googleusercontent.com)"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  />
                  <input
                    className="text-input"
                    type="password"
                    placeholder="Client Secret (GOCSPX-...)"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                  />
                  <button type="submit" className="btn-secondary">
                    Save OAuth Client
                  </button>
                </form>
              </div>
            )}

            <div className="loop-list">
              {props.workspace.services.map((svc) => (
                <div key={svc.id} className="loop-card">
                  <div className="loop-card-top">
                    <div>
                      <strong>{svc.name}</strong>
                      <div className="loop-meta">{svc.description}</div>
                    </div>
                    <span
                      className={`conn-status-pill ${svc.connected ? 'is-connected' : 'is-disconnected'}`}
                    >
                      {svc.connected ? 'Connected' : 'Not connected'}
                    </span>
                  </div>

                  {svc.lastTestMessage && (
                    <div
                      className={`conn-test-note ${svc.lastTestOk ? 'test-ok' : 'test-err'}`}
                    >
                      {svc.lastTestMessage}
                    </div>
                  )}

                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!props.workspace.hasOAuthClient || props.workspace.oauthInProgress}
                      onClick={() => props.onConnectServices([svc.id])}
                    >
                      {svc.connected ? 'Reconnect' : 'Connect'}
                    </button>
                    {svc.connected && (
                      <>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => props.onTestService(svc.id)}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="btn-ghost danger"
                          onClick={() => props.onDisconnect(svc.id)}
                        >
                          Disconnect
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'plugins' && (
          <>
            <p className="hint-text">
              Manage plugins installed in your local Antigravity CLI (<code>agy plugin</code>).
            </p>
            <form className="api-key-form" onSubmit={handleInstallPlugin}>
              <input
                className="text-input"
                placeholder="Install plugin (e.g. plugin@marketplace)"
                value={installTarget}
                onChange={(e) => setInstallTarget(e.target.value)}
              />
              <button type="submit" className="btn-primary">
                Install
              </button>
            </form>

            <div className="row-actions">
              <button type="button" className="btn-secondary" onClick={props.onRefreshPlugins}>
                Refresh list
              </button>
              {props.pluginsBusy && <span className="hint-text">{props.pluginsBusy}</span>}
            </div>

            <div className="loop-list">
              {props.cliPlugins.length === 0 ? (
                <p className="hint-text">No Antigravity CLI plugins detected.</p>
              ) : (
                props.cliPlugins.map((plg) => (
                  <div key={plg.name} className="loop-card">
                    <div className="loop-card-top">
                      <div>
                        <strong>{plg.name}</strong>
                        <div className="loop-meta">
                          {plg.version ? `v${plg.version}` : 'local'} · {plg.skillCount} skill(s)
                          {plg.mcpCount > 0 ? ` · ${plg.mcpCount} MCP` : ''}
                          {plg.source ? ` · ${plg.source}` : ''}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={plg.enabled}
                        onChange={(e) => props.onTogglePlugin(plg.name, e.target.checked)}
                        aria-label={`Toggle ${plg.name}`}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
