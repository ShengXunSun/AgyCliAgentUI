import { describe, expect, it } from 'vitest';
import { PET_QUIPS, pickNextPetQuip } from '../src/avatar/petQuips.js';

describe('pickNextPetQuip', () => {
  it('never picks the same line twice in a row and keeps lines short', () => {
    for (const line of PET_QUIPS) {
      expect(line.length).toBeGreaterThan(3);
      expect(line.length).toBeLessThanOrEqual(48);
    }

    const fixed = pickNextPetQuip(2, () => 2 / PET_QUIPS.length);
    expect(fixed.index).not.toBe(2);
    expect(PET_QUIPS).toContain(fixed.text);
  });
});
