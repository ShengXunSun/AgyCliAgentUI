import { useState } from 'react';
import { AuthGate } from './components/AuthGate.js';
import { BackgroundLayer } from './components/BackgroundLayer.js';
import { ChatTranscript, ComposerBar } from './components/ChatPanel.js';
import { ControlStrip } from './components/ControlStrip.js';
import { ConversationsPanel } from './components/ConversationsPanel.js';
import { LoopsPanel } from './components/LoopsPanel.js';
import { PermissionCard } from './components/PermissionCard.js';
import { PluginsPanel } from './components/PluginsPanel.js';
import { StageAvatar } from './components/StageAvatar.js';
import { TitleBar, type DockTab } from './components/TitleBar.js';
import { TweakPanel } from './components/TweakPanel.js';
import { UsagePanel } from './components/UsagePanel.js';
import { useCompanion } from './hooks/useCompanion.js';

export function App() {
  const c = useCompanion();
  const [activeDock, setActiveDock] = useState<DockTab | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const effectiveDock: DockTab | null =
    activeDock ?? (c.settings.layout === 'split' || c.settings.layout === 'compact' ? 'transcript' : null);

  const toggleDock = (tab: DockTab) => {
    if (effectiveDock === tab) {
      setActiveDock(null);
      if (tab === 'transcript' && c.settings.layout !== 'stage') {
        c.updateSettings({ layout: 'stage' });
      }
      return;
    }
    setActiveDock(tab);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      void c.uploadWallpaper(file);
    }
  };

  return (
    <div
      className={`app-shell layout-${c.settings.layout}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <BackgroundLayer wallpaper={c.settings.wallpaper} />

      <TitleBar
        connected={c.connected}
        tierName={c.tierName}
        phase={c.turnState.phase}
        workspaceConnectedCount={c.workspace.services.filter((s) => s.connected).length}
        muted={c.settings.voice.muted}
        activeDock={effectiveDock}
        chatCount={c.sessions.length}
        loopCount={c.loops.length}
        onToggleMute={() =>
          c.updateSettings({
            voice: { ...c.settings.voice, muted: !c.settings.voice.muted },
          })
        }
        onToggleDock={toggleDock}
      />

      {dragOver && (
        <div className="drop-overlay">Drop an image to set it as your companion background</div>
      )}

      {c.errorBanner && <div className="error-toast">{c.errorBanner}</div>}

      {c.loopToasts.length > 0 && (
        <div className="loop-toast-stack">
          {c.loopToasts.map((t) => (
            <div key={t.id} className="loop-toast">
              <div className="loop-toast-head">
                <strong>Loop: {t.jobName}</strong>
                <button type="button" className="btn-ghost" onClick={() => c.dismissToast(t.id)}>
                  x
                </button>
              </div>
              <p>{t.summary}</p>
            </div>
          ))}
        </div>
      )}

      <main className={`workspace-main ${effectiveDock ? 'dock-open' : ''}`}>
        <section className="stage-column">
          <div className="stage-avatar-zone">
            <StageAvatar
              avatarUrl={c.settings.avatarUrl}
              transform={c.settings.avatarTransform}
              mood={c.turnState.mood}
              phase={c.turnState.phase}
              activeTool={c.turnState.activeTool}
              subscribeMouth={c.subscribeMouth}
              onPetClick={c.pokePet}
            />
          </div>

          <div className="stage-bottom-dock">
            {c.settings.showSubtitles && c.subtitle && (
              <div
                className="subtitle-pill"
                style={{
                  backgroundColor: `rgba(11, 14, 30, ${Math.min(0.9, c.settings.glassOpacity + 0.1).toFixed(2)})`,
                }}
              >
                {c.subtitle}
              </div>
            )}

            {c.turnState.pendingPermission && (
              <PermissionCard
                request={c.turnState.pendingPermission}
                onSelect={(optionId) =>
                  c.answerPermission(c.turnState.pendingPermission!.requestId, optionId)
                }
              />
            )}

            <ControlStrip
              currentModel={c.currentModel}
              models={c.models}
              currentThoughtLevel={c.currentThoughtLevel}
              thoughtLevels={c.thoughtLevels}
              contextUsage={c.contextUsage}
              quota={c.quota}
              glassOpacity={c.settings.glassOpacity}
              usageOpen={effectiveDock === 'usage'}
              onSetModel={c.setModel}
              onSetThoughtLevel={c.setThoughtLevel}
              onOpenUsage={() => toggleDock('usage')}
            />

            <ComposerBar
              phase={c.turnState.phase}
              glassOpacity={c.settings.glassOpacity}
              onSend={c.sendPrompt}
              onStop={c.bargeInStop}
            />
          </div>
        </section>

        {effectiveDock && (
          <section className="dock-column">
            {effectiveDock === 'transcript' && (
              <aside className="dock-card" aria-label="Transcript">
                <div className="drawer-header">
                  <h2>Transcript</h2>
                  <div className="drawer-header-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setActiveDock('chats')}
                    >
                      All Chats
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => toggleDock('transcript')}
                    >
                      Close
                    </button>
                  </div>
                </div>
                <ChatTranscript
                  messages={c.messages}
                  glassOpacity={c.settings.glassOpacity}
                />
              </aside>
            )}

            {effectiveDock === 'chats' && (
              <ConversationsPanel
                sessions={c.sessions}
                activeSessionId={c.sessionId}
                onNewSession={() => {
                  c.startNewSession();
                  setActiveDock('transcript');
                }}
                onLoadSession={(sid) => {
                  c.loadSession(sid);
                  setActiveDock('transcript');
                }}
                onRenameSession={c.renameSession}
                onDeleteSession={c.deleteSession}
                onClose={() => setActiveDock(null)}
              />
            )}

            {effectiveDock === 'usage' && (
              <UsagePanel
                tierName={c.tierName}
                currentModel={c.currentModel}
                contextUsage={c.contextUsage}
                quota={c.quota}
                refreshingQuota={c.refreshingQuota}
                onRefreshQuota={c.refreshQuota}
                onClose={() => setActiveDock(null)}
              />
            )}

            {effectiveDock === 'loops' && (
              <LoopsPanel
                loops={c.loops}
                onCreate={c.createLoop}
                onToggle={c.toggleLoop}
                onRunNow={c.runLoopNow}
                onDelete={c.deleteLoop}
                onClose={() => setActiveDock(null)}
              />
            )}

            {effectiveDock === 'plugins' && (
              <PluginsPanel
                workspace={c.workspace}
                cliPlugins={c.cliPlugins}
                pluginsBusy={c.pluginsBusy}
                onSaveOAuthClient={c.saveWorkspaceOAuthClient}
                onImportOAuthJson={c.importWorkspaceOAuthJson}
                onClearOAuthClient={c.clearWorkspaceOAuthClient}
                onConnectServices={c.connectWorkspaceServices}
                onDisconnect={c.disconnectWorkspace}
                onTestService={c.testWorkspaceService}
                onRefreshPlugins={c.refreshCliPlugins}
                onTogglePlugin={c.toggleCliPlugin}
                onInstallPlugin={c.installCliPlugin}
                onClose={() => setActiveDock(null)}
              />
            )}

            {effectiveDock === 'tweaks' && (
              <TweakPanel
                settings={c.settings}
                currentModel={c.currentModel}
                models={c.models}
                currentThoughtLevel={c.currentThoughtLevel}
                thoughtLevels={c.thoughtLevels}
                sessions={c.sessions}
                sessionId={c.sessionId}
                canLogout={c.canLogout}
                onUpdate={c.updateSettings}
                onReset={c.resetSettings}
                onUploadWallpaper={c.uploadWallpaper}
                onUploadAvatar={c.uploadAvatar}
                onPreviewMood={c.previewMood}
                onTestVoice={c.testVoice}
                onSetModel={c.setModel}
                onSetThoughtLevel={c.setThoughtLevel}
                onNewSession={c.startNewSession}
                onLoadSession={(sid) => {
                  c.loadSession(sid);
                  setActiveDock('transcript');
                }}
                onLogout={() => {
                  setActiveDock(null);
                  c.logout();
                }}
                onClose={() => setActiveDock(null)}
              />
            )}
          </section>
        )}
      </main>

      <AuthGate
        authPrompt={c.authPrompt}
        setupPrompt={c.setupPrompt}
        onAuthenticate={c.authenticate}
        onRetryConnect={c.retryConnect}
      />
    </div>
  );
}
