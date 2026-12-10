import { get, set } from 'idb-keyval';
import type { ItemInst } from '../data/types';
import { getDef } from '../data/lexicon';
import { newGrid, autoPlace, type Grid } from '../items/grid';
import { makeInst, instValue } from '../items/items';
import type { Card } from '../learning/srs';
import { pools } from '../data/lexicon';
import { mulberry32, pick } from '../core/rng';
import type { Quality, Upscale, AAMode } from '../render/renderer';
import type { SSRMode } from '../render/ssr';
import type { AIDifficulty } from '../ai/enemy';
import type { KnifeSkinId } from '../player/knives';

export type EquipSlot = 'primary' | 'secondary' | 'helmet' | 'armor' | 'rig' | 'backpack';
export const EQUIP_SLOTS: EquipSlot[] = ['primary', 'secondary', 'helmet', 'armor', 'rig', 'backpack'];
export const SLOT_CN: Record<EquipSlot, string> = { primary: '主武器', secondary: '副武器', helmet: '头盔', armor: '护甲', rig: '胸挂', backpack: '背包' };

export interface Settings {
  quality: Quality;
  sensitivity: number;
  fov: number;
  volume: number;
  tts: boolean;
  showChinese: boolean; // Chinese meaning on item tiles
  intelChinese: boolean; // Chinese subtitles for English intel
  aiDifficulty?: AIDifficulty; // defaults to 'normal'
  upscale?: Upscale; // internal render scale (defaults to 'quality' = 67%)
  aa?: AAMode; // anti-aliasing (defaults to TAA)
  sharpen?: number; // RCAS strength 0..1
  ssr?: SSRMode; // screen-space ray-traced reflections (defaults to 'high')
  fpsCap?: number; // 0 = unlimited
}

export interface Profile {
  version: 1;
  coins: number;
  stash: Grid;
  equip: Partial<Record<EquipSlot, ItemInst>>;
  pockets: Grid;
  vault: Grid;
  vaultLevel: number; // 0: 2x2, 1: 2x3, 2: 3x3
  srs: Record<string, Card>;
  collected: Record<string, number>; // dictionary: def id → times extracted
  intel?: Record<string, IntelEntry>; // radio transmissions received, keyed by the English text
  stats: { raids: number; extracts: number; deaths: number; kills: number; bestHaul: number; earned: number };
  settings: Settings;
  /** Knife skin carried into raids (looks and handling). */
  knifeSkin?: KnifeSkinId;
  /** Finished the Boot Camp tutorial (its reward is paid once). */
  tutorialDone?: boolean;
}

/** Loadout value needed to deploy in Classified mode. */
export const CLASSIFIED_MIN = 150000;

/** An archived radio transmission. */
export interface IntelEntry { en: string; zh: string; n: number; first: number }

export const VAULT_SIZES: [number, number][] = [[2, 2], [3, 2], [3, 3]];
export const VAULT_UPGRADE_COST = [0, 180000, 520000];

export function slotAccepts(slot: EquipSlot, it: ItemInst): boolean {
  const d = getDef(it.def);
  if (slot === 'primary') return d.kind === 'weapon' && !d.gear!.weapon!.secondary;
  if (slot === 'secondary') return d.kind === 'weapon' && !!d.gear!.weapon!.secondary;
  return d.kind === slot;
}

/** Gives rigs / backpacks their storage grid. */
export function ensureContainerGrid(it: ItemInst) {
  const d = getDef(it.def);
  if ((d.kind === 'rig' || d.kind === 'backpack') && !it.grid) it.grid = newGrid(d.gear!.grid!.w, d.gear!.grid!.h);
  return it;
}

export function newProfile(): Profile {
  const rng = mulberry32(Date.now() & 0xffff);
  const p: Profile = {
    version: 1,
    coins: 180000,
    stash: newGrid(10, 40),
    equip: {},
    pockets: newGrid(4, 1),
    vault: newGrid(2, 2),
    vaultLevel: 0,
    srs: {},
    collected: {},
    stats: { raids: 0, extracts: 0, deaths: 0, kills: 0, bestHaul: 0, earned: 0 },
    settings: { quality: 'high', sensitivity: 1, fov: 78, volume: 0.8, tts: true, showChinese: true, intelChinese: true },
  };
  p.equip.primary = makeInst('g:swift', { ammo: 'g:ammo_9mm_2', loaded: 30 });
  p.equip.secondary = makeInst('g:verdict', { ammo: 'g:ammo_9mm_1', loaded: 15 });
  p.equip.helmet = makeInst('g:helmet_1');
  p.equip.armor = makeInst('g:armor_2');
  p.equip.rig = ensureContainerGrid(makeInst('g:rig_pouch'));
  p.equip.backpack = ensureContainerGrid(makeInst('g:bag_satchel'));
  autoPlace(p.equip.rig.grid!, makeInst('g:ammo_9mm_2', { count: 60 }));
  autoPlace(p.equip.rig.grid!, makeInst('g:ammo_9mm_2', { count: 60 }));
  autoPlace(p.equip.rig.grid!, makeInst('g:bandage'));
  autoPlace(p.equip.rig.grid!, makeInst('g:bandage'));
  autoPlace(p.pockets, makeInst('g:painkiller'));
  // a few starter words in the stash so the market and dictionary are not empty
  for (let t = 0; t < 3; t++) for (let i = 0; i < 3 - t; i++) autoPlace(p.stash, makeInst(pick(rng, pools.word[t])));
  autoPlace(p.stash, makeInst('g:ammo_9mm_1', { count: 60 }));
  autoPlace(p.stash, makeInst('g:att_sta'));
  return p;
}

const KEY = 'lexicon-ops-profile';
/** Throwaway profiles (the Boot Camp's training kit) that must never overwrite the saved one. */
const scratch = new WeakSet<Profile>();
export const scratchProfile = (p: Profile) => { scratch.add(p); return p; };
export async function loadProfile(): Promise<Profile | null> {
  const p = (await get(KEY)) as Profile | undefined;
  if (!p || p.version !== 1) return null;
  // drop items whose definitions no longer exist
  const valid = (it: ItemInst) => { try { getDef(it.def); return true; } catch { return false; } };
  for (const g of [p.stash, p.pockets, p.vault]) g.items = g.items.filter(valid);
  return p;
}
export const saveProfile = (p: Profile) => (scratch.has(p) ? Promise.resolve() : set(KEY, JSON.parse(JSON.stringify(p))));

/** Total value of everything carried into a raid (the "loadout value" threshold for Classified mode). */
export function loadoutValue(p: Profile): number {
  let v = 0;
  for (const it of Object.values(p.equip)) if (it) { v += instValue(it); if (it.grid) for (const c of it.grid.items) v += instValue(c); }
  for (const c of p.pockets.items) v += instValue(c);
  return v;
}

/** Every inventory grid the player carries (for searching ammo, meds etc.). */
export function carriedGrids(p: Profile): Grid[] {
  const g: Grid[] = [p.pockets];
  if (p.equip.rig?.grid) g.push(p.equip.rig.grid);
  if (p.equip.backpack?.grid) g.push(p.equip.backpack.grid);
  g.push(p.vault);
  return g;
}
