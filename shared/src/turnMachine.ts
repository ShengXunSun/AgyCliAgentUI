import type { AvatarMood, PermissionRequest, TurnPhase } from './types.js';

export interface TurnState {
  readonly phase: TurnPhase;
  readonly activeTurnId: string | null;
  readonly mood: AvatarMood;
  readonly pendingPermission: PermissionRequest | null;
  readonly activeTool: string | null;
}

export type TurnEvent =
  | { readonly kind: 'prompt_sent'; readonly turnId: string }
  | { readonly kind: 'permission_requested'; readonly request: PermissionRequest }
  | { readonly kind: 'permission_decided' }
  | { readonly kind: 'tool_started'; readonly toolName: string }
  | { readonly kind: 'speech_started' }
  | { readonly kind: 'speech_drained' }
  | { readonly kind: 'turn_finished'; readonly hasPendingAudio: boolean }
  | { readonly kind: 'mood_updated'; readonly mood: AvatarMood }
  | { readonly kind: 'barge_in_stop' };

export const INITIAL_TURN_STATE: TurnState = {
  phase: 'idle',
  activeTurnId: null,
  mood: 'neutral',
  pendingPermission: null,
  activeTool: null,
};

export function reduceTurnState(state: TurnState, event: TurnEvent): TurnState {
  switch (event.kind) {
    case 'prompt_sent':
      return {
        phase: 'thinking',
        activeTurnId: event.turnId,
        mood: 'thinking',
        pendingPermission: null,
        activeTool: null,
      };

    case 'permission_requested':
      if (state.phase === 'idle') return state;
      return {
        ...state,
        phase: 'awaiting_permission',
        pendingPermission: event.request,
        mood: 'surprised',
      };

    case 'permission_decided':
      if (state.phase !== 'awaiting_permission') return state;
      return {
        ...state,
        phase: 'thinking',
        pendingPermission: null,
        mood: 'thinking',
      };

    case 'tool_started':
      if (state.phase === 'idle') return state;
      return {
        ...state,
        activeTool: event.toolName,
      };

    case 'speech_started':
      if (state.phase === 'awaiting_permission') return state;
      return {
        ...state,
        phase: 'speaking',
      };

    case 'speech_drained':
      if (state.phase !== 'speaking') return state;
      return {
        ...state,
        phase: state.activeTurnId !== null ? 'thinking' : 'idle',
        mood: state.activeTurnId !== null ? state.mood : 'neutral',
      };

    case 'turn_finished':
      if (event.hasPendingAudio && state.phase === 'speaking') {
        return {
          ...state,
          activeTurnId: null,
          pendingPermission: null,
          activeTool: null,
        };
      }
      return {
        ...state,
        phase: 'idle',
        activeTurnId: null,
        pendingPermission: null,
        activeTool: null,
      };

    case 'mood_updated':
      return {
        ...state,
        mood: event.mood,
      };

    case 'barge_in_stop':
      return {
        phase: 'idle',
        activeTurnId: null,
        mood: 'neutral',
        pendingPermission: null,
        activeTool: null,
      };

    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
