import { AvatarMoodSchema, type AvatarMood } from './types.js';

export interface SpeechChunkOutput {
  readonly displayText: string;
  readonly speakableSentences: readonly string[];
  readonly moods: readonly AvatarMood[];
}

const MOOD_TAG_PATTERN = /\[mood:([a-z]+)\]\s*/gi;
const SENTENCE_END_PATTERN = /^([\s\S]*?(?:\.\.\.|……|[.!?。！？\n]+))(\s+|$)/;

export function sanitizeForSpeech(raw: string): string {
  return raw
    .replace(MOOD_TAG_PATTERN, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*_~#>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitEnglishWordToSyllables(word: string): readonly string[] {
  const cleaned = word.replace(/[^A-Za-z0-9]/g, '');
  if (cleaned.length <= 3) {
    return cleaned.length > 0 ? [cleaned] : [];
  }
  if (/^\d+$/.test(cleaned)) {
    return [cleaned];
  }

  const parts = cleaned
    .replace(/([aeiouyAEIOUY]+)([^aeiouyAEIOUY]+)(?=[aeiouyAEIOUY])/g, '$1|$2')
    .split('|')
    .filter((p) => p.length > 0);

  if (parts.length === 0) return [cleaned];

  const merged: string[] = [];
  for (const part of parts) {
    const prev = merged[merged.length - 1];
    if (prev !== undefined && (part.length === 1 || !/[aeiouy]/i.test(part))) {
      merged[merged.length - 1] = prev + part;
    } else {
      merged.push(part);
    }
  }

  return merged.slice(0, 6);
}

export function tokenizeForBibibobo(
  text: string,
  options: { readonly splitEnglishSyllables: boolean },
): readonly string[] {
  const rawTokens = text.match(/[A-Za-z0-9']+|[一-\u9fff]/g) ?? [];
  if (!options.splitEnglishSyllables) {
    return rawTokens.map((t) => t.replace(/'/g, '')).filter((t) => t.length > 0);
  }

  const out: string[] = [];
  for (const token of rawTokens) {
    if (/^[一-\u9fff]$/.test(token)) {
      out.push(token);
      continue;
    }
    const normalized = token.replace(/'/g, '');
    const syllables = splitEnglishWordToSyllables(normalized);
    for (const s of syllables) {
      out.push(s);
    }
  }
  return out;
}

export class DualChannelStreamParser {
  private pendingSpeech = '';
  private inCodeFence = false;
  private fenceCarry = '';

  public push(chunk: string): SpeechChunkOutput {
    const moods: AvatarMood[] = [];
    const displayText = chunk.replace(MOOD_TAG_PATTERN, (_full, rawMood: string) => {
      const parsed = AvatarMoodSchema.safeParse(rawMood.toLowerCase());
      if (parsed.success) {
        moods.push(parsed.data);
      }
      return '';
    });

    const filteredForSpeech = this.stripCodeFences(displayText);
    this.pendingSpeech += filteredForSpeech;

    const speakableSentences: string[] = [];
    while (true) {
      const match = SENTENCE_END_PATTERN.exec(this.pendingSpeech);
      if (!match) break;
      const candidate = match[1] ?? '';
      this.pendingSpeech = this.pendingSpeech.slice(match[0].length);
      const clean = sanitizeForSpeech(candidate);
      if (clean.length > 0 && /[A-Za-z0-9\u4e00-\u9fff]/.test(clean)) {
        speakableSentences.push(clean);
      }
    }

    return { displayText, speakableSentences, moods };
  }

  public flush(): readonly string[] {
    const tail = this.pendingSpeech + (this.inCodeFence ? '' : this.fenceCarry);
    this.pendingSpeech = '';
    this.fenceCarry = '';
    this.inCodeFence = false;

    const clean = sanitizeForSpeech(tail);
    if (clean.length > 0 && /[A-Za-z0-9\u4e00-\u9fff]/.test(clean)) {
      return [clean];
    }
    return [];
  }

  public reset(): void {
    this.pendingSpeech = '';
    this.inCodeFence = false;
    this.fenceCarry = '';
  }

  private stripCodeFences(input: string): string {
    const text = this.fenceCarry + input;
    this.fenceCarry = '';

    let out = '';
    let i = 0;
    while (i < text.length) {
      if (text.startsWith('```', i)) {
        this.inCodeFence = !this.inCodeFence;
        i += 3;
        continue;
      }
      if (i >= text.length - 2 && (text[i] === '`')) {
        this.fenceCarry = text.slice(i);
        break;
      }
      if (!this.inCodeFence) {
        out += text[i];
      }
      i += 1;
    }
    return out;
  }
}
