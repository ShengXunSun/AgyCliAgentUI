import { useEffect, useRef } from 'react';
import type { AvatarMood, MouthVowel, TurnPhase } from '@astra/shared';
import type { AvatarTransformConfig } from '../avatar/AvatarAdapter.js';
import { SpriteAvatarAdapter } from '../avatar/SpriteAvatarAdapter.js';

export interface StageAvatarProps {
  readonly avatarUrl: string;
  readonly transform: AvatarTransformConfig;
  readonly mood: AvatarMood;
  readonly phase: TurnPhase;
  readonly activeTool: string | null;
  readonly subscribeMouth: (cb: (amount: number, vowel?: MouthVowel) => void) => () => void;
  readonly onPetClick: () => void;
}

export function StageAvatar(props: StageAvatarProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef<SpriteAvatarAdapter | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const adapter = new SpriteAvatarAdapter();
    adapter.mount(host);
    adapter.setImageSource(props.avatarUrl);
    adapter.setTransform(props.transform);
    adapter.setMood(props.mood);
    adapter.setClickHandler(props.onPetClick);
    adapterRef.current = adapter;

    const unsubMouth = props.subscribeMouth((amount, vowel) => {
      adapter.setMouth(amount, vowel);
    });

    const onPointerMove = (ev: MouseEvent) => {
      const nx = (ev.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (ev.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      adapter.setPointerTarget(nx, ny);
    };
    window.addEventListener('mousemove', onPointerMove, { passive: true });

    return () => {
      window.removeEventListener('mousemove', onPointerMove);
      unsubMouth();
      adapter.dispose();
      adapterRef.current = null;
    };
  }, [props.subscribeMouth]);

  useEffect(() => {
    adapterRef.current?.setImageSource(props.avatarUrl);
  }, [props.avatarUrl]);

  useEffect(() => {
    adapterRef.current?.setTransform(props.transform);
  }, [props.transform]);

  useEffect(() => {
    adapterRef.current?.setMood(props.mood);
  }, [props.mood]);

  useEffect(() => {
    adapterRef.current?.setClickHandler(props.onPetClick);
  }, [props.onPetClick]);

  return (
    <div className="stage-avatar-container">
      <div ref={hostRef} className="stage-avatar-host" />
      {(props.phase === 'thinking' || props.activeTool) && (
        <div className="avatar-activity-chip">
          <span className="spinner-dot" />
          <span>{props.activeTool ? `Using ${props.activeTool}` : 'Thinking...'}</span>
        </div>
      )}
    </div>
  );
}
