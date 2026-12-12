import type { MouthVowel } from '@astra/shared';
import { synthBibibobo, type BlipCue } from './bibibobo.js';
import type { VoiceOutput, VoiceSettings } from './VoiceOutput.js';

interface QueuedUtterance {
  readonly text: string;
}

export class BibiboboVoiceOutput implements VoiceOutput {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuf = new Float32Array(256);

  private settings: VoiceSettings;
  private queue: QueuedUtterance[] = [];
  private activeSource: AudioBufferSourceNode | null = null;
  private activeStartTime = 0;
  private activeCues: readonly BlipCue[] = [];
  private rafId: number | null = null;
  private playing = false;

  private readonly startListeners = new Set<() => void>();
  private readonly mouthListeners = new Set<(amount: number, vowel?: MouthVowel) => void>();
  private readonly idleListeners = new Set<() => void>();

  public constructor(initial: VoiceSettings) {
    this.settings = initial;
  }

  public updateSettings(settings: VoiceSettings): void {
    this.settings = settings;
    if (this.gainNode) {
      this.gainNode.gain.value = settings.muted ? 0 : settings.volume;
    }
  }

  public enqueue(sentence: string): void {
    const trimmed = sentence.trim();
    if (trimmed.length === 0) return;
    this.queue.push({ text: trimmed });
    if (!this.playing) {
      this.pumpQueue();
    }
  }

  public interrupt(): void {
    this.queue = [];
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.activeSource = null;
    }
    this.stopMouthLoop();
    this.emitMouth(0, 'aa');
    if (this.playing) {
      this.playing = false;
      this.emitIdle();
    }
  }

  public isBusy(): boolean {
    return this.playing || this.queue.length > 0;
  }

  public onStart(cb: () => void): () => void {
    this.startListeners.add(cb);
    return () => this.startListeners.delete(cb);
  }

  public onMouthFrame(cb: (amount: number, vowel?: MouthVowel) => void): () => void {
    this.mouthListeners.add(cb);
    return () => this.mouthListeners.delete(cb);
  }

  public onIdle(cb: () => void): () => void {
    this.idleListeners.add(cb);
    return () => this.idleListeners.delete(cb);
  }

  public dispose(): void {
    this.interrupt();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.gainNode = null;
      this.analyser = null;
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyserBuf = new Float32Array(this.analyser.fftSize);
      this.gainNode.gain.value = this.settings.muted ? 0 : this.settings.volume;
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private pumpQueue(): void {
    const next = this.queue.shift();
    if (!next) {
      this.stopMouthLoop();
      this.emitMouth(0, 'aa');
      if (this.playing) {
        this.playing = false;
        this.emitIdle();
      }
      return;
    }

    const synthesized = synthBibibobo(next.text, {
      voice: this.settings.preset,
      pitchShift: this.settings.pitchShift,
      step: this.settings.step,
      splitEnglishSyllables: this.settings.splitEnglishSyllables,
    });

    if (synthesized.samples.length === 0) {
      this.pumpQueue();
      return;
    }

    const ctx = this.ensureAudioContext();
    if (!ctx || !this.gainNode) {
      this.pumpQueue();
      return;
    }

    if (!this.playing) {
      this.playing = true;
      for (const cb of this.startListeners) cb();
    }

    const audioBuffer = ctx.createBuffer(1, synthesized.samples.length, synthesized.sampleRate);
    audioBuffer.copyToChannel(new Float32Array(synthesized.samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.gainNode);

    this.activeSource = source;
    this.activeStartTime = ctx.currentTime;
    this.activeCues = synthesized.cues;

    source.onended = () => {
      if (this.activeSource === source) {
        this.activeSource = null;
        this.pumpQueue();
      }
    };

    source.start();
    this.startMouthLoop();
  }

  private startMouthLoop(): void {
    if (this.rafId !== null) return;
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      if (!this.ctx || !this.playing) return;

      const elapsed = this.ctx.currentTime - this.activeStartTime;
      const cue = this.activeCues.find((c) => elapsed >= c.startSec && elapsed <= c.endSec);

      let rms = 0;
      if (this.analyser && !this.settings.muted) {
        this.analyser.getFloatTimeDomainData(this.analyserBuf);
        let sum = 0;
        for (let i = 0; i < this.analyserBuf.length; i++) {
          const s = this.analyserBuf[i] ?? 0;
          sum += s * s;
        }
        rms = Math.min(1, Math.sqrt(sum / this.analyserBuf.length) * 5.2);
      } else if (cue) {
        rms = 0.65;
      }

      this.emitMouth(cue ? Math.max(rms, 0.25) : rms * 0.4, cue?.vowel ?? 'aa');
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopMouthLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private emitMouth(amount: number, vowel?: MouthVowel): void {
    const clamped = Math.max(0, Math.min(1, amount));
    for (const cb of this.mouthListeners) cb(clamped, vowel);
  }

  private emitIdle(): void {
    for (const cb of this.idleListeners) cb();
  }
}
