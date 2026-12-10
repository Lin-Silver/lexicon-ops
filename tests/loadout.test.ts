import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { initLexicon, getDef, pools } from '../src/data/lexicon';
import { newProfile, EQUIP_SLOTS, type Profile } from '../src/game/profile';
import { autoPlace, newGrid } from '../src/items/grid';
import { makeInst } from '../src/items/items';
import { magSize } from '../src/items/weaponStats';
import {
  commit, preview, buyEquipOp, equipOwnedOp, resupplyOp, presetOp, presetActive, unloadLootOp, attachOp, supplyOp,
  countCarried, PRESETS, RESERVE_MAGS, shopFor, knifeRunOp, isKnifeRun,
} from '../src/economy/loadout';

beforeAll(() => initLexicon(JSON.parse(fs.readFileSync('public/data/lexicon.json', 'utf8'))));

const fresh = (coins = 1_000_000): Profile => { const p = newProfile(); p.coins = coins; return p; };

describe('loadout preparation (EngCoin)', () => {
  it('buys and equips a weapon: old one goes to the stash, magazine is loaded and paid for', () => {
    const p = fresh();
    const before = p.coins;
    const r = commit(p, buyEquipOp('primary', 'g:eloquence'));
    expect(r.ok).toBe(true);
    expect(p.equip.primary!.def).toBe('g:eloquence');
    expect(p.equip.primary!.loaded).toBe(magSize(p.equip.primary!));
    expect(p.stash.items.some((i) => i.def === 'g:swift')).toBe(true);
    const ammo = getDef(p.equip.primary!.ammo!);
    expect(ammo.gear!.ammo!.caliber).toBe('5.56');
    expect(before - p.coins).toBe(getDef('g:eloquence').shop! + 30 * ammo.shop!);
    expect(r.cost).toBe(before - p.coins);
  });

  it('is atomic: a failed purchase leaves the profile untouched', () => {
    const p = fresh(100);
    const snapshot = JSON.stringify(p);
    const r = commit(p, buyEquipOp('primary', 'g:vigilant'));
    expect(r.ok).toBe(false);
    expect(r.log.notes[0]).toContain('英币不足');
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('previews the cost without changing anything', () => {
    const p = fresh(50);
    const snapshot = JSON.stringify(p);
    const pv = preview(p, presetOp(PRESETS[2]));
    expect(pv.ok).toBe(true);
    expect(pv.cost).toBeGreaterThan(200_000);
    expect(pv.afford).toBe(false);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('equips an owned stash item for free', () => {
    const p = fresh();
    const vest = makeInst('g:armor_3');
    autoPlace(p.stash, vest);
    const before = p.coins;
    expect(commit(p, equipOwnedOp('armor', vest.uid)).ok).toBe(true);
    expect(p.equip.armor!.uid).toBe(vest.uid);
    expect(p.coins).toBe(before);
    expect(p.stash.items.some((i) => i.def === 'g:armor_2')).toBe(true);
  });

  it('hands the old rig contents over to a new rig', () => {
    const p = fresh();
    const carried = countCarried(p, 'g:ammo_9mm_2');
    expect(carried).toBe(120);
    expect(commit(p, buyEquipOp('rig', 'g:rig_harness')).ok).toBe(true);
    expect(p.equip.rig!.def).toBe('g:rig_harness');
    expect(countCarried(p, 'g:ammo_9mm_2')).toBe(120);
    const old = p.stash.items.find((i) => i.def === 'g:rig_pouch')!;
    expect(old.grid!.items).toHaveLength(0);
  });

  it('resupply loads both weapons and packs spare magazines and medicine', () => {
    const p = fresh();
    p.equip.primary!.loaded = 3;
    expect(commit(p, resupplyOp).ok).toBe(true);
    const prim = p.equip.primary!, sec = p.equip.secondary!;
    expect(prim.loaded).toBe(magSize(prim));
    expect(sec.loaded).toBe(magSize(sec));
    const need = (w: typeof prim, k: 'primary' | 'secondary') => magSize(w) * RESERVE_MAGS[k];
    if (prim.ammo === sec.ammo) expect(countCarried(p, prim.ammo!)).toBeGreaterThanOrEqual(need(prim, 'primary') + need(sec, 'secondary'));
    else {
      expect(countCarried(p, prim.ammo!)).toBeGreaterThanOrEqual(need(prim, 'primary'));
      expect(countCarried(p, sec.ammo!)).toBeGreaterThanOrEqual(need(sec, 'secondary'));
    }
    expect(countCarried(p, 'g:bandage')).toBeGreaterThanOrEqual(2);
    expect(countCarried(p, 'g:painkiller')).toBeGreaterThanOrEqual(1);
  });

  it('resupply with no money only uses what is owned', () => {
    const p = fresh(0);
    p.equip.primary!.loaded = 0;
    const r = commit(p, resupplyOp);
    expect(r.ok).toBe(true);
    expect(p.coins).toBe(0);
    expect(p.equip.primary!.loaded).toBe(magSize(p.equip.primary!)); // starter rig carries 9mm
  });

  it('applies a preset: gear, affixes, loaded weapons and supplies', () => {
    const p = fresh();
    const r = commit(p, presetOp(PRESETS[1]));
    expect(r.ok).toBe(true);
    expect(presetActive(p, PRESETS[1])).toBe(true);
    expect(p.equip.primary!.att).toMatchObject({ scope: 'g:att_vis', grip: 'g:att_sta' });
    expect(p.equip.primary!.ammo).toBe('g:ammo_5.56_3');
    expect(p.equip.primary!.loaded).toBe(30);
    expect(countCarried(p, 'g:ammo_5.56_3')).toBeGreaterThanOrEqual(90);
    // the starter sta- grip in the stash is reused instead of bought
    expect(r.log.bought.some((b) => b.def === 'g:att_sta')).toBe(false);
    // applying it again costs nothing
    expect(preview(p, presetOp(PRESETS[1])).cost).toBe(0);
  });

  it('installs an affix from the stash and returns the replaced one', () => {
    const p = fresh();
    expect(commit(p, attachOp('primary', 'g:att_vis', true)).ok).toBe(true);
    expect(commit(p, attachOp('primary', 'g:att_pan', true)).ok).toBe(true);
    expect(p.equip.primary!.att!.scope).toBe('g:att_pan');
    expect(p.stash.items.some((i) => i.def === 'g:att_vis')).toBe(true);
  });

  it('buys supplies into the pack', () => {
    const p = fresh();
    const n0 = countCarried(p, 'g:firstaid');
    expect(commit(p, supplyOp('g:firstaid', 1)).ok).toBe(true);
    expect(countCarried(p, 'g:firstaid')).toBe(n0 + 1);
  });

  it('moves collected words from the pack to the stash', () => {
    const p = fresh();
    const w = makeInst(pools.word[2][0]);
    autoPlace(p.equip.backpack!.grid!, w);
    expect(commit(p, unloadLootOp).ok).toBe(true);
    expect(p.equip.backpack!.grid!.items.some((i) => i.uid === w.uid)).toBe(false);
    expect(p.stash.items.some((i) => i.uid === w.uid)).toBe(true);
  });

  it('knife run: all gear and pocket items go to the stash, nothing is spent', () => {
    const p = fresh();
    const carried = [...EQUIP_SLOTS.map((s) => p.equip[s]?.uid), ...p.pockets.items.map((i) => i.uid)].filter(Boolean);
    expect(carried.length).toBeGreaterThan(3);
    expect(isKnifeRun(p)).toBe(false);
    const before = p.coins;
    const r = commit(p, knifeRunOp);
    expect(r.ok).toBe(true);
    expect(isKnifeRun(p)).toBe(true);
    expect(p.coins).toBe(before);
    for (const uid of carried) expect(p.stash.items.some((i) => i.uid === uid)).toBe(true);
  });

  it('knife run with a full stash fails without losing anything', () => {
    const p = fresh();
    p.stash = newGrid(1, 1);
    const snapshot = JSON.stringify(p);
    const r = commit(p, knifeRunOp);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('sells gear for every slot', () => {
    for (const s of ['primary', 'secondary', 'helmet', 'armor', 'rig', 'backpack'] as const) expect(shopFor(s).length).toBeGreaterThan(0);
  });
});
