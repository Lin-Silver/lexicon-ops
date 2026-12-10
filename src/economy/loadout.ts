import type { AttachSlot, ItemDef, ItemInst } from '../data/types';
import { getDef } from '../data/lexicon';
import { GEAR, ammoFor } from '../data/gear';
import { autoPlace, removeItem, placeAt, type Grid } from '../items/grid';
import { makeInst } from '../items/items';
import { magSize } from '../items/weaponStats';
import { ensureContainerGrid, slotAccepts, EQUIP_SLOTS, type EquipSlot, type Profile } from '../game/profile';

/*
 * Out-of-raid loadout preparation ("战备") paid in EngCoin.
 * Every operation runs on a copy of the profile and is committed only when it fully succeeds,
 * which also gives exact cost previews (run the same operation on a throwaway copy).
 */

export type WeaponSlot = 'primary' | 'secondary';
export const WEAPON_SLOTS: WeaponSlot[] = ['primary', 'secondary'];
/** Spare magazines packed by "resupply" on top of the loaded one. */
export const RESERVE_MAGS: Record<WeaponSlot, number> = { primary: 3, secondary: 2 };
export const MED_TARGETS: [string, number][] = [['g:bandage', 2], ['g:painkiller', 1]];

export interface Log {
  bought: { def: string; n: number; cost: number }[];
  moved: { def: string; n: number }[];
  notes: string[]; // things that could not be done (no space, no money…)
}
export type Op = (q: Profile, log: Log) => boolean;
export interface TxResult { ok: boolean; log: Log; cost: number }

const newLog = (): Log => ({ bought: [], moved: [], notes: [] });
const fail = (log: Log, why: string) => { log.notes.push(why); return false; };

/** Runs an operation atomically: on success the profile takes the new state. */
export function commit(p: Profile, op: Op): TxResult {
  const q = structuredClone(p);
  const log = newLog();
  const ok = op(q, log);
  const cost = p.coins - q.coins;
  if (ok) Object.assign(p, q);
  return { ok, log, cost };
}

/** What an operation would cost if money were no object (`afford` says whether the player can pay it). */
export function preview(p: Profile, op: Op): TxResult & { afford: boolean } {
  const q = structuredClone(p);
  q.coins = 1e12;
  const log = newLog();
  const ok = op(q, log);
  const cost = 1e12 - q.coins;
  return { ok, log, cost, afford: cost <= p.coins };
}

// ---------------------------------------------------------------- catalogue

function defFits(slot: EquipSlot, d: ItemDef) {
  if (slot === 'primary') return d.kind === 'weapon' && !d.gear!.weapon!.secondary;
  if (slot === 'secondary') return d.kind === 'weapon' && !!d.gear!.weapon!.secondary;
  return d.kind === slot;
}

/** Gear the quartermaster sells for a slot, cheapest first. */
export const shopFor = (slot: EquipSlot): ItemDef[] =>
  [...GEAR.values()].filter((d) => d.shop !== undefined && defFits(slot, d)).sort((a, b) => a.shop! - b.shop!);

/** Owned items in the stash that fit a slot. */
export const ownedFor = (p: Profile, slot: EquipSlot) => p.stash.items.filter((i) => slotAccepts(slot, i));

/** Attachments (affixes) for one attachment slot: owned in the stash and for sale. */
export const attachmentsFor = (p: Profile, slot: AttachSlot) => ({
  owned: p.stash.items.filter((i) => getDef(i.def).gear?.attachment?.slot === slot),
  shop: [...GEAR.values()].filter((d) => d.shop !== undefined && d.gear?.attachment?.slot === slot),
});

/** Ammo of a calibre: owned stacks (carried + stash) and shop types. */
export function ammoTypesFor(cal: string): ItemDef[] {
  return [...GEAR.values()].filter((d) => d.gear?.ammo?.caliber === cal).sort((a, b) => a.gear!.ammo!.level - b.gear!.ammo!.level);
}

// ---------------------------------------------------------------- counting & packing

/** Grids that go into the raid with the player, in packing order (the Memory Vault is not for supplies). */
export function packGrids(p: Profile): Grid[] {
  const g: Grid[] = [];
  if (p.equip.rig?.grid) g.push(p.equip.rig.grid);
  if (p.equip.backpack?.grid) g.push(p.equip.backpack.grid);
  g.push(p.pockets);
  return g;
}

const units = (it: ItemInst) => it.count ?? 1;
export const countIn = (grids: Grid[], def: string) =>
  grids.reduce((n, g) => n + g.items.filter((i) => i.def === def).reduce((s, i) => s + units(i), 0), 0);
export const countCarried = (p: Profile, def: string) => countIn(packGrids(p), def);
export const countStash = (p: Profile, def: string) => countIn([p.stash], def);

/** Adds up to n units of def to the grids (topping up existing stacks first); returns units placed. */
export function stow(grids: Grid[], def: string, n: number): number {
  const d = getDef(def);
  let left = n;
  if (d.stack) {
    for (const g of grids) for (const it of g.items) {
      if (left <= 0) break;
      if (it.def !== def) continue;
      const add = Math.min(left, d.stack - units(it));
      if (add > 0) { it.count = units(it) + add; left -= add; }
    }
  }
  while (left > 0) {
    const it = makeInst(def, d.stack ? { count: Math.min(d.stack, left) } : {});
    if (!grids.some((g) => autoPlace(g, it))) break;
    left -= units(it);
  }
  return n - left;
}

/** Removes up to n units of def from the grids; returns units removed. */
export function take(grids: Grid[], def: string, n: number): number {
  const stack = !!getDef(def).stack;
  let left = n;
  for (const g of grids) for (const it of [...g.items]) {
    if (left <= 0) break;
    if (it.def !== def) continue;
    const k = Math.min(left, units(it));
    if (stack && units(it) > k) it.count = units(it) - k;
    else removeItem(g, it.uid);
    left -= k;
  }
  return n - left;
}

/** Buys up to n units into the grids, paying only for what fits and is affordable. */
function buyInto(q: Profile, grids: Grid[], def: string, n: number, log: Log): number {
  const d = getDef(def);
  if (d.shop === undefined) { log.notes.push(`${d.name}：军需处不出售`); return 0; }
  const afford = Math.floor(q.coins / d.shop);
  const placed = stow(grids, def, Math.min(n, afford));
  const cost = placed * d.shop;
  q.coins -= cost;
  if (placed) log.bought.push({ def, n: placed, cost });
  if (placed < n) log.notes.push(`${d.name}：${afford < n ? '英币不足' : '携行空间不足'}`);
  return placed;
}

/** Tops up the carried amount of def to `target`: stash first, then the quartermaster. */
function ensureCarried(q: Profile, def: string, target: number, log: Log) {
  let need = target - countCarried(q, def);
  if (need <= 0) return;
  const fromStash = Math.min(need, countStash(q, def));
  if (fromStash > 0) {
    const placed = stow(packGrids(q), def, fromStash);
    take([q.stash], def, placed);
    if (placed) log.moved.push({ def, n: placed });
    need -= placed;
    if (placed < fromStash) { log.notes.push(`${getDef(def).name}：携行空间不足`); return; }
  }
  if (need > 0) buyInto(q, packGrids(q), def, need, log);
}

// ---------------------------------------------------------------- equipping

/** Puts an item into a slot; the previous item goes to the stash and a replaced rig/backpack hands its contents over. */
function seat(q: Profile, slot: EquipSlot, it: ItemInst, log: Log): boolean {
  const prev = q.equip[slot];
  ensureContainerGrid(it);
  if (prev?.grid && it.grid) {
    for (const c of [...prev.grid.items]) {
      removeItem(prev.grid, c.uid);
      if (!autoPlace(it.grid, c) && !autoPlace(q.stash, c)) return fail(log, '仓库已满，无法转移原容器内的物品');
    }
  }
  if (prev && !autoPlace(q.stash, prev)) return fail(log, '仓库已满，无法放回原装备');
  q.equip[slot] = it;
  return true;
}

/** Best ammo of a calibre the player already owns, else the standard Syllable/Word round from the shop. */
function defaultAmmo(q: Profile, cal: string): string {
  let best: string | null = null, lv = 0;
  for (const g of [...packGrids(q), q.stash]) for (const it of g.items) {
    const a = getDef(it.def).gear?.ammo;
    if (a && a.caliber === cal && a.level > lv) { best = it.def; lv = a.level; }
  }
  return best ?? ammoFor(cal as never, 2);
}

/** Fills a weapon's magazine with the chosen ammo: carried rounds first, then the stash, then buys the rest. */
export function loadWeapon(q: Profile, slot: WeaponSlot, log: Log, ammoDef?: string): boolean {
  const w = q.equip[slot];
  if (!w) return true;
  const cal = getDef(w.def).gear!.weapon!.caliber;
  const type = ammoDef ?? w.ammo ?? defaultAmmo(q, cal);
  if (getDef(type).gear?.ammo?.caliber !== cal) return fail(log, '弹药口径不匹配');
  if (w.ammo && w.ammo !== type && (w.loaded ?? 0) > 0) {
    // swapping ammo type: unloaded rounds go back to the pack or the stash
    const back = stow([...packGrids(q), q.stash], w.ammo, w.loaded ?? 0);
    if (back < (w.loaded ?? 0)) return fail(log, '没有空间存放退出的子弹');
    w.loaded = 0;
  }
  w.ammo = type;
  let need = magSize(w) - (w.loaded ?? 0);
  if (need <= 0) return true;
  const fromPack = take(packGrids(q), type, need);
  need -= fromPack;
  const fromStash = take([q.stash], type, need);
  if (fromStash) log.moved.push({ def: type, n: fromStash });
  need -= fromStash;
  let bought = 0;
  if (need > 0) {
    const d = getDef(type);
    if (d.shop !== undefined) {
      bought = Math.min(need, Math.floor(q.coins / d.shop));
      if (bought) { q.coins -= bought * d.shop; log.bought.push({ def: type, n: bought, cost: bought * d.shop }); }
    }
    if (bought < need) log.notes.push(`${getDef(w.def).name}：弹匣未装满`);
  }
  w.loaded = magSize(w) - need + bought;
  return true;
}

/** Equips an owned item from the stash (weapons get their magazine filled unless `load` is false). */
export const equipOwnedOp = (slot: EquipSlot, uid: string, load = true): Op => (q, log) => {
  const it = q.stash.items.find((i) => i.uid === uid);
  if (!it || !slotAccepts(slot, it)) return fail(log, '仓库里找不到这件装备');
  removeItem(q.stash, uid);
  if (!seat(q, slot, it, log)) return false;
  log.moved.push({ def: it.def, n: 1 });
  if (load && (slot === 'primary' || slot === 'secondary')) loadWeapon(q, slot, log);
  return true;
};

/** Buys a new item from the quartermaster and equips it. */
export const buyEquipOp = (slot: EquipSlot, defId: string, load = true): Op => (q, log) => {
  const d = getDef(defId);
  if (d.shop === undefined || !defFits(slot, d)) return fail(log, '军需处不出售该装备');
  if (q.coins < d.shop) return fail(log, '英币不足');
  q.coins -= d.shop;
  log.bought.push({ def: defId, n: 1, cost: d.shop });
  const it = makeInst(defId);
  if (!seat(q, slot, it, log)) return false;
  if (load && (slot === 'primary' || slot === 'secondary')) loadWeapon(q, slot, log);
  return true;
};

/** Takes an item off and puts it in the stash (a rig/backpack keeps its contents). */
export const unequipOp = (slot: EquipSlot): Op => (q, log) => {
  const it = q.equip[slot];
  if (!it) return true;
  delete q.equip[slot];
  return autoPlace(q.stash, it) || fail(log, '仓库已满');
};

/** Installs an attachment on an equipped weapon, from the stash or bought; the old one returns to the stash. */
export const attachOp = (slot: WeaponSlot, attDef: string, buy: boolean): Op => (q, log) => {
  const w = q.equip[slot];
  const a = getDef(attDef).gear?.attachment;
  if (!w || !a) return fail(log, '没有可安装的武器');
  if (!getDef(w.def).gear!.weapon!.slots.includes(a.slot)) return fail(log, '该武器没有这个配件槽');
  if (w.att?.[a.slot] === attDef) return true;
  const cur = w.att?.[a.slot];
  if (cur && !autoPlace(q.stash, makeInst(cur))) return fail(log, '仓库已满');
  if (buy) {
    const d = getDef(attDef);
    if (d.shop === undefined || q.coins < d.shop) return fail(log, '英币不足');
    q.coins -= d.shop;
    log.bought.push({ def: attDef, n: 1, cost: d.shop });
  } else {
    const own = q.stash.items.find((i) => i.def === attDef);
    if (!own) return fail(log, '仓库里没有这个配件');
    removeItem(q.stash, own.uid);
    log.moved.push({ def: attDef, n: 1 });
  }
  w.att = { ...(w.att ?? {}), [a.slot]: attDef };
  return true;
};

/** Removes an attachment back to the stash. */
export const detachOp = (slot: WeaponSlot, attSlot: AttachSlot): Op => (q, log) => {
  const w = q.equip[slot];
  const cur = w?.att?.[attSlot];
  if (!w || !cur) return true;
  if (!autoPlace(q.stash, makeInst(cur))) return fail(log, '仓库已满');
  delete w.att![attSlot];
  if ((w.loaded ?? 0) > magSize(w)) { stow([...packGrids(q), q.stash], w.ammo!, w.loaded! - magSize(w)); w.loaded = magSize(w); }
  return true;
};

/** Switches the ammo type loaded in a weapon. */
export const loadOp = (slot: WeaponSlot, ammoDef: string): Op => (q, log) => loadWeapon(q, slot, log, ammoDef);

/** Buys or moves `n` more units of a supply (ammo / meds) into the pack. */
export const supplyOp = (def: string, n: number): Op => (q, log) => {
  ensureCarried(q, def, countCarried(q, def) + n, log);
  return log.bought.length + log.moved.length > 0 || fail(log, log.notes[0] ?? '无法补充');
};

/** Reserve targets for the equipped weapons (spare magazines) and the standard medical kit. */
export function supplyTargets(q: Profile): Map<string, number> {
  const t = new Map<string, number>();
  for (const slot of WEAPON_SLOTS) {
    const w = q.equip[slot];
    if (!w) continue;
    const ammo = w.ammo ?? defaultAmmo(q, getDef(w.def).gear!.weapon!.caliber);
    t.set(ammo, (t.get(ammo) ?? 0) + magSize(w) * RESERVE_MAGS[slot]);
  }
  for (const [def, n] of MED_TARGETS) t.set(def, Math.max(t.get(def) ?? 0, n));
  return t;
}

/** Loads both weapons and tops up spare ammo and medicine (stash first, then buys what is affordable). */
export const resupplyOp: Op = (q, log) => {
  for (const slot of WEAPON_SLOTS) loadWeapon(q, slot, log);
  for (const [def, n] of supplyTargets(q)) ensureCarried(q, def, n, log);
  return true;
};

/** Moves everything collected in raids (words, sentences, patterns, keycards) from the pack into the stash. */
export const unloadLootOp: Op = (q, log) => {
  for (const g of packGrids(q)) for (const it of [...g.items]) {
    const k = getDef(it.def).kind;
    if (!['word', 'form', 'sentence', 'pattern', 'key'].includes(k)) continue;
    const { x, y, rot } = it;
    removeItem(g, it.uid);
    if (autoPlace(q.stash, it)) log.moved.push({ def: it.def, n: 1 });
    else { placeAt(g, it, x, y, rot); log.notes.push('仓库已满'); break; }
  }
  return true;
};

/**
 * Knife run (跑刀): every piece of gear and the pockets go back to the stash, so the raid risks nothing.
 * The EDGE knife is always carried and never lost.
 */
export const knifeRunOp: Op = (q, log) => {
  for (const slot of EQUIP_SLOTS) if (q.equip[slot] && !unequipOp(slot)(q, log)) return false;
  for (const it of [...q.pockets.items]) {
    removeItem(q.pockets, it.uid);
    if (!autoPlace(q.stash, it)) return fail(log, '仓库已满');
    log.moved.push({ def: it.def, n: 1 });
  }
  return true;
};
export const isKnifeRun = (p: Profile) => EQUIP_SLOTS.every((s) => !p.equip[s]) && p.pockets.items.length === 0;

// ---------------------------------------------------------------- presets

export interface PresetSlot { def: string; att?: Partial<Record<AttachSlot, string>> }
export interface Preset {
  id: string; name: string; cn: string; desc: string;
  equip: Partial<Record<EquipSlot, PresetSlot>>;
  ammo: Partial<Record<WeaponSlot, string>>;
  meds: [string, number][];
}

export const PRESETS: Preset[] = [
  {
    id: 'budget', name: 'Budget', cn: '经济', desc: '冲锋枪 + 手枪，1 级防护。适合练手、刷白绿词汇。',
    equip: { primary: { def: 'g:swift' }, secondary: { def: 'g:verdict' }, helmet: { def: 'g:helmet_1' }, armor: { def: 'g:armor_1' }, rig: { def: 'g:rig_pouch' }, backpack: { def: 'g:bag_satchel' } },
    ammo: { primary: 'g:ammo_9mm_2', secondary: 'g:ammo_9mm_2' },
    meds: [['g:bandage', 2]],
  },
  {
    id: 'standard', name: 'Standard', cn: '标准', desc: '突击步枪（vis- 红点 + sta- 握把），2 级防护，大背包。',
    equip: { primary: { def: 'g:eloquence', att: { scope: 'g:att_vis', grip: 'g:att_sta' } }, secondary: { def: 'g:verdict' }, helmet: { def: 'g:helmet_2' }, armor: { def: 'g:armor_2' }, rig: { def: 'g:rig_harness' }, backpack: { def: 'g:bag_rucksack' } },
    ammo: { primary: 'g:ammo_5.56_3', secondary: 'g:ammo_9mm_2' },
    meds: [['g:bandage', 2], ['g:painkiller', 1]],
  },
  {
    id: 'elite', name: 'Elite', cn: '精英', desc: '射手步枪（pan- 全息 + anti- 制退器 + sta- 握把），3 级防护，满足机密模式门槛。',
    equip: { primary: { def: 'g:vigilant', att: { scope: 'g:att_pan', muzzle: 'g:att_anti', grip: 'g:att_sta' } }, secondary: { def: 'g:verdict', att: { mag: 'g:att_multi' } }, helmet: { def: 'g:helmet_3' }, armor: { def: 'g:armor_3' }, rig: { def: 'g:rig_arsenal' }, backpack: { def: 'g:bag_haversack' } },
    ammo: { primary: 'g:ammo_7.62_3', secondary: 'g:ammo_9mm_3' },
    meds: [['g:firstaid', 2], ['g:painkiller', 1]],
  },
];

/** Applies a preset: keeps matching gear, equips matches from the stash, buys the rest, then loads and packs supplies. */
export const presetOp = (pr: Preset): Op => (q, log) => {
  for (const slot of ['rig', 'backpack', 'armor', 'helmet', 'primary', 'secondary'] as EquipSlot[]) {
    const want = pr.equip[slot];
    if (!want) continue;
    if (q.equip[slot]?.def !== want.def) {
      const own = q.stash.items.filter((i) => i.def === want.def).sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))[0];
      if (own) { if (!equipOwnedOp(slot, own.uid, false)(q, log)) return false; }
      else if (!buyEquipOp(slot, want.def, false)(q, log)) return false;
    }
    for (const [, attDef] of Object.entries(want.att ?? {})) {
      if (!attDef) continue;
      const owned = q.stash.items.some((i) => i.def === attDef);
      if (!attachOp(slot as WeaponSlot, attDef, !owned)(q, log)) return false;
    }
  }
  for (const slot of WEAPON_SLOTS) if (pr.ammo[slot] && q.equip[slot]) loadWeapon(q, slot, log, pr.ammo[slot]);
  for (const [def, n] of supplyTargets(q)) if (getDef(def).gear?.ammo) ensureCarried(q, def, n, log);
  for (const [def, n] of pr.meds) ensureCarried(q, def, n, log);
  return true;
};

/** True when the equipped gear already matches a preset (supplies aside). */
export const presetActive = (p: Profile, pr: Preset) =>
  Object.entries(pr.equip).every(([slot, want]) => {
    const it = p.equip[slot as EquipSlot];
    return it?.def === want!.def && Object.entries(want!.att ?? {}).every(([s, a]) => it.att?.[s as AttachSlot] === a);
  });
