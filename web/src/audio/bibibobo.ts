/**
 * Derived from hakihakii/bibibobo (https://github.com/hakihakii/bibibobo)
 *
 * MIT License
 * Copyright (c) 2026 hakihakii (Lumoswitch)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 */

import { tokenizeForBibibobo, type MouthVowel } from '@astra/shared';

const TAU = Math.PI * 2;
const mtof = (m: number): number => 440 * 2 ** ((m - 69) / 12);

export const VOWELS: readonly (readonly [number, number])[] = [
  [800, 1200],
  [400, 2200],
  [350, 800],
  [600, 1700],
  [300, 2600],
];

export const VOWEL_NAMES: readonly MouthVowel[] = ['aa', 'ee', 'ou', 'oh', 'ih'];

export interface BibiboboVoiceProfile {
  readonly scale: readonly number[];
  readonly formant: number;
  readonly maxDur: number;
  readonly hold: number;
  readonly chirp: number;
  readonly fall: number;
  readonly gain: number;
  readonly step: number;
}

export type VoicePresetName = 'astra' | 'fish' | 'lumo';

export const VOICES: Record<VoicePresetName, BibiboboVoiceProfile> = {
  astra: {
    scale: [74, 76, 79, 81, 83, 86],
    formant: 1.18,
    maxDur: 0.135,
    hold: 0.78,
    chirp: 1.2,
    fall: -0.5,
    gain: 0.16,
    step: 0.125,
  },
  fish: {
    scale: [76, 79, 81, 83, 84],
    formant: 1.25,
    maxDur: 0.13,
    hold: 0.8,
    chirp: 1.5,
    fall: 0,
    gain: 0.16,
    step: 0.13,
  },
  lumo: {
    scale: [62, 64, 67, 69],
    formant: 0.9,
    maxDur: 0.2,
    hold: 0.7,
    chirp: 0,
    fall: -2,
    gain: 0.17,
    step: 0.16,
  },
};

export interface BlipCue {
  readonly startSec: number;
  readonly endSec: number;
  readonly vowel: MouthVowel;
}

export interface BibiboboSynthOptions {
  readonly voice?: VoicePresetName;
  readonly pitchShift?: number;
  readonly step?: number;
  readonly sampleRate?: number;
  readonly gap?: number;
  readonly splitEnglishSyllables?: boolean;
}

export interface BibiboboSynthResult {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly cues: readonly BlipCue[];
}

export function hashToken(token: string): number {
  let h = 7;
  for (const ch of token) {
    h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 9973;
  }
  return h;
}

function createSaw(sampleRate: number): (freq: number) => number {
  let ph = 0;
  return (f: number) => {
    const dt = f / sampleRate;
    ph += dt;
    if (ph >= 1) ph -= 1;
    let v = 2 * ph - 1;
    if (ph < dt) {
      const t = ph / dt;
      v -= t + t - t * t - 1;
    } else if (ph > 1 - dt) {
      const t = (ph - 1) / dt;
      v -= t * t + t + t + 1;
    }
    return v;
  };
}

function createBandpass(sampleRate: number): (x: number, fc: number, q: number) => number {
  let lp = 0;
  let bp = 0;
  return (x: number, fc: number, q: number) => {
    const f = 2 * Math.sin((Math.PI * Math.min(fc, sampleRate / 6)) / sampleRate);
    const hp = x - lp - bp / q;
    bp += f * hp;
    lp += f * bp;
    return bp;
  };
}

function renderBlip(
  out: Float32Array,
  sampleRate: number,
  t: number,
  midi: number,
  dur: number,
  profile: BibiboboVoiceProfile,
  glide: number,
  vowelIndex: number,
): void {
  const osc = createSaw(sampleRate);
  const f1 = createBandpass(sampleRate);
  const f2 = createBandpass(sampleRate);
  const pair = VOWELS[vowelIndex % VOWELS.length] ?? VOWELS[0]!;
  const start = Math.floor(t * sampleRate);
  const count = Math.floor(dur * sampleRate);

  for (let i = 0; i < count && start + i < out.length; i++) {
    const x = i / sampleRate;
    const pitch =
      mtof(midi + glide * (x / dur) + profile.chirp * Math.exp(-x * 30)) *
      (1 + 0.012 * Math.sin(TAU * 6 * x));
    const s = osc(pitch);
    const env = Math.min(1, x * 200) * Math.min(1, (dur - x) * 40);
    out[start + i] =
      (out[start + i] ?? 0) +
      (f1(s, pair[0] * profile.formant, 4) + 0.7 * f2(s, pair[1] * profile.formant, 5)) *
        env *
        profile.gain;
  }
}

export function synthBibibobo(
  text: string,
  options: BibiboboSynthOptions = {},
): BibiboboSynthResult {
  const profile = VOICES[options.voice ?? 'astra'];
  const sampleRate = options.sampleRate ?? 44100;
  const step = options.step ?? profile.step;
  const gap = options.gap ?? 0.2;
  const pitchShift = options.pitchShift ?? 0;
  const splitEnglishSyllables = options.splitEnglishSyllables ?? true;

  const rawSentences = text.match(/[^？?！!。.，,、；;…\n]+[？?！!。.，,、；;…]*/g) ?? [];
  const sentences = rawSentences
    .map((s) => ({
      text: s,
      tokens: tokenizeForBibibobo(s, { splitEnglishSyllables }),
    }))
    .filter((s) => s.tokens.length > 0);

  if (sentences.length === 0) {
    return { samples: new Float32Array(0), sampleRate, cues: [] };
  }

  const totalSec = sentences.reduce((acc, s) => acc + s.tokens.length * step + gap, 0) + 0.3;
  const out = new Float32Array(Math.ceil(totalSec * sampleRate));
  const cues: BlipCue[] = [];

  let cursor = 0.02;
  for (const sentence of sentences) {
    const ask = /[？?]$/.test(sentence.text);
    const shout = /[！!]/.test(sentence.text);
    const sad = /(……|\.\.\.|…)$/.test(sentence.text);

    sentence.tokens.forEach((token, idx) => {
      const isLast = idx === sentence.tokens.length - 1;
      const h = hashToken(token);
      const baseMidi = profile.scale[h % profile.scale.length] ?? 76;
      const midi = baseMidi + pitchShift + (shout ? 3 : 0) - (sad ? 3 : 0);
      const dur = Math.min(step * profile.hold, profile.maxDur) + (isLast && (ask || shout || sad) ? 0.1 : 0);
      const glide = isLast && ask ? 5 : isLast && sad ? -4 : isLast ? profile.fall : 0;
      const blipStart = cursor + idx * step;
      const vowelIndex = h % VOWELS.length;

      renderBlip(out, sampleRate, blipStart, midi, dur, profile, glide, vowelIndex);
      cues.push({
        startSec: blipStart,
        endSec: blipStart + dur,
        vowel: VOWEL_NAMES[vowelIndex] ?? 'aa',
      });
    });

    cursor += sentence.tokens.length * step + gap;
  }

  for (let i = 0; i < out.length; i++) {
    out[i] = Math.tanh((out[i] ?? 0) * 2.4);
  }

  return { samples: out, sampleRate, cues };
}
