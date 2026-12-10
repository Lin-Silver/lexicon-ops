import type { ItemInst, Tier } from '../data/types';
import { pools, type VocabKind } from '../data/lexicon';
import { GEAR } from '../data/gear';
import { type Rng, randInt, pick, weighted } from '../core/rng';
import { makeInst } from './items';

export type ContainerType =
  | 'drawer' | 'toolbox' | 'crate' | 'filing' | 'safe' | 'archive' | 'medbox' | 'weaponcrate' | 'jacket' | 'computer'
  | 'bookshelf' | 'locker' | 'car';

interface Profile {
  label: string; // English label shown in world
  cn: string;
  tiers: number[]; // weights for White..Red
  count: [number, number];
  kinds: Partial<Record<VocabKind | 'gear', number>>;
  gear?: (rng: Rng) => string;
  grid: [number, number];
  locked?: boolean;
}

const ammoRoll = (rng: Rng, maxLv: number) =>
  `g:ammo_${pick(rng, ['9mm', '5.56', '7.62'])}_${randInt(rng, 1, maxLv)}`;
const gearIds = (kind: string) => [...GEAR.values()].filter((d) => d.kind === kind).map((d) => d.id);

export const PROFILES: Record<ContainerType, Profile> = {
  drawer: { label: 'Drawer', cn: '抽屉', tiers: [52, 30, 12, 4.5, 1.2, 0.3], count: [1, 3], kinds: { word: 60, form: 20, sentence: 20 }, grid: [5, 3] },
  jacket: { label: 'Jacket', cn: '夹克', tiers: [55, 28, 11, 4.5, 1.2, 0.3], count: [1, 2], kinds: { word: 55, form: 25, sentence: 10, gear: 10 }, gear: (r) => ammoRoll(r, 3), grid: [4, 2] },
  toolbox: { label: 'Toolbox', cn: '工具箱', tiers: [40, 34, 16, 7, 2.4, 0.6], count: [2, 4], kinds: { word: 50, form: 20, sentence: 10, gear: 20 }, gear: (r) => ammoRoll(r, 3), grid: [5, 4] },
  crate: { label: 'Supply Crate', cn: '物资箱', tiers: [34, 32, 20, 9, 4, 1], count: [2, 5], kinds: { word: 55, form: 20, sentence: 15, gear: 10 }, gear: (r) => (r() < 0.6 ? ammoRoll(r, 4) : pick(r, gearIds('med'))), grid: [6, 4] },
  filing: { label: 'Filing Cabinet', cn: '文件柜', tiers: [25, 32, 24, 12, 5, 2], count: [2, 4], kinds: { word: 25, form: 10, sentence: 45, pattern: 20 }, grid: [6, 4] },
  computer: { label: 'Computer', cn: '电脑', tiers: [10, 22, 30, 22, 12, 4], count: [1, 2], kinds: { word: 50, sentence: 20, pattern: 30 }, grid: [4, 3] },
  medbox: { label: 'Med Box', cn: '医疗箱', tiers: [40, 35, 18, 6, 1, 0], count: [1, 3], kinds: { gear: 80, word: 20 }, gear: (r) => pick(r, gearIds('med')), grid: [4, 3] },
  weaponcrate: { label: 'Weapon Crate', cn: '武器箱', tiers: [20, 30, 26, 15, 7, 2], count: [2, 4], kinds: { gear: 70, word: 30 },
    gear: (r) => { const x = r(); return x < 0.18 ? pick(r, gearIds('weapon')) : x < 0.55 ? ammoRoll(r, 5) : x < 0.8 ? pick(r, gearIds('attachment')) : pick(r, [...gearIds('armor').slice(0, 4), ...gearIds('helmet').slice(0, 4)]); }, grid: [7, 5] },
  safe: { label: 'Safe', cn: '保险箱', tiers: [0, 8, 26, 32, 24, 10], count: [2, 4], kinds: { word: 45, form: 15, sentence: 15, pattern: 25 }, grid: [5, 5], locked: true },
  bookshelf: { label: 'Bookshelf', cn: '书架', tiers: [22, 30, 24, 14, 7, 3], count: [2, 4], kinds: { word: 30, form: 10, sentence: 40, pattern: 20 }, grid: [6, 3] },
  locker: { label: 'Locker', cn: '储物柜', tiers: [42, 32, 15, 7, 3, 1], count: [1, 3], kinds: { word: 45, form: 20, sentence: 10, gear: 25 }, gear: (r) => (r() < 0.6 ? ammoRoll(r, 3) : pick(r, gearIds('med'))), grid: [4, 4] },
  car: { label: 'Car Trunk', cn: '汽车后备箱', tiers: [35, 32, 20, 9, 3, 1], count: [1, 3], kinds: { word: 45, sentence: 15, gear: 40 }, gear: (r) => (r() < 0.5 ? ammoRoll(r, 4) : pick(r, [...gearIds('med'), 'g:rig_harness', 'g:bag_rucksack'])), grid: [6, 3] },
  archive: { label: 'Archive Vault', cn: '档案保险柜', tiers: [0, 0, 8, 32, 40, 20], count: [3, 5], kinds: { word: 45, pattern: 40, sentence: 15 }, grid: [7, 6], locked: true },
};

/** Picks a vocab item of a given tier; falls back across kinds when a pool is empty. */
export function rollVocab(rng: Rng, kind: VocabKind, tier: Tier): string {
  const order: VocabKind[] = [kind, 'word', 'form', 'sentence', 'pattern'];
  for (const k of order) {
    const pool = pools[k]?.[tier];
    if (pool && pool.length) return pick(rng, pool);
  }
  return pick(rng, pools.word[0]);
}

export function rollTier(rng: Rng, weights: number[], classified: boolean): Tier {
  const w = classified ? weights.map((x, i) => x * [0.6, 0.8, 1.1, 1.5, 2.1, 2.8][i]) : weights;
  return weighted<number>(rng, w) as Tier;
}

export function rollLoot(type: ContainerType, rng: Rng, classified = false): ItemInst[] {
  const p = PROFILES[type];
  const n = randInt(rng, p.count[0], p.count[1]) + (classified && rng() < 0.5 ? 1 : 0);
  const out: ItemInst[] = [];
  for (let i = 0; i < n; i++) {
    const kind = weighted(rng, p.kinds as Record<string, number>);
    if (kind === 'gear' && p.gear) {
      const id = p.gear(rng);
      const d = GEAR.get(id)!;
      out.push(makeInst(id, d.stack ? { count: randInt(rng, 10, d.stack) } : d.gear?.armor ? { dur: Math.round(d.gear.armor.dur * (0.35 + rng() * 0.65)) } : {}));
    } else {
      out.push(makeInst(rollVocab(rng, kind as VocabKind, rollTier(rng, p.tiers, classified))));
    }
  }
  return out;
}

/** Seconds needed to reveal one item while searching; rarer items take longer. */
export const revealTime = (tier: Tier) => [0.45, 0.6, 0.8, 1.1, 1.5, 2.1][tier];
