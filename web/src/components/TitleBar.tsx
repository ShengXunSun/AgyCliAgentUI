import type { TurnPhase } from '@astra/shared';

interface AstraWindowBridge {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
}

declare global {
  interface Window {
    astraWindow?: AstraWindowBridge;
  }
}

export interface TitleBarProps {
  readonly connected: boolean;
  readonly tierName: string;
  readonly currentModel: string;
  readonly phase: TurnPhase;
  readonly capabilities: {
    readonly gcalendar: boolean;
    readonly gdrive: boolean;
    readonly schedule: boolean;
  };
  readonly muted: boolean;
  readonly chatOpen: boolean;
  readonly loopsOpen: boolean;
  readonly tweaksOpen: boolean;
  readonly loopCount: number;
  onToggleMute(): void;
  onToggleChat(): void;
  onToggleLoops(): void;
  onToggleTweaks(): void;
}

const PHASE_LABEL: Record<TurnPhase, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  awaiting_permission: 'Needs Approval',
  speaking: 'Speaking',
};

export function TitleBar(props: TitleBarProps) {
  const isElectron = typeof window !== 'undefined' && window.astraWindow !== undefined;

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <span className={`status-dot ${props.connected ? 'online' : 'offline'}`} />
        <span className="brand-name">Astra Companion</span>
        <span className="pill subtle">{props.tierName}</span>
        <span className="pill model-pill">{props.currentModel}</span>
        <span className={`pill phase-pill phase-${props.phase}`}>
          {PHASE_LABEL[props.phase]}
        </span>
        {props.capabilities.gcalendar && <span className="pill cap-pill">Calendar</span>}
        {props.capabilities.gdrive && <span className="pill cap-pill">Drive</span>}
      </div>

      <div className="titlebar-actions">
        <button
          type="button"
          className={`tb-btn ${props.muted ? 'active-warn' : ''}`}
          onClick={props.onToggleMute}
          title="Mute or unmute bibibobo audio"
        >
          {props.muted ? 'Muted' : 'Audio On'}
        </button>
        <button
          type="button"
          className={`tb-btn ${props.chatOpen ? 'active' : ''}`}
          onClick={props.onToggleChat}
        >
          Transcript
        </button>
        <button
          type="button"
          className={`tb-btn ${props.loopsOpen ? 'active' : ''}`}
          onClick={props.onToggleLoops}
        >
          Loops ({props.loopCount})
        </button>
        <button
          type="button"
          className={`tb-btn ${props.tweaksOpen ? 'active' : ''}`}
          onClick={props.onToggleTweaks}
        >
          Tweaks
        </button>

        {isElectron && (
          <div className="win-controls">
            <button
              type="button"
              className="win-btn"
              onClick={() => window.astraWindow?.minimize()}
              aria-label="Minimize"
            >
              _
            </button>
            <button
              type="button"
              className="win-btn"
              onClick={() => window.astraWindow?.toggleMaximize()}
              aria-label="Maximize"
            >
              []
            </button>
            <button
              type="button"
              className="win-btn win-close"
              onClick={() => window.astraWindow?.close()}
              aria-label="Close"
            >
              x
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
