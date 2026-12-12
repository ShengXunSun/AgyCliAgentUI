import { describe, expect, it } from 'vitest';
import { INITIAL_TURN_STATE, reduceTurnState } from '../src/turnMachine.js';

describe('reduceTurnState', () => {
  it('transitions from idle through thinking, permission, speaking, and back to idle', () => {
    let s = reduceTurnState(INITIAL_TURN_STATE, { kind: 'prompt_sent', turnId: 't1' });
    expect(s.phase).toBe('thinking');
    expect(s.activeTurnId).toBe('t1');

    s = reduceTurnState(s, {
      kind: 'permission_requested',
      request: {
        requestId: 'p1',
        title: 'Create event',
        description: 'Add meeting to calendar',
        options: [{ optionId: 'allow', name: 'Allow' }],
      },
    });
    expect(s.phase).toBe('awaiting_permission');
    expect(s.pendingPermission?.requestId).toBe('p1');

    s = reduceTurnState(s, { kind: 'permission_decided' });
    expect(s.phase).toBe('thinking');
    expect(s.pendingPermission).toBeNull();

    s = reduceTurnState(s, { kind: 'speech_started' });
    expect(s.phase).toBe('speaking');

    s = reduceTurnState(s, { kind: 'turn_finished', hasPendingAudio: true });
    expect(s.phase).toBe('speaking');
    expect(s.activeTurnId).toBeNull();

    s = reduceTurnState(s, { kind: 'speech_drained' });
    expect(s.phase).toBe('idle');
    expect(s.mood).toBe('neutral');
  });

  it('ignores permission_requested when idle and clears everything on barge_in_stop', () => {
    const ignored = reduceTurnState(INITIAL_TURN_STATE, {
      kind: 'permission_requested',
      request: {
        requestId: 'p2',
        title: 'Edit file',
        description: 'Edit drive file',
        options: [{ optionId: 'allow', name: 'Allow' }],
      },
    });
    expect(ignored.phase).toBe('idle');

    const speaking = reduceTurnState(
      reduceTurnState(INITIAL_TURN_STATE, { kind: 'prompt_sent', turnId: 't2' }),
      { kind: 'speech_started' },
    );
    const stopped = reduceTurnState(speaking, { kind: 'barge_in_stop' });
    expect(stopped).toEqual(INITIAL_TURN_STATE);
  });
});
