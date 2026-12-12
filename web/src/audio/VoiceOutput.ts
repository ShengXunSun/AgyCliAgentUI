import type { MouthVowel } from '@astra/shared';
import type { VoicePresetName } from './bibibobo.js';

export interface VoiceSettings {
  readonly preset: VoicePresetName;
  readonly pitchShift: number;
  readonly step: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly splitEnglishSyllables: boolean;
}

export interface VoiceOutput {
  enqueue(sentence: string): void;
  updateSettings(settings: VoiceSettings): void;
  interrupt(): void;
  isBusy(): boolean;
  onStart(cb: () => void): () => void;
  onMouthFrame(cb: (amount: number, vowel?: MouthVowel) => void): () => void;
  onIdle(cb: () => void): () => void;
  dispose(): void;
}
