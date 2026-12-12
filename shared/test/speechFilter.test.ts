import { describe, expect, it } from 'vitest';
import {
  DualChannelStreamParser,
  sanitizeForSpeech,
  splitEnglishWordToSyllables,
  tokenizeForBibibobo,
} from '../src/speechFilter.js';

describe('DualChannelStreamParser', () => {
  it('extracts mood cues, strips code fences and URLs, and splits sentences across chunks', () => {
    const parser = new DualChannelStreamParser();

    const first = parser.push('[mood:happy] Hello! Check https://docs.google.com/doc/1 for ');
    expect(first.moods).toEqual(['happy']);
    expect(first.displayText).toBe('Hello! Check https://docs.google.com/doc/1 for ');
    expect(first.speakableSentences).toEqual(['Hello!']);

    const second = parser.push('details.\n```ts\nconst secret = 42;\n```\nReady for tomorrow? See you soon');
    expect(second.speakableSentences).toEqual(['Check for details.', 'Ready for tomorrow?']);

    const flushed = parser.flush();
    expect(flushed).toEqual(['See you soon']);
  });

  it('splits multi-syllable English words when syllable splitter is enabled and keeps contractions intact', () => {
    expect(splitEnglishWordToSyllables('congratulations').length).toBeGreaterThanOrEqual(4);
    expect(splitEnglishWordToSyllables('cat')).toEqual(['cat']);

    const stock = tokenizeForBibibobo("I don't know congratulations", {
      splitEnglishSyllables: false,
    });
    expect(stock).toEqual(['I', 'dont', 'know', 'congratulations']);

    const syllabic = tokenizeForBibibobo("I don't know congratulations", {
      splitEnglishSyllables: true,
    });
    expect(syllabic.length).toBeGreaterThan(stock.length);
  });

  it('strips markdown formatting cleanly from speech text', () => {
    expect(sanitizeForSpeech('**Meeting** at [Calendar](https://calendar.google.com) `3pm`')).toBe(
      'Meeting at Calendar',
    );
  });
});
