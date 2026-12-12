import type { AvatarMood, MouthVowel } from '@astra/shared';
import type { AvatarAdapter, AvatarTransformConfig } from './AvatarAdapter.js';

const MOOD_GLOW: Record<AvatarMood, string> = {
  neutral: 'rgba(139, 92, 246, 0.42)',
  happy: 'rgba(244, 114, 182, 0.56)',
  thinking: 'rgba(56, 189, 248, 0.52)',
  surprised: 'rgba(250, 204, 21, 0.56)',
  apologetic: 'rgba(129, 140, 248, 0.36)',
};

export class SpriteAvatarAdapter implements AvatarAdapter {
  private container: HTMLElement | null = null;
  private wrapper: HTMLDivElement | null = null;
  private img: HTMLImageElement | null = null;
  private aura: HTMLDivElement | null = null;

  private mood: AvatarMood = 'neutral';
  private targetMouth = 0;
  private smoothMouth = 0;
  private activeVowel: MouthVowel = 'aa';
  private pointerX = 0;
  private pointerY = 0;
  private smoothX = 0;
  private smoothY = 0;
  private moodPulse = 0;
  private rafId: number | null = null;
  private startTime = performance.now();
  private clickHandler: (() => void) | null = null;

  private transform: AvatarTransformConfig = {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    bounceIntensity: 1,
    auraIntensity: 0.8,
  };

  public mount(container: HTMLElement): void {
    this.container = container;
    container.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.className = 'sprite-avatar-wrapper';

    const aura = document.createElement('div');
    aura.className = 'sprite-avatar-aura';

    const img = document.createElement('img');
    img.className = 'sprite-avatar-image';
    img.alt = 'Companion avatar';
    img.draggable = false;
    img.addEventListener('click', () => {
      this.moodPulse = 1;
      this.clickHandler?.();
    });

    wrapper.appendChild(aura);
    wrapper.appendChild(img);
    container.appendChild(wrapper);

    this.wrapper = wrapper;
    this.aura = aura;
    this.img = img;
    this.startTime = performance.now();
    this.startLoop();
  }

  public setImageSource(url: string): void {
    if (this.img) {
      this.img.src = url;
    }
  }

  public setTransform(config: AvatarTransformConfig): void {
    this.transform = config;
  }

  public setMood(mood: AvatarMood): void {
    if (this.mood !== mood) {
      this.mood = mood;
      this.moodPulse = 1;
    }
  }

  public setMouth(amount: number, vowel: MouthVowel = 'aa'): void {
    this.targetMouth = Math.max(0, Math.min(1, amount));
    this.activeVowel = vowel;
  }

  public setPointerTarget(nx: number, ny: number): void {
    this.pointerX = Math.max(-1, Math.min(1, nx));
    this.pointerY = Math.max(-1, Math.min(1, ny));
  }

  public setClickHandler(handler: (() => void) | null): void {
    this.clickHandler = handler;
  }

  public dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.container) {
      this.container.innerHTML = '';
    }
    this.container = null;
    this.wrapper = null;
    this.img = null;
    this.aura = null;
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (!this.wrapper || !this.img || !this.aura) return;

      const t = (now - this.startTime) / 1000;
      this.smoothMouth += (this.targetMouth - this.smoothMouth) * 0.28;
      this.smoothX += (this.pointerX - this.smoothX) * 0.08;
      this.smoothY += (this.pointerY - this.smoothY) * 0.08;
      this.moodPulse *= 0.9;

      const bounceMult = this.transform.bounceIntensity;
      const idleFloat = Math.sin(t * 1.9) * 5;
      const idleBreathScale = 1 + Math.sin(t * 1.9 - 0.6) * 0.008;

      const vowelTilt =
        this.activeVowel === 'ee' || this.activeVowel === 'ih'
          ? 1.4
          : this.activeVowel === 'ou' || this.activeVowel === 'oh'
            ? -1.4
            : 0.4;

      const talkHop = -this.smoothMouth * 15 * bounceMult;
      const talkStretchY = 1 + this.smoothMouth * 0.028 * bounceMult;
      const talkSquashX = 1 - this.smoothMouth * 0.014 * bounceMult;
      const talkTilt = this.smoothMouth * vowelTilt * bounceMult;

      const thinkingSway = this.mood === 'thinking' ? Math.sin(t * 2.8) * 1.6 : 0;
      const happyPop = this.mood === 'happy' ? -this.moodPulse * 14 : 0;
      const surprisedPop = this.mood === 'surprised' ? this.moodPulse * 0.045 : 0;

      const parallaxX = this.smoothX * 10;
      const parallaxY = this.smoothY * 6;
      const rotZ = talkTilt + thinkingSway + this.smoothX * 1.1;

      const totalX = this.transform.offsetX + parallaxX;
      const totalY = this.transform.offsetY + idleFloat + talkHop + happyPop + parallaxY;
      const scaleX = this.transform.scale * idleBreathScale * talkSquashX + surprisedPop;
      const scaleY = this.transform.scale * idleBreathScale * talkStretchY + surprisedPop;

      this.wrapper.style.transform = `translate3d(${totalX.toFixed(1)}px, ${totalY.toFixed(1)}px, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)}) rotate(${rotZ.toFixed(2)}deg)`;

      const glowColor = MOOD_GLOW[this.mood];
      const glowStrength = (18 + this.smoothMouth * 26) * this.transform.auraIntensity;
      this.img.style.filter = `drop-shadow(0 14px 28px rgba(7, 9, 22, 0.62)) drop-shadow(0 0 ${glowStrength.toFixed(1)}px ${glowColor})`;

      const auraOpacity = Math.min(1, (0.28 + this.smoothMouth * 0.55) * this.transform.auraIntensity);
      this.aura.style.opacity = auraOpacity.toFixed(3);
      this.aura.style.background = `radial-gradient(circle, ${glowColor} 0%, rgba(0, 0, 0, 0) 68%)`;
      this.aura.style.transform = `scale(${(0.95 + this.smoothMouth * 0.25).toFixed(3)})`;
    };
    this.rafId = requestAnimationFrame(tick);
  }
}
