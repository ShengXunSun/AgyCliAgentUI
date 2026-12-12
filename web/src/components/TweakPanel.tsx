import { useState } from 'react';
import type { AvatarMood, LayoutPreset, ModelOption, SessionSummary } from '@astra/shared';
import type { VoicePresetName } from '../audio/bibibobo.js';
import type { CompanionSettings } from '../hooks/useCompanion.js';

export interface TweakPanelProps {
  readonly settings: CompanionSettings;
  readonly currentModel: string;
  readonly models: readonly ModelOption[];
  readonly currentThoughtLevel: string;
  readonly thoughtLevels: readonly ModelOption[];
  readonly sessions: readonly SessionSummary[];
  readonly sessionId: string;
  readonly canLogout: boolean;
  onUpdate(patch: Partial<CompanionSettings>): void;
  onReset(): void;
  onUploadWallpaper(file: File): Promise<void>;
  onUploadAvatar(file: File): Promise<void>;
  onPreviewMood(mood: AvatarMood): void;
  onTestVoice(sample: string): void;
  onSetModel(model: string): void;
  onSetThoughtLevel(level: string): void;
  onNewSession(): void;
  onLoadSession(sessionId: string): void;
  onLogout(): void;
  onClose(): void;
}

type TweakTab = 'stage' | 'avatar' | 'voice' | 'agent';

const MOODS: readonly AvatarMood[] = ['neutral', 'happy', 'thinking', 'surprised', 'apologetic'];

export function TweakPanel(props: TweakPanelProps) {
  const [tab, setTab] = useState<TweakTab>('voice');
  const { settings } = props;

  return (
    <aside className="side-drawer tweaks-drawer" aria-label="Tweak Studio">
      <div className="drawer-header">
        <h2>Tweak Studio</h2>
        <div className="drawer-header-actions">
          <button type="button" className="btn-ghost" onClick={props.onReset}>
            Reset
          </button>
          <button type="button" className="btn-ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="tab-strip">
        {(['stage', 'avatar', 'voice', 'agent'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={`tab-btn ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'stage'
              ? 'Stage'
              : t === 'avatar'
                ? 'Avatar'
                : t === 'voice'
                  ? 'Voice'
                  : 'Agent'}
          </button>
        ))}
      </div>

      <div className="drawer-body">
        {tab === 'stage' && (
          <div className="control-group">
            <label className="field-label">Layout preset</label>
            <div className="segmented">
              {(['stage', 'split', 'compact'] as LayoutPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={settings.layout === preset ? 'active' : ''}
                  onClick={() => props.onUpdate({ layout: preset })}
                >
                  {preset}
                </button>
              ))}
            </div>

            <label className="field-label">Background image</label>
            <div className="row-actions">
              <label className="btn-primary file-btn">
                Upload image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void props.onUploadWallpaper(file);
                  }}
                />
              </label>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  props.onUpdate({ wallpaper: { ...settings.wallpaper, imageUrl: null } })
                }
              >
                Celestial default
              </button>
            </div>

            <label className="slider-row">
              <span>Background blur ({settings.wallpaper.blurPx}px)</span>
              <input
                type="range"
                min={0}
                max={24}
                step={1}
                value={settings.wallpaper.blurPx}
                onChange={(e) =>
                  props.onUpdate({
                    wallpaper: { ...settings.wallpaper, blurPx: Number(e.target.value) },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Background dimming ({Math.round(settings.wallpaper.dimOpacity * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.05}
                value={settings.wallpaper.dimOpacity}
                onChange={(e) =>
                  props.onUpdate({
                    wallpaper: { ...settings.wallpaper, dimOpacity: Number(e.target.value) },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Panel glass opacity ({Math.round(settings.glassOpacity * 100)}%)</span>
              <input
                type="range"
                min={0.2}
                max={0.92}
                step={0.04}
                value={settings.glassOpacity}
                onChange={(e) => props.onUpdate({ glassOpacity: Number(e.target.value) })}
              />
            </label>

            <label className="toggle-row">
              <span>Show stage subtitle caption</span>
              <input
                type="checkbox"
                checked={settings.showSubtitles}
                onChange={(e) => props.onUpdate({ showSubtitles: e.target.checked })}
              />
            </label>
          </div>
        )}

        {tab === 'avatar' && (
          <div className="control-group">
            <label className="field-label">Character image (reactive PNG adapter)</label>
            <div className="row-actions">
              <label className="btn-primary file-btn">
                Replace PNG
                <input
                  type="file"
                  accept="image/png,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void props.onUploadAvatar(file);
                  }}
                />
              </label>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => props.onUpdate({ avatarUrl: '/assets/avatar-default.png' })}
              >
                Default avatar
              </button>
            </div>

            <label className="slider-row">
              <span>Scale ({settings.avatarTransform.scale.toFixed(2)}x)</span>
              <input
                type="range"
                min={0.6}
                max={1.5}
                step={0.02}
                value={settings.avatarTransform.scale}
                onChange={(e) =>
                  props.onUpdate({
                    avatarTransform: {
                      ...settings.avatarTransform,
                      scale: Number(e.target.value),
                    },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Horizontal offset ({settings.avatarTransform.offsetX}px)</span>
              <input
                type="range"
                min={-260}
                max={260}
                step={4}
                value={settings.avatarTransform.offsetX}
                onChange={(e) =>
                  props.onUpdate({
                    avatarTransform: {
                      ...settings.avatarTransform,
                      offsetX: Number(e.target.value),
                    },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Vertical offset ({settings.avatarTransform.offsetY}px)</span>
              <input
                type="range"
                min={-160}
                max={180}
                step={4}
                value={settings.avatarTransform.offsetY}
                onChange={(e) =>
                  props.onUpdate({
                    avatarTransform: {
                      ...settings.avatarTransform,
                      offsetY: Number(e.target.value),
                    },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Talk bounce ({settings.avatarTransform.bounceIntensity.toFixed(2)}x)</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={settings.avatarTransform.bounceIntensity}
                onChange={(e) =>
                  props.onUpdate({
                    avatarTransform: {
                      ...settings.avatarTransform,
                      bounceIntensity: Number(e.target.value),
                    },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Aura glow ({Math.round(settings.avatarTransform.auraIntensity * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={1.4}
                step={0.05}
                value={settings.avatarTransform.auraIntensity}
                onChange={(e) =>
                  props.onUpdate({
                    avatarTransform: {
                      ...settings.avatarTransform,
                      auraIntensity: Number(e.target.value),
                    },
                  })
                }
              />
            </label>

            <label className="field-label">Preview mood animation</label>
            <div className="chip-grid">
              {MOODS.map((mood) => (
                <button
                  key={mood}
                  type="button"
                  className="btn-secondary"
                  onClick={() => props.onPreviewMood(mood)}
                >
                  {mood}
                </button>
              ))}
            </div>

            <p className="hint-text">
              Rendered through AvatarAdapter. Swapping in a VRM 3D or Live2D Cubism renderer later
              replaces only this adapter module.
            </p>
          </div>
        )}

        {tab === 'voice' && (
          <div className="control-group">
            <label className="field-label">bibibobo voice preset</label>
            <div className="segmented">
              {(['astra', 'fish', 'lumo'] as VoicePresetName[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={settings.voice.preset === preset ? 'active' : ''}
                  onClick={() =>
                    props.onUpdate({ voice: { ...settings.voice, preset } })
                  }
                >
                  {preset}
                </button>
              ))}
            </div>

            <label className="toggle-row highlight-toggle">
              <div>
                <strong>English syllable splitter</strong>
                <span className="toggle-sub">
                  Splits long English words into syllable blips instead of 1 blip per word
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.voice.splitEnglishSyllables}
                onChange={(e) =>
                  props.onUpdate({
                    voice: { ...settings.voice, splitEnglishSyllables: e.target.checked },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Pitch shift ({settings.voice.pitchShift > 0 ? '+' : ''}{settings.voice.pitchShift} st)</span>
              <input
                type="range"
                min={-6}
                max={6}
                step={1}
                value={settings.voice.pitchShift}
                onChange={(e) =>
                  props.onUpdate({
                    voice: { ...settings.voice, pitchShift: Number(e.target.value) },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Cadence step ({settings.voice.step.toFixed(3)}s)</span>
              <input
                type="range"
                min={0.075}
                max={0.22}
                step={0.005}
                value={settings.voice.step}
                onChange={(e) =>
                  props.onUpdate({
                    voice: { ...settings.voice, step: Number(e.target.value) },
                  })
                }
              />
            </label>

            <label className="slider-row">
              <span>Volume ({Math.round(settings.voice.volume * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.voice.volume}
                onChange={(e) =>
                  props.onUpdate({
                    voice: { ...settings.voice, volume: Number(e.target.value) },
                  })
                }
              />
            </label>

            <div className="row-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  props.onTestVoice(
                    'Hello! Extraordinary congratulations on your presentation. Ready for tomorrow?',
                  )
                }
              >
                Test English voice
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => props.onTestVoice('你好呀！今天的日程都安排好了吗？')}
              >
                Test Chinese
              </button>
            </div>
          </div>
        )}

        {tab === 'agent' && (
          <div className="control-group">
            <label className="field-label">Model (via agy acp)</label>
            <select
              className="select-input"
              value={props.currentModel}
              onChange={(e) => props.onSetModel(e.target.value)}
            >
              {props.models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name}
                </option>
              ))}
            </select>

            <label className="field-label">Thinking level</label>
            <select
              className="select-input"
              value={props.currentThoughtLevel}
              onChange={(e) => props.onSetThoughtLevel(e.target.value)}
            >
              {props.thoughtLevels.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.name}
                </option>
              ))}
            </select>

            <div className="row-actions">
              <button type="button" className="btn-primary" onClick={props.onNewSession}>
                New conversation
              </button>
              {props.canLogout && (
                <button type="button" className="btn-secondary" onClick={props.onLogout}>
                  Sign out / Switch account
                </button>
              )}
            </div>

            <label className="field-label">Recent agy sessions</label>
            <div className="session-list">
              {props.sessions.length === 0 ? (
                <p className="hint-text">No previous CLI sessions found in this folder.</p>
              ) : (
                props.sessions.map((s) => (
                  <button
                    key={s.sessionId}
                    type="button"
                    className={`session-item ${s.sessionId === props.sessionId ? 'active' : ''}`}
                    onClick={() => props.onLoadSession(s.sessionId)}
                  >
                    <span className="session-title">{s.title}</span>
                    <span className="session-id">{s.sessionId.slice(0, 8)}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
