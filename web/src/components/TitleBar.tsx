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

export type DockTab = 'chats' | 'transcript' | 'usage' | 'loops' | 'tweaks';

export interface TitleBarProps {
  readonly connected: boolean;
  readonly tierName: string;
  readonly phase: TurnPhase;
  readonly capabilities: {
    readonly gcalendar: boolean;
    readonly gdrive: boolean;
    readonly schedule: boolean;
  };
  readonly muted: boolean;
  readonly activeDock: DockTab | null;
  readonly chatCount: number;
  readonly loopCount: number;
  onToggleMute(): void;
  onToggleDock(tab: DockTab): void;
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
          {props.muted ? 'Muted' : 'Audio'}
        </button>
        <button
          type="button"
          className={`tb-btn ${props.activeDock === 'chats' ? 'active' : ''}`}
          onClick={() => props.onToggleDock('chats')}
        >
          Chats ({props.chatCount})
        </button>
        <button
          type="button"
          className={`tb-btn ${props.activeDock === 'transcript' ? 'active' : ''}`}
          onClick={() => props.onToggleDock('transcript')}
        >
          Transcript
        </button>
        <button
          type="button"
          className={`tb-btn ${props.activeDock === 'usage' ? 'active' : ''}`}
          onClick={() => props.onToggleDock('usage')}
        >
          Usage
        </button>
        <button
          type="button"
          className={`tb-btn ${props.activeDock === 'loops' ? 'active' : ''}`}
          onClick={() => props.onToggleDock('loops')}
        >
          Loops ({props.loopCount})
        </button>
        <button
          type="button"
          className={`tb-btn ${props.activeDock === 'tweaks' ? 'active' : ''}`}
          onClick={() => props.onToggleDock('tweaks')}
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
