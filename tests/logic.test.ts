import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { newGrid, canPlace, autoPlace, placeAt, findSpot, packGrid } from '../src/items/grid';
import { resolveHit, penFactor } from '../src/combat/damage';
import { review, newCard, isMastered } from '../src/learning/srs';
import { checkSpelling, spellingHint, clozeTarget } from '../src/learning/spelling';
import { initLexicon, getDef, pools } from '../src/data/lexicon';
import { rollLoot, PROFILES, type ContainerType } from '../src/items/loot';
import { makeInst, instValue } from '../src/items/items';
import { mulberry32 } from '../src/core/rng';
import { sellPrice, buyPrice, marketMod } from '../src/economy/market';

beforeAll(() => initLexicon(JSON.parse(fs.readFileSync('public/data/lexicon.json', 'utf8'))));

const inst = (uid: string, w: number, h: number) => ({ uid, def: 'x', x: 0, y: 0, rot: false, w, h });

describe('grid inventory', () => {
  it('places, blocks overlaps, rotates to fit', () => {
    const g = newGrid(4, 2);
    expect(autoPlace(g, inst('a', 3, 1))).toBe(true);
    expect(canPlace(g, 2, 1, 2, 0)).toBe(false);
    expect(canPlace(g, 1, 1, 3, 0)).toBe(true);
    const tall = inst('b', 1, 2);
    expect(autoPlace(g, tall)).toBe(true);
    expect(tall.y).toBe(0);
    expect(tall.x).toBe(3);
    // 1x3 item can only fit rotated? grid has 3x1 free at row 1 → fits unrotated as 3x1
    expect(findSpot(g, inst('c', 3, 1))).toEqual({ x: 0, y: 1, rot: false });
    expect(findSpot(g, inst('d', 1, 3))).toEqual({ x: 0, y: 1, rot: true });
  });
  it('rejects out of bounds and allows moving an item onto its own footprint', () => {
    const g = newGrid(3, 3);
    const a = inst('a', 2, 2);
    expect(placeAt(g, a, 2, 2, false)).toBe(false);
    expect(placeAt(g, a, 0, 0, false)).toBe(true);
    expect(placeAt(g, a, 1, 1, false)).toBe(true);
    expect(g.items.length).toBe(1);
  });
  it('auto-sort re-packs biggest first, then by the tie order, and makes room for a new item', () => {
    // 4x2 grid with two 1x1 items sitting in the middle of each row: no free 2x2 block
    const g = newGrid(4, 2);
    const a = inst('a', 1, 1), b = inst('b', 1, 1), c = inst('c', 3, 1);
    placeAt(g, a, 1, 0, false);
    placeAt(g, b, 2, 1, false);
    const big = inst('big', 2, 2);
    expect(findSpot(g, big)).toBeNull();
    const order = (x: { uid: string }, y: { uid: string }) => (x.uid === 'b' ? -1 : y.uid === 'b' ? 1 : 0); // b before a
    const spot = packGrid(g, order, big);
    expect(spot).toEqual({ x: 0, y: 0, rot: false });
    expect(g.items.map((i) => i.uid)).toEqual(['b', 'a']); // the new item is not added: the caller moves it in
    expect([b.x, b.y, a.x, a.y]).toEqual([2, 0, 3, 0]);
    expect(placeAt(g, big, spot!.x, spot!.y, spot!.rot)).toBe(true);
    // no room even after packing: nothing moves
    expect(packGrid(g, order, c)).toBeNull();
    expect([b.x, b.y, a.x, a.y, big.x, big.y]).toEqual([2, 0, 3, 0, 0, 0]);
    expect(g.items.length).toBe(3);
  });
});

describe('damage model', () => {
  it('penetration vs armor level scales damage', () => {
    expect(penFactor(1, 4)).toBeLessThan(penFactor(4, 4));
    expect(penFactor(6, 3)).toBe(1);
    const unarmored = resolveHit(40, 3, 'body', null, null);
    expect(unarmored.hp).toBe(40);
    const armored = resolveHit(40, 3, 'body', null, { level: 4, dur: 60 });
    expect(armored.hp).toBeCloseTo(14);
    expect(armored.armorLoss).toBeGreaterThan(0);
    const broken = resolveHit(40, 3, 'body', null, { level: 4, dur: 0 });
    expect(broken.hp).toBe(40);
  });
  it('headshots multiply, limbs reduce and ignore armor', () => {
    expect(resolveHit(40, 3, 'head', null, null).hp).toBeCloseTo(84);
    expect(resolveHit(40, 3, 'limb', { level: 6, dur: 99 }, { level: 6, dur: 99 }).hp).toBeCloseTo(26);
  });
});

describe('SRS', () => {
  it('grows intervals on success and resets on failure', () => {
    const now = 0;
    let c = review(undefined, 5, now);
    expect(c.int).toBe(1);
    c = review(c, 4, now); expect(c.int).toBe(3);
    c = review(c, 5, now); expect(c.int).toBeGreaterThanOrEqual(7);
    expect(isMastered(c)).toBe(true);
    c = review(c, 1, now);
    expect(c.reps).toBe(0); expect(c.lapses).toBe(1); expect(c.due).toBe(10 * 60_000);
    expect(newCard(5).ef).toBe(2.5);
  });
});

describe('spelling', () => {
  it('normalizes answers', () => {
    expect(checkSpelling('  Archive ', 'archive')).toBe(true);
    expect(checkSpelling('archiv', 'archive')).toBe(false);
  });
  it('reveals less for higher tiers', () => {
    expect(spellingHint('apple', 0)).toBe('a _ _ _ e');
    expect(spellingHint('apple', 3)).toBe('a _ _ _ _');
    expect(spellingHint('apple', 5)).toBe('_____');
  });
  it('cloze picks the longest word', () => {
    const c = clozeTarget('I would rather stay at home.');
    expect(c.word).toBe('rather');
    expect(c.masked).toBe('I would ______ stay at home.');
  });
});

describe('lexicon & loot', () => {
  it('has a large vocabulary across all six tiers', () => {
    for (let t = 0; t < 6; t++) expect(pools.word[t].length).toBeGreaterThan(200);
    expect(pools.form.flat().length).toBeGreaterThan(10000);
    expect(pools.sentence[0].length + pools.sentence[1].length).toBeGreaterThan(3000);
    expect(pools.pattern[5].length).toBeGreaterThan(20);
  });
  it('item defs have sane values, sizes and forms link to base words', () => {
    const ranges = [[100, 600], [600, 2500], [2500, 10000], [10000, 40000], [40000, 150000], [150000, 1000000]];
    for (const kind of ['word', 'form'] as const)
      for (let t = 0; t < 6; t++)
        for (const id of pools[kind][t].slice(0, 200)) {
          const d = getDef(id);
          expect(d.value).toBeGreaterThanOrEqual(ranges[t][0]);
          expect(d.value).toBeLessThanOrEqual(ranges[t][1]);
          expect(d.w * d.h).toBeGreaterThanOrEqual(1);
          if (kind === 'form') expect(getDef(`w:${d.base}`).kind).toBe('word');
        }
    expect(getDef('f:went').base).toBe('go');
    expect(getDef('f:went').stars).toBe(3);
    const red = getDef(pools.pattern[5][0]);
    expect([red.w, red.h]).toEqual([3, 3]);
    expect(getDef(pools.sentence[0][0]).w).toBe(3);
  });
  it('rolls loot for every container type deterministically', () => {
    for (const type of Object.keys(PROFILES) as ContainerType[]) {
      const a = rollLoot(type, mulberry32(42)).map((i) => i.def);
      const b = rollLoot(type, mulberry32(42)).map((i) => i.def);
      expect(a).toEqual(b);
      expect(a.length).toBeGreaterThan(0);
      for (const id of a) expect(() => getDef(id)).not.toThrow();
    }
  });
  it('safes skew to high tiers compared with drawers', () => {
    const avg = (type: ContainerType) => {
      const rng = mulberry32(7); let s = 0, n = 0;
      for (let i = 0; i < 300; i++) for (const it of rollLoot(type, rng)) { s += getDef(it.def).tier; n++; }
      return s / n;
    };
    expect(avg('safe')).toBeGreaterThan(avg('drawer') + 1.5);
  });
});

describe('economy', () => {
  it('prices stacks, durability and market modifiers', () => {
    const ammo = makeInst('g:ammo_5.56_3', { count: 30 });
    expect(instValue(ammo)).toBe(getDef('g:ammo_5.56_3').value * 30);
    const vest = makeInst('g:armor_2');
    const full = instValue(vest); vest.dur = 0;
    expect(instValue(vest)).toBeLessThan(full);
    const m = marketMod('w:apple', 100);
    expect(m).toBeGreaterThanOrEqual(0.85); expect(m).toBeLessThanOrEqual(1.15);
    expect(marketMod('w:apple', 100)).toBe(m);
    expect(sellPrice(1000, 1, true)).toBe(1200);
    expect(buyPrice(1000, 1)).toBe(1350);
  });
});
