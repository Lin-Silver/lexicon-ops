import * as THREE from 'three';
import type { Input } from '../core/input';
import type { Player } from './player';
import type { Ballistics } from '../combat/ballistics';
import type { Effects } from '../render/effects';
import type { ItemInst, WeaponStats } from '../data/types';
import { getDef } from '../data/lexicon';
import { buildGun, type GunModel, type GunKind } from '../render/guns';
import { KNIVES, knifeSkin, restAnim, type KnifeSkin } from './knives';
import { KnifeHand } from './knifeHand';
import { canvasTexture, noiseNormalMap } from '../render/materials';
import { mergeChildren } from '../render/merge';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { audio } from '../core/audio';
import { VIEWMODEL_LAYER } from '../render/renderer';
import { autoPlace, removeItem, type Grid } from '../items/grid';
import { makeInst } from '../items/items';
import { weaponMods, magSize, reserveFor, type WeaponMods } from '../items/weaponStats';

export { weaponMods, magSize, reserveFor, type WeaponMods } from '../items/weaponStats';

/** Gun inspect: offsets from the hip pose for the two held poses (kept small: the arms are cut off off-screen). */
export const GUN_INSPECT = [
  { x: -0.06, y: 0.04, z: 0.0, rx: 0.1, ry: 0.55, rz: 0.25 }, // muzzle swung left: the right side faces you
  { x: -0.05, y: 0.05, z: 0.0, rx: 0.25, ry: 0.35, rz: 0.9 }, // rolled over: the top and rail
];

/** Per-weapon hand offsets [x, y, z, pitch]: right hand onto the grip, left onto the handguard (pistol: cupped under the grip). */
const HAND_POSES: Record<GunKind, { right: number[]; left: number[] }> = {
  ar: { right: [0, 0, 0, 0], left: [0, 0, -0.33, 0] },
  smg: { right: [0, 0, 0, 0], left: [0, 0, -0.21, 0] },
  dmr: { right: [0, 0, 0, 0], left: [0, 0, -0.38, 0] },
  bolt: { right: [0, 0.05, -0.06, -0.3], left: [0, 0.024, -0.3, 0] },
  pistol: { right: [0, -0.002, -0.036, 0], left: [-0.004, -0.064, 0.02, 0] },
};

/** Player sleeve: tileable woodland camo with a fabric weave and fine cloth normals. */
function sleeveMaterial() {
  const cols = ['#5d624b', '#3c412f', '#7c785b', '#2b2f23', '#6a694b'];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tex = canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = cols[0];
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 170; i++) {
      ctx.fillStyle = cols[1 + (i % (cols.length - 1))];
      const x = rnd() * s, y = rnd() * s, rx = 9 + rnd() * 30, ry = 5 + rnd() * 16, a = rnd() * 3;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) { ctx.beginPath(); ctx.ellipse(x + ox, y + oy, rx, ry, a, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 0.07;
    for (let y = 0; y < s; y += 2) { ctx.fillStyle = (y / 2) % 2 ? '#000' : '#fff'; ctx.fillRect(0, y, s, 1); }
    for (let x = 0; x < s; x += 2) { ctx.fillStyle = (x / 2) % 2 ? '#fff' : '#000'; ctx.fillRect(x, 0, 1, s); }
    ctx.globalAlpha = 1;
  });
  tex.repeat.set(1.5, 1.2);
  const nrm = noiseNormalMap(256, 28, 1.4, 5);
  nrm.repeat.set(4, 3);
  return new THREE.MeshStandardMaterial({ map: tex, normalMap: nrm, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.93 });
}

export class WeaponSystem {
  readonly view = new THREE.Group(); // attached to the camera
  private holder = new THREE.Group();
  private gun: GunModel | null = null;
  private arms = new THREE.Group();
  private hands!: { right: THREE.Group; left: THREE.Group };
  slot: 'primary' | 'secondary' | 'melee' = 'primary';
  /** The knife is always carried (zero cost, never lost) and is drawn when no gun is equipped. */
  melee = false;
  /** The rigged glove (Blender model) that holds the knife; the gun hands above are separate. */
  private knifeHand!: KnifeHand;
  private armMats!: Record<'glove' | 'pad' | 'sleeve', THREE.Material>;
  /** Damped spring carrying the knife hand towards its animated target (position + rotation, with velocities). */
  private sp = { p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), fresh: true };
  /** The knife skin in use: its model and its handling. */
  skin: KnifeSkin = KNIVES.edge;
  private swingT = -1; // 0..1 while a slash plays
  private swingHit = false;
  private swingHeavy = false; // right click: the skin's heavy strike
  private strike = 0; // which light strike of the combo is playing
  private lastLight = -1e9; // when the last light strike started (melee clock, s): the combo resets after a pause
  private meleeClock = 0;
  private hitStop = 0; // brief slow-down of the swing when the blade connects
  private inspectT = -1; // 0..1 while inspecting the weapon (F)
  get inspecting() { return this.inspectT >= 0; }
  private inspectDur = 3;
  /** Knife hold at rest, relative to the camera (the skin's; tunable while play-testing). */
  get knifePose() { return this.skin.pose; }
  weapon: ItemInst | null = null;
  stats: WeaponStats | null = null;
  mods: WeaponMods = weaponMods({} as ItemInst);
  ads = 0; // 0..1
  reloading = 0; // remaining seconds
  private reloadTotal = 1;
  private cooldown = 0;
  private switching = 0;
  private triggerHeld = false;
  private kick = 0;
  private bob = 0;
  private swayX = 0;
  private swayY = 0;
  private boltCycle = 0;
  lowered = 0; // >0 while using items
  /** Fired shots this frame for AI hearing: [pos, loudness radius] */
  shotEvents: { pos: THREE.Vector3; radius: number }[] = [];

  constructor(camera: THREE.Camera, private equip: () => Partial<Record<'primary' | 'secondary', ItemInst>>, private grids: () => Grid[]) {
    camera.add(this.view);
    this.view.add(this.holder);
    this.buildArms();
    this.arms.traverse((o) => o.layers.set(VIEWMODEL_LAYER));
    this.knifeHand = new KnifeHand(this.armMats, VIEWMODEL_LAYER);
    this.setKnifeSkin('edge');
    // soft warm fill that only reaches the viewmodel layer (offsets the cold sky ambient on the gun)
    const fill = new THREE.PointLight(0xfff3e6, 0.3, 2, 1);
    fill.position.set(-0.25, 0.35, -0.1);
    fill.layers.set(VIEWMODEL_LAYER);
    camera.add(fill);
  }

  private buildArms() {
    const fabric = noiseNormalMap(128, 16, 1.1, 11);
    fabric.repeat.set(5, 5);
    const glove = new THREE.MeshStandardMaterial({ color: 0x2a2a29, roughness: 0.78, normalMap: fabric, normalScale: new THREE.Vector2(0.6, 0.6) });
    const pad = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.45, normalMap: fabric, normalScale: new THREE.Vector2(0.25, 0.25) });
    const sleeve = sleeveMaterial();
    // the knife hand's UVs (Blender smart projection) are denser than the gun hands': a coarser, softer weave
    const weave = noiseNormalMap(128, 16, 1.1, 11);
    weave.repeat.set(2.2, 2.2);
    this.armMats = {
      glove: new THREE.MeshStandardMaterial({ color: 0x2b2b2a, roughness: 0.8, normalMap: weave, normalScale: new THREE.Vector2(0.35, 0.35) }),
      pad: new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.42, normalMap: weave, normalScale: new THREE.Vector2(0.12, 0.12) }),
      sleeve,
    };
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const rb = (g: THREE.Group, mat: THREE.Material, w: number, h: number, d: number, p: THREE.Vector3, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.45), mat);
      m.position.copy(p); m.rotation.set(rx, ry, rz);
      g.add(m);
    };
    /** Capsule chain through the given joints (a finger, a thumb). */
    const digit = (g: THREE.Group, mat: THREE.Material, r: number, pts: THREE.Vector3[]) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
        const ri = r * (1 - i * 0.08);
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(ri, Math.max(0.001, len), 4, 10), mat);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
        g.add(m);
      }
    };
    /** Tapered limb from a (radius ra) to b (radius rb); sleeves get cloth folds bunched near a. */
    const limb = (g: THREE.Group, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb2: number, folds = 0) => {
      const len = a.distanceTo(b);
      const geo = new THREE.CylinderGeometry(rb2, ra, len, 22, folds ? 24 : 1);
      if (folds) {
        const p = geo.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const t = y / len + 0.5, ang = Math.atan2(z, x);
          const s = 1 + folds * (0.07 * Math.exp(-t * 3.5) * Math.sin(t * len * 95 + Math.sin(ang * 2 + 1) * 1.6) + 0.03 * Math.sin(ang * 3 + t * 8));
          p.setX(i, x * s); p.setZ(i, z * s);
        }
        geo.computeVertexNormals();
      }
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
      g.add(m);
    };

    // ---- right hand round the pistol grip (grip axis leans back ~14°) ----
    const right = new THREE.Group();
    const gripFront = (y: number) => 0.018 + ((-0.02 - y) / 0.118) * 0.026;
    const gripBack = (y: number) => 0.055 + ((-0.02 - y) / 0.118) * 0.033;
    rb(right, glove, 0.03, 0.1, 0.058, V(0.021, -0.072, 0.074), -0.25); // palm on the right/back of the grip
    rb(right, glove, 0.05, 0.036, 0.04, V(0.01, -0.034, 0.086), -0.25); // web of the hand behind the tang
    [-0.05, -0.073, -0.096].forEach((y, k) => {
      const zf = gripFront(y), zb = gripBack(y);
      digit(right, glove, k === 2 ? 0.0078 : 0.0088, [V(0.024, y, zb - 0.012), V(0.024, y - 0.002, zf + 0.002), V(0.004, y - 0.004, zf - 0.011), V(-0.019, y - 0.004, zf - 0.002)]);
    });
    digit(right, glove, 0.0082, [V(0.022, -0.03, 0.045), V(0.014, -0.031, 0.012), V(0.006, -0.04, -0.004), V(0.003, -0.05, 0.002)]); // index on the trigger
    digit(right, glove, 0.0095, [V(0.022, -0.026, 0.088), V(-0.012, -0.016, 0.078), V(-0.026, -0.01, 0.05), V(-0.027, -0.006, 0.026)]); // thumb over the left side
    rb(right, pad, 0.012, 0.075, 0.022, V(-0.012, -0.074, gripFront(-0.074) - 0.011), -0.25); // knuckle pad
    limb(right, glove, V(0.022, -0.09, 0.098), V(0.034, -0.12, 0.126), 0.031, 0.034); // wrist
    limb(right, glove, V(0.03, -0.11, 0.116), V(0.045, -0.135, 0.146), 0.039, 0.041); // cuff
    limb(right, sleeve, V(0.038, -0.12, 0.13), V(0.26, -0.56, 0.59), 0.041, 0.062, 1); // forearm, long enough that its end stays off-screen when the hand turns
    mergeChildren(right);
    // ---- left hand cupping the handguard: thumb along the right side, fingers over the left ----
    const left = new THREE.Group();
    rb(left, glove, 0.058, 0.026, 0.088, V(0.004, -0.026, 0.004)); // palm under the handguard
    [-0.032, -0.011, 0.01, 0.031].forEach((z, k) => {
      const pts = [V(-0.022, -0.026, z), V(-0.037, -0.009, z), V(-0.038, 0.017, z + 0.002), V(-0.031, 0.037, z + 0.004)];
      digit(left, glove, k === 3 ? 0.0076 : 0.0086, k === 3 ? pts.slice(0, 3) : pts);
    });
    rb(left, pad, 0.012, 0.02, 0.074, V(-0.033, -0.023, 0), 0, 0, 0.7); // knuckle pad
    digit(left, glove, 0.0095, [V(0.024, -0.026, 0.032), V(0.036, -0.006, 0.01), V(0.038, 0.011, -0.02)]); // thumb
    // wrist, glove cuff and forearm angled out towards a low left elbow
    limb(left, glove, V(-0.004, -0.034, 0.04), V(-0.045, -0.058, 0.068), 0.03, 0.033);
    limb(left, glove, V(-0.04, -0.055, 0.064), V(-0.07, -0.072, 0.085), 0.038, 0.04);
    limb(left, sleeve, V(-0.058, -0.066, 0.076), V(-0.66, -0.41, 0.49), 0.04, 0.062, 1);
    mergeChildren(left);
    this.arms.add(right, left);
    this.hands = { right, left };
  }

  equipSlot(slot: 'primary' | 'secondary', instant = false) {
    const w = this.equip()[slot];
    if (!w) return false;
    this.melee = false;
    this.holder.remove(this.knifeHand.root);
    this.hands.left.visible = true;
    this.swingT = -1;
    this.inspectT = -1;
    this.slot = slot;
    this.weapon = w;
    this.stats = getDef(w.def).gear!.weapon!;
    this.mods = weaponMods(w);
    if (this.gun) this.holder.remove(this.gun.group);
    this.gun = this.viewGun(this.stats.model as GunKind, w.att);
    this.holder.add(this.gun.group);
    this.gun.group.add(this.arms);
    // hands are modelled on the rifle grip/handguard; each weapon offsets them onto its own grip
    const pose = HAND_POSES[this.stats.model as GunKind];
    this.hands.right.position.fromArray(pose.right, 0);
    this.hands.right.rotation.set(pose.right[3], 0, 0);
    this.hands.left.position.fromArray(pose.left, 0);
    this.hands.left.rotation.set(pose.left[3], 0, 0);
    this.reloading = 0;
    this.switching = instant ? 0 : 0.45;
    audio.reload(1);
    return true;
  }

  /**
   * First-person gun models, built once per model and attachment set and reused: rebuilding on every
   * weapon switch or inventory change left the old model's geometry on the GPU for good.
   */
  private gunCache = new Map<string, GunModel>();
  private viewGun(kind: GunKind, att: ItemInst['att']) {
    const key = `${kind}|${Object.entries(att ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).sort().join(',')}`;
    let gun = this.gunCache.get(key);
    if (!gun) {
      gun = buildGun(kind, att);
      mergeChildren(gun.group);
      gun.group.traverse((o) => { o.castShadow = false; (o as THREE.Mesh).frustumCulled = false; o.layers.set(VIEWMODEL_LAYER); });
      this.gunCache.set(key, gun);
    }
    return gun;
  }

  /** Re-reads the equipped weapons (after inventory changes). */
  refresh() {
    const eq = this.equip();
    if (this.slot === 'melee' && this.melee) return; // keep the knife out; guns stay selectable with 1/2
    if (this.slot !== 'melee' && eq[this.slot]) this.equipSlot(this.slot, true);
    else if (eq.primary) this.equipSlot('primary', true);
    else if (eq.secondary) this.equipSlot('secondary', true);
    else this.equipMelee(true);
  }

  /** Swaps the knife model and handling. */
  setKnifeSkin(id: string | undefined) {
    const skin = knifeSkin(id);
    this.skin = skin;
    this.knifeHand.setKnife(skin);
    this.strike = 0;
    this.swingT = -1;
    this.inspectT = -1;
  }

  /** Draws the knife (no gun in hand). */
  equipMelee(instant = false) {
    if (this.gun) this.holder.remove(this.gun.group);
    this.gun = null;
    this.weapon = null;
    this.stats = null;
    this.mods = weaponMods({} as ItemInst);
    this.slot = 'melee';
    this.melee = true;
    this.reloading = 0;
    this.ads = 0;
    this.swingT = -1;
    this.inspectT = -1;
    this.holder.add(this.knifeHand.root);
    this.sp.fresh = true; // the spring starts from the lowered hold and swings the knife up
    this.switching = instant ? 0 : 0.26;
    if (!instant) audio.reload(1);
  }

  reset() {
    if (this.gun) this.holder.remove(this.gun.group);
    this.gun = null;
    this.weapon = null;
    this.stats = null;
    this.reloading = 0;
    this.ads = 0;
  }

  get busy() { return this.reloading > 0 || this.switching > 0 || this.lowered > 0; }
  get reserve() { return this.stats ? reserveFor(this.stats.caliber, this.grids()) : 0; }
  get ammoName() { return this.weapon?.ammo ? getDef(this.weapon.ammo).name : '—'; }

  /** Field of view multiplier for ADS & scopes. */
  fovMul() {
    if (!this.stats) return 1;
    const target = Math.min(this.stats.ads, this.mods.zoom);
    return THREE.MathUtils.lerp(1, target, this.ads);
  }
  scoped() { return this.ads > 0.95 && this.mods.zoom < 0.5; }

  update(dt: number, input: Input, player: Player, ballistics: Ballistics, fx: Effects, canFire: boolean) {
    this.shotEvents.length = 0;
    // selection: 1/2 guns, 3 knife, V quick slash, wheel cycles through what is carried
    const eq = this.equip();
    const order = (['primary', 'secondary', 'melee'] as const).filter((s) => s === 'melee' || eq[s]);
    if (input.wasPressed('Digit1') && eq.primary && this.slot !== 'primary') this.equipSlot('primary');
    else if (input.wasPressed('Digit2') && eq.secondary && this.slot !== 'secondary') this.equipSlot('secondary');
    else if ((input.wasPressed('Digit3') || input.wasPressed('KeyV')) && !this.melee) this.equipMelee(input.wasPressed('KeyV'));
    else if (input.wheel && !this.busy && order.length > 1) {
      const next = order[(order.indexOf(this.slot) + (input.wheel > 0 ? 1 : order.length - 1)) % order.length];
      if (next === 'melee') this.equipMelee(); else this.equipSlot(next);
    }
    // F: inspect the weapon in hand; anything else you do cancels it
    if (input.wasPressed('KeyF') && this.inspectT < 0 && !this.busy && this.swingT < 0 && !player.sprinting) {
      this.inspectT = 0;
      this.inspectDur = this.melee ? this.skin.inspectDur : 3.2;
      audio.reload(1);
    }
    if (this.inspectT >= 0) {
      if (player.sprinting || this.busy || input.isDown('Mouse0') || input.isDown('Mouse2') || input.wasPressed('KeyR') || input.wasPressed('KeyV')) this.inspectT = -1;
      else if ((this.inspectT += dt / this.inspectDur) >= 1) this.inspectT = -1;
    }
    if (this.melee) { this.updateMelee(dt, input, player, ballistics, canFire); return; }
    if (!this.weapon || !this.stats) return;
    const s = this.stats;
    this.cooldown -= dt;
    this.switching = Math.max(0, this.switching - dt);
    this.lowered = Math.max(0, this.lowered - dt);
    this.boltCycle = Math.max(0, this.boltCycle - dt);


    const wantAds = input.isDown('Mouse2') && !player.sprinting && this.switching <= 0 && this.lowered <= 0;
    this.ads += ((wantAds ? 1 : 0) - this.ads) * Math.min(1, dt * (wantAds ? 11 : 14));

    // reload
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= this.reloadTotal * 0.45 && this.reloading + dt > this.reloadTotal * 0.45) audio.reload(1);
      if (this.reloading <= 0) this.finishReload();
    } else if (input.wasPressed('KeyR')) this.startReload();

    // fire
    const trigger = input.isDown('Mouse0') && canFire && !player.sprinting;
    if (trigger && !this.busy && this.cooldown <= 0 && this.boltCycle <= 0 && (s.auto || !this.triggerHeld)) {
      if ((this.weapon.loaded ?? 0) > 0) this.fire(player, ballistics, fx);
      else if (!this.triggerHeld) { audio.click(900, 0.3); if (this.reserve > 0) this.startReload(); }
    }
    this.triggerHeld = trigger;

    this.animate(dt, input, player);
  }

  private fire(player: Player, ballistics: Ballistics, fx: Effects) {
    const s = this.stats!, w = this.weapon!;
    w.loaded = (w.loaded ?? 1) - 1;
    this.cooldown = 60 / s.rpm;
    if (s.model === 'bolt') this.boltCycle = 60 / s.rpm;
    const ammo = w.ammo ? getDef(w.ammo).gear!.ammo! : { level: 1, dmgMul: 1, caliber: s.caliber };
    const eye = player.eye();
    const dir = player.aimDir();
    // spread
    const moving = player.moving ? 1.6 : 1;
    const crouch = player.crouching ? 0.75 : 1;
    const deg = s.spread * this.mods.spread * moving * crouch * THREE.MathUtils.lerp(1, 0.1, this.ads) * (player.grounded ? 1 : 2.5);
    const sp = THREE.MathUtils.degToRad(deg) * 0.5;
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * sp;
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    ballistics.fire(eye, dir, s.velocity, s.damage * ammo.dmgMul, ammo.level, 'player', Math.random() < 0.35);
    // recoil
    const rk = THREE.MathUtils.degToRad(s.recoil) * this.mods.recoil * (this.ads > 0.5 ? 0.75 : 1) * (player.crouching ? 0.85 : 1);
    player.recoilPitch += rk * 0.45;
    player.pitch += rk * 0.55;
    player.recoilYaw += (Math.random() - 0.45) * rk * 0.45;
    this.kick = 1;
    // effects
    if (this.gun) {
      if (!this.mods.quiet) fx.muzzleFlash(this.gun.muzzle.clone().add(new THREE.Vector3(0, 0, -0.03)), s.model === 'pistol' ? 0.7 : 1, this.gun.group);
    }
    audio.gunshot(s.model as GunKind, undefined, this.mods.quiet);
    this.shotEvents.push({ pos: eye.clone(), radius: this.mods.quiet ? 28 : 150 });
    if (w.loaded === 0 && this.reserve > 0) setTimeout(() => this.startReload(), 180);
  }

  startReload() {
    const w = this.weapon, s = this.stats;
    if (!w || !s || this.reloading > 0) return;
    if ((w.loaded ?? 0) >= magSize(w) && w.ammo && this.hasAmmo(w.ammo)) return;
    const type = this.chooseAmmo();
    if (!type) { audio.click(600, 0.3); return; }
    this.reloadTotal = s.reload * ((w.loaded ?? 0) === 0 ? 1.15 : 1);
    this.reloading = this.reloadTotal;
    audio.reload(0);
  }

  private hasAmmo(def: string) { return this.grids().some((g) => g.items.some((i) => i.def === def && (i.count ?? 0) > 0)); }

  private chooseAmmo(): string | null {
    const w = this.weapon!, cal = this.stats!.caliber;
    if (w.ammo && this.hasAmmo(w.ammo)) return w.ammo;
    let best: string | null = null, lv = 0;
    for (const g of this.grids()) for (const it of g.items) {
      const a = getDef(it.def).gear?.ammo;
      if (a && a.caliber === cal && (it.count ?? 0) > 0 && a.level > lv) { best = it.def; lv = a.level; }
    }
    return best;
  }

  private finishReload() {
    const w = this.weapon!;
    const type = this.chooseAmmo();
    if (!type) return;
    const grids = this.grids();
    if (w.ammo && w.ammo !== type && (w.loaded ?? 0) > 0) {
      // swap ammo type: return loaded rounds to the inventory
      for (const g of grids) if (autoPlace(g, makeInst(w.ammo, { count: w.loaded }))) break;
      w.loaded = 0;
    }
    if (w.ammo !== type) w.loaded = 0;
    w.ammo = type;
    let need = magSize(w) - (w.loaded ?? 0);
    for (const g of grids) {
      for (const it of [...g.items]) {
        if (need <= 0) break;
        if (it.def !== type) continue;
        const take = Math.min(need, it.count ?? 0);
        it.count = (it.count ?? 0) - take;
        need -= take;
        w.loaded = (w.loaded ?? 0) + take;
        if ((it.count ?? 0) <= 0) removeItem(g, it.uid);
      }
    }
  }

  private updateMelee(dt: number, input: Input, player: Player, ballistics: Ballistics, canFire: boolean) {
    const skin = this.skin;
    this.switching = Math.max(0, this.switching - dt);
    this.lowered = Math.max(0, this.lowered - dt);
    this.cooldown -= dt;
    this.kick = Math.max(0, this.kick - dt * 7);
    // left click / V: the skin's light combo; right click: its heavy strike
    const light = input.wasPressed('Mouse0') || input.wasPressed('KeyV') || (input.isDown('Mouse0') && this.swingT < 0);
    const heavy = !light && (input.wasPressed('Mouse2') || (input.isDown('Mouse2') && this.swingT < 0));
    const now = (this.meleeClock += dt);
    if ((light || heavy) && canFire && !this.busy && this.cooldown <= 0) {
      this.inspectT = -1;
      this.swingT = 0;
      this.swingHit = false;
      this.swingHeavy = heavy;
      if (light) {
        // the chain carries on while you keep swinging; after a pause it starts again from the first strike
        this.strike = now - this.lastLight > 0.75 ? 0 : (this.strike + 1) % skin.light.length;
        this.lastLight = now;
        audio.swing();
      }
      this.cooldown = (heavy ? skin.heavy : skin.light[this.strike]).cooldown;
      this.shotEvents.push({ pos: player.eye(), radius: 5 });
    }
    const st = this.swingHeavy ? skin.heavy : skin.light[this.strike];
    if (this.swingT >= 0) {
      this.hitStop -= dt;
      const prev = this.swingT;
      this.swingT += (dt * (this.hitStop > 0 ? 0.12 : 1)) / st.dur;
      if (this.swingHeavy && prev < st.at - 0.14 && this.swingT >= st.at - 0.14) audio.swing();
      if (!this.swingHit && this.swingT >= st.at) {
        this.swingHit = true;
        // unaware targets are taken down silently whatever they wear; otherwise the strike's own damage
        // (a hit at head height is not a 2.1x headshot) and armour still matters
        const hit = ballistics.melee(player.eye(), player.aimDir(), st.reach, 'player',
          (t, zone) => (t.isUnaware?.() ? { dmg: 220, pen: 99 } : { dmg: zone === 'head' ? st.head : st.body, pen: st.pen }));
        if (hit && 'target' in hit) {
          // connect: the blade bites (hit-stop) and the view jolts with the cut
          audio.stab();
          this.kick = 1;
          this.hitStop = st.stop;
          this.springKick(this.swingHeavy ? 1.4 : 1);
          player.recoilPitch -= this.swingHeavy ? 0.02 : 0.012;
          player.recoilYaw += this.swingHeavy ? 0 : this.strike % 2 ? -0.016 : 0.016;
        } else if (hit) {
          // blade meets a wall: sparks, a clank and a bounce
          audio.impact(hit.wall, true);
          this.kick = 0.8;
          this.hitStop = 0.04;
          this.springKick(1.3);
          player.recoilPitch += 0.008;
        }
      }
      if (this.swingT >= 1) this.swingT = -1;
    }
    const hspeed = Math.hypot(player.vel.x, player.vel.z);
    this.bob += dt * hspeed * (player.sprinting ? 1.6 : 2.1);
    const bobAmt = player.grounded ? Math.min(1, hspeed / 4) : 0;
    this.swayX += (-input.mouseDX * 0.00025 - this.swayX) * Math.min(1, dt * 8);
    this.swayY += (input.mouseDY * 0.00025 - this.swayY) * Math.min(1, dt * 8);
    const o = restAnim();
    const tb = performance.now() / 1000;
    o.x += Math.sin(this.bob) * 0.014 * bobAmt + this.swayX;
    o.y += Math.abs(Math.cos(this.bob)) * 0.014 * bobAmt + this.swayY + Math.sin(tb * 1.6) * 0.002; // walk bob, breathing
    o.rx += Math.sin(tb * 1.6 + 1) * 0.008;
    o.rz += Math.sin(this.bob) * 0.035 * bobAmt;
    if (player.sprinting) { o.y -= 0.035; o.x += 0.025; o.rx -= 0.45; o.ry += 0.2; o.rz -= 0.15; o.flex += 0.25; }
    if (this.swingT >= 0) skin.swing(this.swingT, this.strike, this.swingHeavy, o);
    if (this.inspectT >= 0) skin.inspect(this.inspectT, o);
    const kp = skin.pose;
    o.flex += kp.flex; o.dev += kp.dev;
    // target hold: the skin's rest pose, offset in camera space and turned about the wrist
    const p = this._p.set(kp.x + o.x, kp.y + o.y, kp.z + o.z);
    p.y -= Math.max(this.switching / 0.3, this.lowered > 0 ? 1 : 0) * 0.32;
    const q = this._q.setFromEuler(this._eu.set(o.rx, o.ry, o.rz + player.lean * -0.15)).multiply(this._q2.setFromEuler(this._eu.set(kp.rx, kp.ry, kp.rz)));
    // looking around makes the hand lag and swing back (inertia); strikes track tightly, idle floats
    if (!this.sp.fresh) { this.sp.w.y += input.mouseDX * 0.0016; this.sp.w.x += input.mouseDY * 0.0016; }
    // stiffer while swinging/inspecting so the hand keeps up with the quicker (about 12 % faster) knife animations
    const [k, zeta] = this.swingT >= 0 ? [1420, 0.8] : this.inspectT >= 0 ? [540, 0.85] : [170, 0.62];
    this.stepSpring(dt, p, q, k, zeta);
    this.knifeHand.pose(o, tb, this.view);
    this.view.visible = true;
  }

  private _p = new THREE.Vector3();
  private _q = new THREE.Quaternion();
  private _q2 = new THREE.Quaternion();
  private _eu = new THREE.Euler();
  private _e = new THREE.Quaternion();
  private _dq = new THREE.Quaternion();
  private _ax = new THREE.Vector3();
  /** Semi-implicit damped spring (sub-stepped at 240 Hz) for the hand's position and rotation. */
  private stepSpring(dt: number, p: THREE.Vector3, q: THREE.Quaternion, k: number, zeta: number) {
    const s = this.sp;
    if (s.fresh) { s.p.copy(p); s.q.copy(q); s.v.set(0, 0, 0); s.w.set(0, 0, 0); s.fresh = false; }
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, c = 2 * Math.sqrt(k) * zeta;
    const e = this._e, dq = this._dq, ax = this._ax;
    for (let i = 0; i < n; i++) {
      s.v.addScaledVector(ax.copy(p).sub(s.p).multiplyScalar(k).addScaledVector(s.v, -c), h);
      s.p.addScaledVector(s.v, h);
      e.copy(q).multiply(dq.copy(s.q).invert());
      if (e.w < 0) e.set(-e.x, -e.y, -e.z, -e.w);
      const sh = Math.hypot(e.x, e.y, e.z), ang = 2 * Math.atan2(sh, e.w);
      ax.set(e.x, e.y, e.z).multiplyScalar(sh > 1e-9 ? ang / sh : 2);
      s.w.addScaledVector(ax.multiplyScalar(k).addScaledVector(s.w, -c), h);
      const wl = s.w.length();
      if (wl > 1e-9) s.q.premultiply(dq.setFromAxisAngle(ax.copy(s.w).divideScalar(wl), wl * h));
    }
    s.q.normalize();
    this.holder.position.copy(s.p);
    this.holder.quaternion.copy(s.q);
  }
  /** The blade connecting jolts the hand back (it then springs forward again). */
  private springKick(mag: number) {
    this.sp.v.z += 0.35 * mag;
    this.sp.w.x += 2.4 * mag;
  }

  private animate(dt: number, input: Input, player: Player) {
    if (!this.gun) return;
    const hspeed = Math.hypot(player.vel.x, player.vel.z);
    this.bob += dt * hspeed * (player.sprinting ? 1.6 : 2.1);
    const bobAmt = player.grounded ? Math.min(1, hspeed / 4) * (1 - this.ads * 0.85) : 0;
    this.swayX += (-input.mouseDX * 0.00025 - this.swayX) * Math.min(1, dt * 8);
    this.swayY += (input.mouseDY * 0.00025 - this.swayY) * Math.min(1, dt * 8);
    this.kick = Math.max(0, this.kick - dt * 12);
    const hip = this.stats!.model === 'pistol' ? new THREE.Vector3(0.12, -0.115, -0.37) : new THREE.Vector3(0.16, -0.15, -0.39);
    const adsPos = new THREE.Vector3(0, -this.gun.sightY, -this.gun.sightZ);
    const p = hip.lerp(adsPos, this.ads);
    p.x += Math.sin(this.bob) * 0.012 * bobAmt + this.swayX * (1 - this.ads * 0.7);
    p.y += Math.abs(Math.cos(this.bob)) * 0.012 * bobAmt + this.swayY * (1 - this.ads * 0.7);
    p.z += this.kick * (this.stats!.model === 'bolt' ? 0.07 : 0.035);
    // at the hip the muzzle toes in slightly towards the crosshair
    let rotX = this.kick * 0.05, rotY = 0.045 * (1 - this.ads), rotZ = 0;
    if (player.sprinting) { p.x += 0.04; p.y -= 0.05; rotY = 0.6; rotX = -0.25; rotZ = 0.2; }
    const down = Math.max(this.switching / 0.45, this.lowered > 0 ? 1 : 0);
    if (this.reloading > 0) {
      const k = Math.sin((1 - this.reloading / this.reloadTotal) * Math.PI);
      p.y -= 0.08 * k; rotX -= 0.35 * k; rotZ += 0.5 * k;
    }
    if (this.inspectT >= 0) {
      // two held poses: the right side (ejection port) turned towards you, then rolled over to show the top
      const t = this.inspectT, ss = THREE.MathUtils.smoothstep;
      const a = ss(t, 0, 0.16) * (1 - ss(t, 0.86, 1)), b = ss(t, 0.42, 0.62);
      const P = GUN_INSPECT[0], Q = GUN_INSPECT[1], m = (k: keyof typeof P) => THREE.MathUtils.lerp(P[k], Q[k], b) * a;
      p.x += m('x'); p.y += m('y'); p.z += m('z');
      rotX += m('rx'); rotY += m('ry'); rotZ += m('rz') + Math.sin(t * Math.PI * 6) * 0.01 * a; // a little hand life
    }
    p.y -= down * 0.35;
    this.holder.position.lerp(p, Math.min(1, dt * 18));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ + player.lean * -0.15));
    this.holder.quaternion.slerp(q, Math.min(1, dt * 12));
    // hide viewmodel when looking through a magnified scope
    this.view.visible = !this.scoped();
  }
}
