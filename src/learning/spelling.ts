import type { Tier } from '../data/types';

export const normalize = (s: string) =>
  s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z' -]/g, '').replace(/\s+/g, ' ').trim();

export const checkSpelling = (answer: string, target: string) => normalize(answer) === normalize(target);

/** Hint pattern shown under a spelling challenge; higher tiers reveal less. */
export function spellingHint(word: string, tier: Tier): string {
  const chars = [...word];
  return chars
    .map((ch, i) => {
      if (!/[a-z]/i.test(ch)) return ch;
      if (tier <= 1 && (i === 0 || i === chars.length - 1)) return ch;
      if (tier <= 3 && i === 0) return ch;
      return '_';
    })
    .join(tier >= 5 ? '' : ' ');
}

/** Picks the cloze target in a sentence: the longest alphabetic token (ties → first). */
export function clozeTarget(sentence: string): { word: string; masked: string } {
  const tokens = sentence.match(/[A-Za-z']+/g) ?? [];
  const word = tokens.reduce((a, b) => (b.length > a.length ? b : a), '');
  let done = false;
  const masked = sentence.replace(/[A-Za-z']+/g, (t) => {
    if (done || t !== word) return t;
    done = true;
    return '_'.repeat(Math.max(3, word.length));
  });
  return { word, masked };
}
