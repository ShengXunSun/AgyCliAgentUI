import { describe, expect, it } from 'vitest';
import { synthBibibobo } from '../src/audio/bibibobo.js';

describe('synthBibibobo', () => {
  it('generates more blips for multi-syllable English words when syllable splitting is enabled', () => {
    const sentence = 'Extraordinary congratulations on finishing the presentation!';
    const stock = synthBibibobo(sentence, { splitEnglishSyllables: false });
    const syllabic = synthBibibobo(sentence, { splitEnglishSyllables: true });

    expect(stock.samples.length).toBeGreaterThan(0);
    expect(syllabic.cues.length).toBeGreaterThan(stock.cues.length);
    expect(syllabic.samples.length).toBeGreaterThan(stock.samples.length);
  });

  it('produces empty samples cleanly for blank or symbol-only input', () => {
    const res = synthBibibobo('   ...   ');
    expect(res.samples.length).toBe(0);
    expect(res.cues.length).toBe(0);
  });
});
