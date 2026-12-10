import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { initLexicon } from '../src/data/lexicon';
import { newProfile } from '../src/game/profile';
import { autoPlace } from '../src/items/grid';
import { makeInst } from '../src/items/items';
import { magSize } from '../src/items/weaponStats';
import { loadAmmo, weaponAt, type Loc } from '../src/game/inventory';
import { countStash } from '../src/economy/loadout';

beforeAll(() => initLexicon(JSON.parse(fs.readFileSync('public/data/lexicon.json', 'utf8'))));

describe('loading ammo out of raid (drop or double-click onto a gun)', () => {
  it('tops up the magazine from the stack and removes an emptied stack', () => {
    const p = newProfile();
    const w = p.equip.primary!;
    w.loaded = magSize(w) - 10;
    const ammo = makeInst(w.ammo!, { count: 10 });
    autoPlace(p.stash, ammo);
    const from: Loc = { kind: 'grid', grid: p.stash, role: 'stash' };
    const r = loadAmmo(p, ammo, from, w);
    expect(r).toMatchObject({ ok: true, n: 10 });
    expect(w.loaded).toBe(magSize(w));
    expect(p.stash.items.includes(ammo)).toBe(false);
  });

  it('swaps ammo type: the old rounds go back to the stash, none are lost or created', () => {
    const p = newProfile();
    const w = p.equip.primary!;
    const old = w.ammo!;
    w.loaded = 7;
    const other = old.replace(/_\d$/, (s) => (s === '_1' ? '_2' : '_1'));
    const ammo = makeInst(other, { count: 100 });
    autoPlace(p.stash, ammo);
    const before = countStash(p, old);
    const r = loadAmmo(p, ammo, { kind: 'grid', grid: p.stash, role: 'stash' }, w);
    expect(r.ok).toBe(true);
    expect(w.ammo).toBe(other);
    expect(w.loaded).toBe(magSize(w));
    expect(countStash(p, old) - before).toBe(7);
    expect(ammo.count).toBe(100 - magSize(w));
  });

  it('refuses the wrong calibre and a full magazine without touching anything', () => {
    const p = newProfile();
    const w = p.equip.primary!;
    const wrong = makeInst('g:ammo_5.56_1', { count: 30 });
    autoPlace(p.stash, wrong);
    w.loaded = 3;
    expect(loadAmmo(p, wrong, { kind: 'grid', grid: p.stash, role: 'stash' }, w).ok).toBe(false);
    expect([w.loaded, wrong.count]).toEqual([3, 30]);
    w.loaded = magSize(w);
    const same = makeInst(w.ammo!, { count: 5 });
    autoPlace(p.stash, same);
    expect(loadAmmo(p, same, { kind: 'grid', grid: p.stash, role: 'stash' }, w)).toMatchObject({ ok: false, reason: '弹匣已满' });
    expect(same.count).toBe(5);
  });

  it('finds the gun under a drop: a weapon slot, or any cell a gun covers in a grid', () => {
    const p = newProfile();
    expect(weaponAt(p, { kind: 'slot', slot: 'primary' })).toBe(p.equip.primary);
    expect(weaponAt(p, { kind: 'slot', slot: 'armor' })).toBeNull();
    const gun = makeInst('g:verdict');
    autoPlace(p.stash, gun);
    const to: Loc = { kind: 'grid', grid: p.stash, role: 'stash' };
    expect(weaponAt(p, to, gun.x + gun.w - 1, gun.y)).toBe(gun);
    expect(weaponAt(p, to, gun.x + gun.w, gun.y)).toBeNull();
  });
});
