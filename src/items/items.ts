import type { ItemDef, ItemInst } from '../data/types';
import { getDef } from '../data/lexicon';
import { uid } from '../core/rng';

export function makeInst(defId: string, extra: Partial<ItemInst> = {}): ItemInst {
  const d = getDef(defId);
  const inst: ItemInst = { uid: uid(), def: defId, x: 0, y: 0, rot: false, w: d.w, h: d.h, ...extra };
  if (d.stack && inst.count === undefined) inst.count = d.stack;
  if (d.gear?.armor && inst.dur === undefined) inst.dur = d.gear.armor.dur;
  if (d.gear?.weapon && inst.loaded === undefined) inst.loaded = 0;
  return inst;
}

/** Current worth of an instance (stacks, durability). */
export function instValue(it: ItemInst, d: ItemDef = getDef(it.def)): number {
  let v = d.value;
  if (d.stack) v *= it.count ?? 1;
  if (d.gear?.armor && it.dur !== undefined) v *= 0.35 + 0.65 * (it.dur / d.gear.armor.dur);
  if (it.att) for (const a of Object.values(it.att)) if (a) v += getDef(a).value;
  return Math.round(v);
}

export const fmtCoins = (n: number) => `Ɛ ${Math.round(n).toLocaleString('en-US')}`;
