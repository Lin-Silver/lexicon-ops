import type { ItemInst } from '../data/types';

export interface Grid {
  w: number;
  h: number;
  items: ItemInst[];
}

export const newGrid = (w: number, h: number): Grid => ({ w, h, items: [] });

export function footprint(it: { w: number; h: number }, rot: boolean): [number, number] {
  return rot ? [it.h, it.w] : [it.w, it.h];
}

export function canPlace(g: Grid, w: number, h: number, x: number, y: number, ignoreUid?: string): boolean {
  if (x < 0 || y < 0 || x + w > g.w || y + h > g.h) return false;
  for (const o of g.items) {
    if (o.uid === ignoreUid) continue;
    const [ow, oh] = footprint(o, o.rot);
    if (x < o.x + ow && x + w > o.x && y < o.y + oh && y + h > o.y) return false;
  }
  return true;
}

/** First free slot scanning rows top-to-bottom; tries the unrotated footprint first. */
export function findSpot(g: Grid, it: { w: number; h: number }): { x: number; y: number; rot: boolean } | null {
  for (const rot of it.w === it.h ? [false] : [false, true]) {
    const [w, h] = footprint(it, rot);
    for (let y = 0; y + h <= g.h; y++)
      for (let x = 0; x + w <= g.w; x++) if (canPlace(g, w, h, x, y)) return { x, y, rot };
  }
  return null;
}

export function removeItem(g: Grid, uid: string): ItemInst | undefined {
  const i = g.items.findIndex((o) => o.uid === uid);
  return i >= 0 ? g.items.splice(i, 1)[0] : undefined;
}

/** Places at an explicit position; returns false when blocked. */
export function placeAt(g: Grid, it: ItemInst, x: number, y: number, rot: boolean): boolean {
  const [w, h] = footprint(it, rot);
  if (!canPlace(g, w, h, x, y, it.uid)) return false;
  removeItem(g, it.uid);
  it.x = x; it.y = y; it.rot = rot;
  g.items.push(it);
  return true;
}

/** Auto-places an item in the first free slot. */
export function autoPlace(g: Grid, it: ItemInst): boolean {
  const s = findSpot(g, it);
  if (!s) return false;
  it.x = s.x; it.y = s.y; it.rot = s.rot;
  g.items.push(it);
  return true;
}

/**
 * Tidies a grid: re-places every item (biggest first, ties broken by `order`) from the top-left.
 * With `extra`, also finds room for that item and returns where it goes (it is not added to the grid).
 * When everything does not fit, the grid is left exactly as it was and null is returned.
 */
export function packGrid(g: Grid, order: (a: ItemInst, b: ItemInst) => number, extra?: ItemInst): { x: number; y: number; rot: boolean } | null {
  const items = [...g.items, ...(extra ? [extra] : [])].sort((a, b) => b.w * b.h - a.w * a.h || order(a, b));
  const saved = items.map((it) => [it.x, it.y, it.rot] as const);
  const trial = newGrid(g.w, g.h);
  for (const it of items) {
    if (autoPlace(trial, it)) continue;
    items.forEach((o, i) => { [o.x, o.y, o.rot] = saved[i]; });
    return null;
  }
  const spot = extra ? { x: extra.x, y: extra.y, rot: extra.rot } : { x: 0, y: 0, rot: false };
  if (extra) { const i = items.indexOf(extra); [extra.x, extra.y, extra.rot] = saved[i]; }
  g.items = trial.items.filter((it) => it !== extra);
  return spot;
}

export const gridValue = (g: Grid, valueOf: (it: ItemInst) => number) =>
  g.items.reduce((s, it) => s + valueOf(it), 0);
