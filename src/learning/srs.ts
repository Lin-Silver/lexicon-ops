/** Simplified SM-2 spaced-repetition scheduling. Times are in ms. */
export interface Card {
  ef: number; // ease factor
  int: number; // interval in days
  due: number; // timestamp
  reps: number;
  lapses: number;
  lost?: number; // times lost on death (mistake book)
}

const DAY = 86_400_000;

export function newCard(now: number): Card {
  return { ef: 2.5, int: 0, due: now, reps: 0, lapses: 0 };
}

/** quality: 0 (blackout) … 5 (perfect). */
export function review(card: Card | undefined, quality: number, now: number): Card {
  const c = { ...(card ?? newCard(now)) };
  if (quality < 3) {
    c.reps = 0;
    c.lapses++;
    c.int = 0;
    c.due = now + 10 * 60_000; // retry in 10 minutes
  } else {
    c.reps++;
    c.int = c.reps === 1 ? 1 : c.reps === 2 ? 3 : Math.round(c.int * c.ef);
    c.due = now + c.int * DAY;
  }
  c.ef = Math.max(1.3, c.ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  return c;
}

export const isDue = (c: Card, now: number) => c.due <= now;
export const isMastered = (c: Card) => c.reps >= 3 && c.int >= 7;
export const inMistakeBook = (c: Card) => (c.lost ?? 0) > 0 || c.lapses > 0;
