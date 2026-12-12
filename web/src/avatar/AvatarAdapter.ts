import type { AvatarMood, MouthVowel } from '@astra/shared';

export interface AvatarTransformConfig {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly bounceIntensity: number;
  readonly auraIntensity: number;
}

export interface AvatarAdapter {
  mount(container: HTMLElement): void;
  setImageSource(url: string): void;
  setTransform(config: AvatarTransformConfig): void;
  setMood(mood: AvatarMood): void;
  setMouth(amount: number, vowel?: MouthVowel): void;
  setPointerTarget(nx: number, ny: number): void;
  setClickHandler(handler: (() => void) | null): void;
  dispose(): void;
}
