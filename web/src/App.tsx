import { useState } from 'react';
import { AuthGate } from './components/AuthGate.js';
import { BackgroundLayer } from './components/BackgroundLayer.js';
import { ChatTranscript, ComposerBar } from './components/ChatPanel.js';
import { LoopsPanel } from './components/LoopsPanel.js';
import { PermissionCard } from './components/PermissionCard.js';
import { StageAvatar } from './components/StageAvatar.js';
import { TitleBar } from './components/TitleBar.js';
import { TweakPanel } from './components/TweakPanel.js';
import { useCompanion } from './hooks/useCompanion.js';

export function App() {
  const c = useCompanion();
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [loopsOpen, setLoopsOpen] = useState(false);
  const [tweaksOpen, setTweaksOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const showTranscriptInline = c.settings.layout === 'split' || c.settings.layout === 'compact';
  const transcriptVisible = showTranscriptInline || chatDrawerOpen;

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
        currentModel={c.currentModel}
        phase={c.turnState.phase}
        capabilities={c.capabilities}
        muted={c.settings.voice.muted}
        chatOpen={transcriptVisible}
        loopsOpen={loopsOpen}
        tweaksOpen={tweaksOpen}
        loopCount={c.loops.length}
        onToggleMute={() =>
          c.updateSettings({
            voice: { ...c.settings.voice, muted: !c.settings.voice.muted },
          })
        }
        onToggleChat={() => {
          if (showTranscriptInline) {
            c.updateSettings({ layout: 'stage' });
            setChatDrawerOpen(false);
          } else {
            setChatDrawerOpen((v) => !v);
          }
        }}
        onToggleLoops={() => {
          setLoopsOpen((v) => !v);
          setTweaksOpen(false);
        }}
        onToggleTweaks={() => {
          setTweaksOpen((v) => !v);
          setLoopsOpen(false);
        }}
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

      <main className="workspace-main">
        <section className="stage-column">
          <StageAvatar
            avatarUrl={c.settings.avatarUrl}
            transform={c.settings.avatarTransform}
            mood={c.turnState.mood}
            phase={c.turnState.phase}
            activeTool={c.turnState.activeTool}
            subscribeMouth={c.subscribeMouth}
          />

          {c.settings.showSubtitles && c.subtitle && c.settings.layout === 'stage' && (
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

          {c.settings.layout === 'stage' && (
            <div className="stage-composer-wrap">
              <ComposerBar
                phase={c.turnState.phase}
                glassOpacity={c.settings.glassOpacity}
                onSend={c.sendPrompt}
                onStop={c.bargeInStop}
              />
            </div>
          )}
        </section>

        {transcriptVisible && (
          <section
            className={`chat-column ${showTranscriptInline ? 'inline' : 'floating-drawer'}`}
          >
            <ChatTranscript
              messages={c.messages}
              glassOpacity={c.settings.glassOpacity}
            />
            {showTranscriptInline && (
              <ComposerBar
                phase={c.turnState.phase}
                glassOpacity={c.settings.glassOpacity}
                onSend={c.sendPrompt}
                onStop={c.bargeInStop}
              />
            )}
          </section>
        )}
      </main>

      {tweaksOpen && (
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
          onLoadSession={c.loadSession}
          onLogout={() => {
            setTweaksOpen(false);
            c.logout();
          }}
          onClose={() => setTweaksOpen(false)}
        />
      )}

      {loopsOpen && (
        <LoopsPanel
          loops={c.loops}
          onCreate={c.createLoop}
          onToggle={c.toggleLoop}
          onRunNow={c.runLoopNow}
          onDelete={c.deleteLoop}
          onClose={() => setLoopsOpen(false)}
        />
      )}

      <AuthGate
        authPrompt={c.authPrompt}
        setupPrompt={c.setupPrompt}
        onAuthenticate={c.authenticate}
        onRetryConnect={c.retryConnect}
      />
    </div>
  );
}
