export const PET_QUIPS: readonly string[] = [
  'Hehe, hey! Need a hand?',
  'Nyaa! That tickles!',
  'Boop! Reporting for duty!',
  'Stars aligned! What are we building?',
  'I am awake! Totally was not napping!',
  'Ooh, snack break or coding time?',
  'Hehe, you found the lucky star!',
  'Ready whenever you are!',
  'Sparkle check complete!',
  'Hey hey! Got a cool idea?',
  'Meow! Tap me anytime!',
  'All systems sparkly and ready!',
];

export function pickNextPetQuip(
  lastIndex: number,
  random: () => number = Math.random,
): { readonly index: number; readonly text: string } {
  const count = PET_QUIPS.length;
  if (count <= 1) {
    return { index: 0, text: PET_QUIPS[0] ?? 'Boop!' };
  }
  let idx = Math.floor(random() * count);
  if (idx === lastIndex) {
    idx = (idx + 1) % count;
  }
  return { index: idx, text: PET_QUIPS[idx]! };
}
