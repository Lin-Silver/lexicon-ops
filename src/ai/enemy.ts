import * as THREE from 'three';
import { buildSoldier, animateSoldier, type Faction, type SoldierRig } from './soldier';
import type { Hittable, Ballistics } from '../combat/ballistics';
import { resolveHit, type HitZone } from '../combat/damage';
import { rayCapsule, raySphere } from '../combat/hitbox';
import type { CollisionWorld } from '../world/collision';
import type { Nav } from '../world/nav';
import type { AIZone } from '../world/harbor';
import type { Effects } from '../render/effects';
import type { GunKind } from '../render/guns';
import { getDef } from '../data/lexicon';
import { audio } from '../core/audio';

export type AIState = 'patrol' | 'investigate' | 'combat' | 'search' | 'loot' | 'extract' | 'dead';

export interface Actor { id: string; faction: Faction | 'player'; alive: boolean; eye(): THREE.Vector3; chest(): THREE.Vector3; crouching: boolean; moving: boolean }

export interface AIContext {
  time: number;
  collision: CollisionWorld;
  nav: Nav;
  ballistics: Ballistics;
  fx: Effects;
  actors: Actor[];
  noises: { pos: THREE.Vector3; radius: number; t: number; source: string }[];
  lootTargets: () => { id: string; pos: THREE.Vector3 }[];
  onRummage: (lootId: string, e: Enemy) => void;
  extractions: THREE.Vector3[];
  onExtract: (e: Enemy) => void;
  classified: boolean;
}

export interface Loadout { weapon: string; ammo: string; armor: string; helmet: string; armorDur: number; helmetDur: number }

const tmpV = new THREE.Vector3();
const PERCEIVE_EVERY = 0.2;

export type AIDifficulty = 'easy' | 'normal' | 'hard';
interface AITuning {
  acc: Record<Faction, number>; // aim error in degrees at point blank
  react: [number, number]; // seconds from spotting to the first shot
  hitReact: number; // seconds to return fire after being shot
  dmg: number; // damage multiplier on AI bullets
  burst: [number, number]; // rounds per burst (automatic weapons)
  pause: [number, number]; // seconds between bursts
  gain: number; // how fast they spot the player
  range: number; // maximum sight distance (m)
  warm: number; // aim error multiplier on the first shot, easing to 1 over WARM_UP seconds of engagement
  head: number; // chance to aim at the head
  hear: number; // hearing radius multiplier (footsteps, gunfire, alarms)
  fov: number; // half-angle of the view cone (radians)
  side: number; // distance (m) within which they notice things off to the side
}
/** "hard" is the original tuning; "normal" (default) and "easy" give the player more room. */
export const AI_TUNING: Record<AIDifficulty, AITuning> = {
  easy: { acc: { guard: 9, rival: 7, boss: 5.5 }, react: [1.6, 2.6], hitReact: 0.85, dmg: 0.45, burst: [2, 3], pause: [1.5, 2.6], gain: 0.4, range: 55, warm: 3, head: 0.03, hear: 0.5, fov: 0.9, side: 8 },
  normal: { acc: { guard: 6.5, rival: 5, boss: 3.8 }, react: [1.2, 2.0], hitReact: 0.6, dmg: 0.6, burst: [2, 3], pause: [1.2, 2.2], gain: 0.5, range: 70, warm: 2.4, head: 0.05, hear: 0.65, fov: 1.0, side: 12 },
  hard: { acc: { guard: 3.2, rival: 2.2, boss: 1.6 }, react: [0.5, 1.0], hitReact: 0.25, dmg: 1, burst: [3, 5], pause: [0.6, 1.4], gain: 1, range: 110, warm: 1.3, head: 0.18, hear: 1, fov: 1.15, side: 18 },
};
const WARM_UP = 2.5;
let tuning = AI_TUNING.normal;
/** Applies to soldiers spawned afterwards (call before a raid starts). */
export function setAIDifficulty(d: AIDifficulty | undefined) { tuning = AI_TUNING[d ?? 'normal'] ?? AI_TUNING.normal; }
const between = ([a, b]: [number, number]) => a + Math.random() * (b - a);

export class Enemy implements Hittable, Actor {
  readonly rig: SoldierRig;
  alive = true;
  hp: number;
  maxHp: number;
  state: AIState;
  yaw = 0;
  private aimPitch = 0;
  private path: THREE.Vector3[] = [];
  private pathIdx = 0;
  private repathT = 0;
  private waitT = 0;
  private perceiveT = Math.random() * PERCEIVE_EVERY;
  private phase = 0;
  private speed = 0;
  awareness = 0;
  target: Actor | null = null;
  private lastSeen = new THREE.Vector3();
  private lastSeenT = -99;
  private canSee = false;
  private reactT = 0;
  private fireT = 0;
  private burst = 0;
  private burstLen = 3;
  private engageT = 0; // seconds of continuous engagement (aim settles in)
  private strafe = 1;
  private strafeT = 0;
  private crouch = 0;
  private searchT = 0;
  private deathT = 0;
  private deathY = 0;
  private lootDone = 0;
  private lootTarget: { id: string; pos: THREE.Vector3 } | null = null;
  armor: { level: number; dur: number };
  helmet: { level: number; dur: number };
  readonly accuracy: number; // degrees of aim error at 0m
  readonly gun: GunKind;
  private rpm: number;
  private dmg: number;
  private pen: number;
  private readonly tune = tuning;
  private velocity: number;
  private auto: boolean;
  carried: string[] = []; // extra loot def ids (rummaged / special)
  killedBy = '';
  /** Training dummy (Boot Camp): stands still, never notices or shoots anyone. */
  dummy = false;
  /** Seconds since death. */
  get deathTime() { return this.alive ? 0 : this.deathT; }

  constructor(readonly id: string, readonly faction: Faction, readonly zone: AIZone | null, readonly loadout: Loadout, spawn: THREE.Vector3, classified: boolean) {
    const w = getDef(loadout.weapon).gear!.weapon!;
    this.gun = w.model as GunKind;
    this.rpm = w.rpm; this.dmg = w.damage * getDef(loadout.ammo).gear!.ammo!.dmgMul * tuning.dmg; this.velocity = w.velocity; this.auto = w.auto;
    this.pen = getDef(loadout.ammo).gear!.ammo!.level;
    this.rig = buildSoldier(faction, this.gun);
    this.rig.root.position.copy(spawn);
    this.maxHp = this.hp = faction === 'boss' ? 170 : 100;
    this.armor = { level: getDef(loadout.armor).gear!.armor!.level, dur: loadout.armorDur };
    this.helmet = { level: getDef(loadout.helmet).gear!.armor!.level, dur: loadout.helmetDur };
    this.accuracy = tuning.acc[faction] * (classified ? 0.85 : 1);
    this.state = faction === 'rival' ? 'loot' : 'patrol';
    this.yaw = Math.random() * Math.PI * 2;
  }

  get pos() { return this.rig.root.position; }
  isUnaware() { return this.state !== 'combat' && this.awareness < 1; }
  get crouching() { return this.crouch > 0.5; }
  get moving() { return this.speed > 0.3; }
  eye() { return tmpV.set(this.pos.x, this.pos.y + 1.62 - this.crouch * 0.42, this.pos.z).clone(); }
  chest() { return new THREE.Vector3(this.pos.x, this.pos.y + 1.25 - this.crouch * 0.38, this.pos.z); }

  // ---------- damage ----------
  testRay(o: THREE.Vector3, d: THREE.Vector3, maxDist: number) {
    if (!this.alive) return null;
    const p = this.pos;
    if (tmpV.copy(p).sub(o).lengthSq() > (maxDist + 2) ** 2 && o.distanceTo(p) > maxDist + 2) return null;
    const cy = this.crouch * 0.4;
    const head = new THREE.Vector3(p.x, p.y + 1.62 - cy, p.z);
    const th = raySphere(o, d, head, 0.15);
    let best: { dist: number; zone: HitZone } | null = th !== null && th <= maxDist ? { dist: th, zone: 'head' } : null;
    const tb = rayCapsule(o, d, new THREE.Vector3(p.x, p.y + 1.0 - cy, p.z), new THREE.Vector3(p.x, p.y + 1.42 - cy, p.z), 0.24);
    if (tb !== null && tb <= maxDist && (!best || tb < best.dist)) best = { dist: tb, zone: 'body' };
    const tl = rayCapsule(o, d, new THREE.Vector3(p.x, p.y + 0.12, p.z), new THREE.Vector3(p.x, p.y + 0.85 - cy, p.z), 0.19);
    if (tl !== null && tl <= maxDist && (!best || tl < best.dist)) best = { dist: tl, zone: 'limb' };
    return best;
  }

  /** Set by the raid so it can report hits to the player. */
  onDamaged?: (e: Enemy, zone: HitZone, attacker: string, killed: boolean) => void;

  onHit(dmg: number, pen: number, zone: HitZone, from: THREE.Vector3, attacker: string) {
    if (!this.alive) return;
    const r = resolveHit(dmg, pen, zone, this.helmet, this.armor);
    if (r.protectedBy === 'helmet') this.helmet.dur -= r.armorLoss;
    if (r.protectedBy === 'armor') this.armor.dur -= r.armorLoss;
    this.hp -= r.hp;
    // react: turn toward the shooter
    this.lastSeen.copy(from);
    this.lastSeenT = performance.now() / 1000;
    this.awareness = 1;
    if (this.state !== 'combat') { this.state = 'combat'; this.reactT = this.tune.hitReact; this.engageT = 0; }
    if (this.hp <= 0) this.die(attacker);
    this.onDamaged?.(this, zone, attacker, this.hp <= 0);
  }

  private die(attacker: string) {
    this.alive = false;
    this.state = 'dead';
    this.killedBy = attacker;
    this.deathT = 0;
    this.deathY = this.pos.y;
  }

  // ---------- update ----------
  update(dt: number, ctx: AIContext) {
    if (!this.alive) { this.animateDeath(dt); return; }
    if (this.dummy) { this.rig.root.rotation.y = this.yaw; animateSoldier(this.rig, 0, 0, 0, 0); return; }
    this.perceiveT -= dt;
    if (this.perceiveT <= 0) { this.perceiveT = PERCEIVE_EVERY; this.perceive(ctx); }
    const now = ctx.time;

    let wantSpeed = 0;
    let lookAt: THREE.Vector3 | null = null;
    switch (this.state) {
      case 'patrol': {
        if (this.waitT > 0) { this.waitT -= dt; break; }
        if (!this.followPath(dt, 1.5)) {
          const pts = this.zone?.points ?? [];
          const dest = pts.length && Math.random() < 0.7 ? pts[Math.floor(Math.random() * pts.length)] : ctx.nav.randomAround(this.zone?.center ?? this.pos, this.zone?.radius ?? 12);
          if (dest) this.setPath(ctx, dest);
          this.waitT = 1.5 + Math.random() * 4;
        }
        wantSpeed = this.path.length ? 1.5 : 0;
        break;
      }
      case 'investigate': {
        wantSpeed = 2.8;
        if (!this.followPath(dt, wantSpeed)) {
          this.searchT -= dt;
          wantSpeed = 0;
          this.yaw += dt * 0.8;
          if (this.searchT <= 0) this.state = this.faction === 'rival' ? 'loot' : 'patrol';
        }
        break;
      }
      case 'combat': {
        const sinceSeen = performance.now() / 1000 - this.lastSeenT;
        lookAt = this.canSee && this.target ? this.target.chest() : this.lastSeen;
        if (this.canSee && this.target) {
          this.reactT -= dt;
          this.engageT += dt;
          // strafe / hold position
          this.strafeT -= dt;
          if (this.strafeT <= 0) {
            this.strafeT = 0.8 + Math.random() * 1.6;
            this.strafe = Math.random() < 0.5 ? -1 : Math.random() < 0.6 ? 1 : 0;
            const dist = this.pos.distanceTo(this.target.eye());
            this.crouch = dist > 25 && Math.random() < 0.45 ? 1 : 0;
          }
          if (this.strafe !== 0 && this.crouch < 0.5) {
            const side = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.strafe);
            const next = this.pos.clone().addScaledVector(side, dt * 2.2);
            const snapped = ctx.nav.closest(next);
            if (snapped && Math.abs(snapped.y - this.pos.y) < 0.6 && snapped.distanceTo(next) < 0.6) { this.pos.copy(snapped); wantSpeed = 2.2; }
          }
          if (this.reactT <= 0) this.shoot(dt, ctx);
          this.path = [];
        } else if (sinceSeen < 9) {
          // chase last known position
          this.crouch = 0;
          this.repathT -= dt;
          if (this.repathT <= 0) { this.setPath(ctx, this.lastSeen); this.repathT = 1.2; }
          wantSpeed = 3.9;
          if (!this.followPath(dt, wantSpeed)) { this.state = 'search'; this.searchT = 6; wantSpeed = 0; }
        } else { this.state = 'search'; this.searchT = 6; }
        break;
      }
      case 'search': {
        this.searchT -= dt;
        if (!this.followPath(dt, 2)) {
          const p = ctx.nav.randomAround(this.lastSeen, 8);
          if (p) this.setPath(ctx, p);
        }
        wantSpeed = 2;
        if (this.searchT <= 0) { this.state = this.faction === 'rival' ? 'loot' : 'patrol'; this.awareness = 0.3; }
        break;
      }
      case 'loot': {
        if (!this.lootTarget) {
          const options = ctx.lootTargets();
          if (!options.length || this.lootDone >= 3) { this.state = 'extract'; this.path = []; break; }
          this.lootTarget = options[Math.floor(Math.random() * options.length)];
          this.setPath(ctx, this.lootTarget.pos);
          if (!this.path.length) { this.lootTarget = null; break; }
        }
        if (!this.followPath(dt, 3)) {
          this.waitT += dt;
          this.crouch = 1;
          if (this.waitT > 6) { ctx.onRummage(this.lootTarget.id, this); this.lootTarget = null; this.lootDone++; this.waitT = 0; this.crouch = 0; }
        } else wantSpeed = 3;
        break;
      }
      case 'extract': {
        if (!this.path.length) {
          let best = ctx.extractions[0];
          for (const e of ctx.extractions) if (e.distanceTo(this.pos) < best.distanceTo(this.pos)) best = e;
          this.setPath(ctx, best);
        }
        wantSpeed = 3.6;
        if (!this.followPath(dt, wantSpeed)) { ctx.onExtract(this); }
        break;
      }
    }
    if (this.state !== 'combat') this.crouch = this.state === 'loot' ? this.crouch : 0;

    // facing
    let targetYaw = this.yaw;
    if (lookAt) targetYaw = Math.atan2(-(lookAt.x - this.pos.x), -(lookAt.z - this.pos.z));
    else if (this.path.length && this.pathIdx < this.path.length) {
      const n = this.path[this.pathIdx];
      if (Math.hypot(n.x - this.pos.x, n.z - this.pos.z) > 0.1) targetYaw = Math.atan2(-(n.x - this.pos.x), -(n.z - this.pos.z));
    }
    let dy = targetYaw - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += dy * Math.min(1, dt * (this.state === 'combat' ? 9 : 5));
    this.rig.root.rotation.y = this.yaw;
    const pitchT = lookAt ? Math.atan2(lookAt.y - (this.pos.y + 1.45), Math.hypot(lookAt.x - this.pos.x, lookAt.z - this.pos.z)) : 0;
    this.aimPitch += (pitchT - this.aimPitch) * Math.min(1, dt * 8);

    // keep agents from stacking on the same spot
    for (const a of ctx.actors) {
      if (a === this || !(a instanceof Enemy) || !a.alive) continue;
      const dx = this.pos.x - a.pos.x, dz = this.pos.z - a.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 0.64 && d2 > 1e-6 && Math.abs(this.pos.y - a.pos.y) < 1) {
        const dd = Math.sqrt(d2), push = (0.8 - dd) * 0.5;
        this.pos.x += (dx / dd) * push; this.pos.z += (dz / dd) * push;
      }
    }
    this.speed += (wantSpeed - this.speed) * Math.min(1, dt * 6);
    this.phase += dt * this.speed * 3.2;
    const crouchVis = this.rig.hips.position.y < 0.8 ? 1 : 0;
    animateSoldier(this.rig, this.phase, this.speed, this.aimPitch, THREE.MathUtils.lerp(crouchVis, this.crouch, Math.min(1, dt * 6)));
    void now;
  }

  private setPath(ctx: AIContext, dest: THREE.Vector3) {
    this.path = ctx.nav.path(this.pos, dest);
    this.pathIdx = this.path.length > 1 ? 1 : 0;
  }

  /** Moves along the current path; returns false when there is no path left. */
  private followPath(dt: number, speed: number): boolean {
    if (!this.path.length || this.pathIdx >= this.path.length) { this.path = []; return false; }
    const n = this.path[this.pathIdx];
    const dx = n.x - this.pos.x, dz = n.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const step = speed * dt;
    if (d <= step + 0.05) {
      this.pos.copy(n);
      this.pathIdx++;
      if (this.pathIdx >= this.path.length) { this.path = []; return false; }
      return true;
    }
    const prev = this.path[this.pathIdx - 1] ?? this.pos;
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    const segLen = Math.hypot(n.x - prev.x, n.z - prev.z) || 1;
    const t = 1 - Math.hypot(n.x - this.pos.x, n.z - this.pos.z) / segLen;
    this.pos.y = THREE.MathUtils.lerp(prev.y, n.y, THREE.MathUtils.clamp(t, 0, 1));
    return true;
  }

  private perceive(ctx: AIContext) {
    const eye = this.eye();
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    let best: Actor | null = null, bestD = Infinity;
    for (const a of ctx.actors) {
      if (!a.alive || a.id === this.id || a.faction === this.faction) continue;
      if (this.faction !== 'rival' && a.faction !== 'player' && a.faction !== 'rival') continue; // guards & boss are allies
      const ae = a.eye();
      const d = eye.distanceTo(ae);
      if (d > this.tune.range) continue;
      const to = ae.clone().sub(eye).setY(0).normalize();
      const ang = Math.acos(THREE.MathUtils.clamp(to.dot(fwd), -1, 1));
      const inCone = ang < this.tune.fov || (d < this.tune.side && ang < 2.1) || d < 2.5;
      if (!inCone) continue;
      if (!ctx.collision.lineOfSight(eye, ae) && !ctx.collision.lineOfSight(eye, a.chest())) continue;
      if (d < bestD) { bestD = d; best = a; }
    }
    const nowS = performance.now() / 1000;
    if (best) {
      const gain = this.tune.gain * (best.crouching ? 0.55 : 1) * (best.moving ? 1.3 : 0.8) * (bestD < 12 ? 6 : bestD < 35 ? 2.2 : bestD < 70 ? 0.9 : 0.45) * (this.state === 'combat' ? 3 : 1);
      this.awareness = Math.min(1.2, this.awareness + gain * PERCEIVE_EVERY);
      if (this.awareness >= 1) {
        if (this.state !== 'combat') { this.reactT = between(this.tune.react); this.strafeT = 0; this.engageT = 0; }
        this.state = 'combat';
        this.target = best;
        this.canSee = true;
        this.lastSeen.copy(best.chest());
        this.lastSeenT = nowS;
      } else if (this.awareness > 0.55 && this.state !== 'combat') {
        this.state = 'investigate';
        this.setPath(ctx, best.eye().clone().setY(best.eye().y - 1.5));
        this.searchT = 5;
      }
    } else {
      this.canSee = false;
      this.awareness = Math.max(0, this.awareness - 0.07); // brief glimpses fade instead of adding up
    }
    // hearing
    if (this.state !== 'combat') {
      for (const n of ctx.noises) {
        if (n.source === this.id || ctx.time - n.t > 0.5) continue;
        const d = n.pos.distanceTo(this.pos);
        if (d < n.radius * this.tune.hear) {
          this.state = 'investigate';
          this.searchT = 6 + Math.random() * 4;
          const p = ctx.nav.randomAround(n.pos, Math.max(3, Math.min(10, d * 0.2))) ?? n.pos;
          this.setPath(ctx, p);
          this.lastSeen.copy(n.pos);
          break;
        }
      }
    }
  }

  private shoot(dt: number, ctx: AIContext) {
    this.fireT -= dt;
    if (this.fireT > 0 || !this.target) return;
    const tgt = this.target;
    const muzzle = this.rig.muzzle.getWorldPosition(new THREE.Vector3());
    const aimPoint = Math.random() < this.tune.head ? tgt.eye() : tgt.chest();
    const dist = muzzle.distanceTo(aimPoint);
    const dir = aimPoint.sub(muzzle).normalize();
    const warm = 1 + (this.tune.warm - 1) * Math.max(0, 1 - this.engageT / WARM_UP);
    const errDeg = this.accuracy * warm * (1 + dist / 55) * (tgt.moving ? 1.35 : 1) * (tgt.crouching ? 0.9 : 1) * (this.burst > 2 ? 1.5 : 1);
    const err = THREE.MathUtils.degToRad(errDeg) * 0.5;
    dir.x += (Math.random() - 0.5) * 2 * err; dir.y += (Math.random() - 0.5) * 2 * err; dir.z += (Math.random() - 0.5) * 2 * err;
    dir.normalize();
    // keep bullets from spawning inside walls when the muzzle clips through geometry
    const origin = this.eye().lerp(muzzle, 0.5);
    ctx.ballistics.fire(origin, dir, this.velocity, this.dmg, this.pen, this.id, Math.random() < 0.5);
    ctx.fx.muzzleFlash(muzzle, this.gun === 'pistol' ? 0.6 : 0.9);
    audio.gunshot(this.gun, muzzle);
    ctx.noises.push({ pos: muzzle, radius: 140, t: ctx.time, source: this.id });
    if (this.auto) {
      this.burst++;
      if (this.burst >= this.burstLen) { this.burst = 0; this.burstLen = Math.round(between(this.tune.burst)); this.fireT = between(this.tune.pause); }
      else this.fireT = 60 / this.rpm;
    } else this.fireT = Math.max(60 / this.rpm, this.gun === 'bolt' ? 1.8 : 0.45 + Math.random() * 0.4);
  }

  private animateDeath(dt: number) {
    if (this.deathT > 1) { this.deathT += dt; return; }
    this.deathT += dt;
    const k = Math.min(1, this.deathT / 0.7);
    const e = k * k;
    this.rig.root.rotation.set(-e * Math.PI / 2 * 0.98, this.yaw, 0, 'YXZ');
    this.rig.root.position.y = this.deathY + e * 0.18;
  }
}
