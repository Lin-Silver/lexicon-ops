import * as THREE from 'three';
import type { CollisionWorld } from '../world/collision';
import type { HitZone } from './damage';
import type { Effects } from '../render/effects';
import { audio } from '../core/audio';

export interface Hittable {
  id: string;
  alive: boolean;
  /** Returns distance and zone of the first hit along a normalized ray within maxDist. */
  testRay(o: THREE.Vector3, d: THREE.Vector3, maxDist: number): { dist: number; zone: HitZone } | null;
  onHit(dmg: number, pen: number, zone: HitZone, from: THREE.Vector3, attacker: string): void;
  /** True when the target has not noticed anyone (enables silent knife takedowns). */
  isUnaware?(): boolean;
}

interface Bullet { pos: THREE.Vector3; vel: THREE.Vector3; dmg: number; pen: number; owner: string; life: number; tracer: boolean; travelled: number }

const tmpDir = new THREE.Vector3();
const GRAVITY = 9.81;

export class Ballistics {
  private bullets: Bullet[] = [];
  targets: Hittable[] = [];
  /** Called when a bullet passes close to the player (suppression / whiz) */
  onNearMiss?: (b: { owner: string }) => void;

  constructor(private world: CollisionWorld, private fx: Effects) {}
  setWorld(w: CollisionWorld) { this.world = w; }

  /**
   * Close-range strike (knife): the nearest target within reach along a small fan of rays,
   * unless a wall is in the way. Damage and penetration are decided by the caller per target and zone.
   * With no target, a blade that meets a wall within reach reports where (for sparks and a clank).
   */
  melee(origin: THREE.Vector3, dir: THREE.Vector3, reach: number, owner: string,
    strike: (t: Hittable, zone: HitZone) => { dmg: number; pen: number }): { target: Hittable; zone: HitZone; killed: boolean } | { wall: THREE.Vector3 } | null {
    let best: { t: Hittable; zone: HitZone; dist: number; dir: THREE.Vector3 } | null = null;
    for (const yaw of [0, -0.16, 0.16]) {
      const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const t of this.targets) {
        if (!t.alive || t.id === owner) continue;
        const h = t.testRay(origin, d, reach);
        if (h && (!best || h.dist < best.dist - (yaw ? 0.05 : 0))) best = { t, zone: h.zone, dist: h.dist, dir: d };
      }
    }
    if (!best || this.world.raycast(origin, best.dir, best.dist)) {
      const w = this.world.raycast(origin, dir, reach);
      if (!w) return null;
      this.fx.impact(w.point, w.normal, 'metal');
      return { wall: w.point };
    }
    const s = strike(best.t, best.zone);
    best.t.onHit(s.dmg, s.pen, best.zone, origin, owner);
    this.fx.impact(origin.clone().addScaledVector(best.dir, best.dist), best.dir.clone().negate(), 'blood');
    return { target: best.t, zone: best.zone, killed: !best.t.alive };
  }

  fire(origin: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number, pen: number, owner: string, tracer: boolean) {
    this.bullets.push({ pos: origin.clone(), vel: dir.clone().multiplyScalar(speed), dmg, pen, owner, life: 2.2, tracer, travelled: 0 });
  }

  update(dt: number) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      const start = b.pos.clone();
      b.vel.y -= GRAVITY * dt;
      const step = b.vel.length() * dt;
      tmpDir.copy(b.vel).normalize();
      const wall = this.world.raycast(start, tmpDir, step);
      let best = wall ? wall.distance : Infinity;
      let target: Hittable | null = null;
      let zone: HitZone = 'body';
      for (const t of this.targets) {
        if (!t.alive || t.id === b.owner) continue;
        const h = t.testRay(start, tmpDir, Math.min(best, step));
        if (h && h.dist < best) { best = h.dist; target = t; zone = h.zone; }
      }
      const end = start.clone().addScaledVector(tmpDir, Math.min(best, step));
      if (b.tracer) this.fx.tracer(start, end);
      b.travelled += Math.min(best, step);
      if (target) {
        const falloff = Math.max(0.7, 1 - b.travelled / 900);
        target.onHit(b.dmg * falloff, b.pen, zone, start, b.owner);
        this.fx.impact(end, tmpDir.clone().negate(), 'blood');
        this.bullets.splice(i, 1);
        continue;
      }
      if (wall) {
        const metal = Math.random() < 0.3;
        this.fx.impact(wall.point, wall.normal, metal ? 'metal' : 'dust');
        audio.impact(wall.point, metal);
        this.bullets.splice(i, 1);
        continue;
      }
      b.pos.copy(end);
      if (b.life <= 0) this.bullets.splice(i, 1);
    }
  }

  clear() { this.bullets.length = 0; }
}
