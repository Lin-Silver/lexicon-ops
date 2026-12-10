import type { ItemInst } from '../data/types';
import { getDef } from '../data/lexicon';
import { canPlace, footprint, removeItem, autoPlace, type Grid } from '../items/grid';
import { ensureContainerGrid, slotAccepts, type EquipSlot, type Profile } from './profile';
import { magSize } from '../items/weaponStats';
import { stow } from '../economy/loadout';

export type GridRole = 'stash' | 'pockets' | 'rig' | 'backpack' | 'vault' | 'loot';
export type Loc = { kind: 'grid'; grid: Grid; role: GridRole } | { kind: 'slot'; slot: EquipSlot };

export const isVocab = (it: ItemInst) => ['word', 'form', 'sentence', 'pattern'].includes(getDef(it.def).kind);

/** Removes an item from wherever it is. */
export function detach(p: Profile, it: ItemInst, from: Loc) {
  if (from.kind === 'grid') removeItem(from.grid, it.uid);
  else if (p.equip[from.slot]?.uid === it.uid) delete p.equip[from.slot];
}

export interface MoveResult { ok: boolean; reason?: string }

/** Moves an item; for grid targets x/y/rot give the exact placement, otherwise auto-place. */
export function moveItem(p: Profile, it: ItemInst, from: Loc, to: Loc, x?: number, y?: number, rot?: boolean): MoveResult {
  const d = getDef(it.def);
  if (to.kind === 'slot') {
    if (!slotAccepts(to.slot, it)) return { ok: false, reason: '该槽位不接受此物品' };
    const prev = p.equip[to.slot];
    if (prev && prev.uid === it.uid) return { ok: true };
    detach(p, it, from);
    if (prev) {
      // swap the previous item into the source location
      const back: Loc = from.kind === 'grid' ? from : { kind: 'slot', slot: from.slot };
      if (back.kind === 'grid' ? !autoPlace(back.grid, prev) : !slotAccepts(back.slot, prev)) {
        // undo
        if (from.kind === 'grid') autoPlace(from.grid, it); else p.equip[from.slot] = it;
        return { ok: false, reason: '没有空间放置原装备' };
      }
      if (back.kind === 'slot') p.equip[back.slot] = prev;
    }
    p.equip[to.slot] = ensureContainerGrid(it);
    return { ok: true };
  }
  // into a grid
  const g = to.grid;
  if ((d.kind === 'rig' || d.kind === 'backpack') && to.role !== 'stash' && to.role !== 'loot') return { ok: false, reason: '容器只能放进仓库' };
  if (from.kind === 'slot' && (from.slot === 'rig' || from.slot === 'backpack')) {
    const eqGrid = p.equip[from.slot]?.grid;
    if (eqGrid === g) return { ok: false, reason: '不能把容器放进自身' };
  }
  // merge ammo stacks when dropped exactly onto a matching stack
  if (d.stack && x !== undefined && y !== undefined) {
    const target = g.items.find((o) => o.def === it.def && o.uid !== it.uid && x >= o.x && x < o.x + footprint(o, o.rot)[0] && y >= o.y && y < o.y + footprint(o, o.rot)[1]);
    if (target) {
      const space = d.stack - (target.count ?? 0);
      const n = Math.min(space, it.count ?? 0);
      if (n > 0) {
        target.count = (target.count ?? 0) + n;
        it.count = (it.count ?? 0) - n;
        if ((it.count ?? 0) <= 0) detach(p, it, from);
        return { ok: true };
      }
    }
  }
  if (x !== undefined && y !== undefined) {
    const r = rot ?? it.rot;
    const [w, h] = footprint(it, r);
    if (!canPlace(g, w, h, x, y, it.uid)) return { ok: false, reason: '位置被占用' };
    detach(p, it, from);
    it.x = x; it.y = y; it.rot = r;
    g.items.push(it);
    return { ok: true };
  }
  detach(p, it, from);
  if (!autoPlace(g, it)) {
    if (from.kind === 'grid') autoPlace(from.grid, it); else p.equip[from.slot] = it;
    return { ok: false, reason: '空间不足' };
  }
  return { ok: true };
}

/** The weapon an ammo stack would be loaded into when dropped on `to` (a weapon slot, or a weapon's cell in a grid). */
export function weaponAt(p: Profile, to: Loc, x?: number, y?: number): ItemInst | null {
  if (to.kind === 'slot') { const w = p.equip[to.slot]; return w && getDef(w.def).kind === 'weapon' ? w : null; }
  if (x === undefined || y === undefined) return null;
  return to.grid.items.find((o) => {
    const [w, h] = footprint(o, o.rot);
    return getDef(o.def).kind === 'weapon' && x >= o.x && x < o.x + w && y >= o.y && y < o.y + h;
  }) ?? null;
}

/**
 * Loads rounds from an ammo stack into a weapon's magazine (out of raid). Rounds of another type already in the
 * magazine go back to the stash first. Returns how many rounds went in.
 */
export function loadAmmo(p: Profile, ammo: ItemInst, from: Loc, w: ItemInst): MoveResult & { n?: number } {
  const a = getDef(ammo.def).gear?.ammo, ws = getDef(w.def).gear?.weapon;
  if (!a || !ws) return { ok: false, reason: '只能把子弹装进枪里' };
  if (a.caliber !== ws.caliber) return { ok: false, reason: `口径不匹配：${getDef(w.def).name} 使用 ${ws.caliber}，这是 ${a.caliber}` };
  if (w.ammo && w.ammo !== ammo.def && (w.loaded ?? 0) > 0) {
    const n = w.loaded ?? 0;
    const back = stow([p.stash], w.ammo, n);
    w.loaded = n - back;
    if (back < n) return { ok: false, reason: '仓库已满，无法退出原来的子弹' };
  }
  w.ammo = ammo.def;
  const need = magSize(w) - (w.loaded ?? 0);
  if (need <= 0) return { ok: false, reason: '弹匣已满' };
  const n = Math.min(need, ammo.count ?? 0);
  w.loaded = (w.loaded ?? 0) + n;
  ammo.count = (ammo.count ?? 0) - n;
  if (ammo.count <= 0) detach(p, ammo, from);
  return { ok: true, n };
}
