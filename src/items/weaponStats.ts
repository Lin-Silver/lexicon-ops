import type { ItemInst, WeaponStats } from '../data/types';
import { getDef } from '../data/lexicon';
import type { Grid } from './grid';

/** Combined effect of a weapon's attachments (affixes). */
export interface WeaponMods { recoil: number; spread: number; zoom: number; quiet: boolean; magBonus: number }

export function weaponMods(w: ItemInst): WeaponMods {
  const m: WeaponMods = { recoil: 1, spread: 1, zoom: 1, quiet: false, magBonus: 0 };
  for (const id of Object.values(w.att ?? {})) {
    if (!id) continue;
    const a = getDef(id).gear?.attachment;
    if (!a) continue;
    if (a.recoil) m.recoil *= a.recoil;
    if (a.spread) m.spread *= a.spread;
    if (a.zoom) m.zoom = Math.min(m.zoom, a.zoom);
    if (a.quiet) m.quiet = true;
    if (a.magBonus) m.magBonus += a.magBonus;
  }
  return m;
}
export const magSize = (w: ItemInst) => {
  const s = getDef(w.def).gear!.weapon!;
  return Math.round(s.mag * (1 + weaponMods(w).magBonus));
};

/** Sum of rounds of the weapon's calibre in the given grids. */
export function reserveFor(cal: WeaponStats['caliber'], grids: Grid[]): number {
  let n = 0;
  for (const g of grids) for (const it of g.items) { const a = getDef(it.def).gear?.ammo; if (a && a.caliber === cal) n += it.count ?? 0; }
  return n;
}
