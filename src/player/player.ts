import * as THREE from 'three';
import type { Input } from '../core/input';
import type { CollisionWorld } from '../world/collision';
import type { Door } from '../world/harbor';
import { audio } from '../core/audio';
import { toast } from '../game/store';

const UP = new THREE.Vector3(0, 1, 0);
const RADIUS = 0.34;

export class Player {
  readonly pos = new THREE.Vector3(); // feet
  readonly vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  recoilPitch = 0; // recoverable recoil
  recoilYaw = 0;
  height = 1.75;
  crouching = false;
  sprinting = false;
  grounded = false;
  lean = 0; // -1..1
  stamina = 1;
  hp = 100;
  maxHp = 100;
  speedMul = 1;
  private stepDist = 0;
  private crouchToggle = false; // C toggles; holding Ctrl crouches while held
  private jumpBuffer = 0; // a jump pressed slightly before landing still happens
  private airTime = 0; // short grace period to jump just after walking off an edge
  private headHintT = 0;
  /** Loudness of the last movement (for AI hearing). */
  noise = 0;
  moving = false;

  constructor(private collision: CollisionWorld, private doors: Door[]) {}
  /** Moves the player into another map. */
  setWorld(collision: CollisionWorld, doors: Door[]) { this.collision = collision; this.doors = doors; }

  get eyeHeight() { return this.height - 0.13; }

  eye(out = new THREE.Vector3()) {
    out.set(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
    if (this.lean) {
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      out.addScaledVector(right, this.lean * 0.42);
      out.y -= Math.abs(this.lean) * 0.08;
    }
    return out;
  }

  /** Aim direction including recoil. */
  aimDir(out = new THREE.Vector3()) {
    const p = this.pitch + this.recoilPitch, y = this.yaw + this.recoilYaw;
    return out.set(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
  }

  spawn(p: THREE.Vector3, yaw: number) {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.crouching = this.crouchToggle = false;
    this.height = 1.75;
    this.jumpBuffer = this.airTime = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.hp = this.maxHp;
    this.stamina = 1;
  }

  look(input: Input, sens: number, fovScale: number) {
    const k = 0.0022 * sens * fovScale;
    this.yaw -= input.mouseDX * k;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.mouseDY * k, -1.5, 1.5);
  }

  update(dt: number, input: Input, ads: boolean, busy: boolean) {
    // stance: C toggles, Ctrl is hold-to-crouch, Space or sprinting stands up
    const ctrlHeld = input.isDown('ControlLeft') || input.isDown('ControlRight');
    const fwd = input.isDown('KeyW') && !input.isDown('KeyS');
    if (input.wasPressed('KeyC')) this.crouchToggle = !this.crouchToggle;
    if (input.wasPressed('Space')) { this.crouchToggle = false; this.jumpBuffer = 0.15; }
    if (input.isDown('ShiftLeft') && fwd && !ads) this.crouchToggle = false;
    const wantCrouch = this.crouchToggle || ctrlHeld;
    if (wantCrouch) this.crouching = true;
    else if (this.crouching) {
      if (this.canStand()) this.crouching = false;
      else if (this.headHintT <= 0 && (input.wasPressed('Space') || input.wasPressed('KeyC') || input.wasReleased('ControlLeft'))) {
        toast('No headroom — move out from under the obstacle', '头顶有障碍物，移出后再站起');
        this.headHintT = 2;
      }
    }
    this.headHintT -= dt;
    const targetH = this.crouching ? 1.15 : 1.75;
    this.height += (targetH - this.height) * Math.min(1, dt * 10);
    const leanT = input.isDown('KeyQ') ? -1 : input.isDown('KeyE') ? 1 : 0;
    this.lean += (leanT - this.lean) * Math.min(1, dt * 9);

    const f = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const s = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const wish = new THREE.Vector3(-Math.sin(this.yaw) * f + Math.cos(this.yaw) * s, 0, -Math.cos(this.yaw) * f - Math.sin(this.yaw) * s);
    if (wish.lengthSq() > 1) wish.normalize();
    this.moving = wish.lengthSq() > 0.01;

    this.sprinting = input.isDown('ShiftLeft') && f > 0 && !this.crouching && !ads && !busy && this.stamina > 0.05;
    if (this.sprinting) this.crouching = false;
    this.stamina = THREE.MathUtils.clamp(this.stamina + (this.sprinting ? -dt / 9 : dt / 6), 0, 1);
    let speed = this.crouching ? 1.9 : this.sprinting ? 6.4 : 4.1;
    if (ads) speed *= 0.55;
    if (busy) speed *= 0.5;
    speed *= this.speedMul;

    if (this.grounded) {
      const target = wish.multiplyScalar(speed);
      const accel = this.moving ? 14 : 10;
      this.vel.x += (target.x - this.vel.x) * Math.min(1, accel * dt);
      this.vel.z += (target.z - this.vel.z) * Math.min(1, accel * dt);
    } else {
      this.vel.x += wish.x * speed * dt * 1.5;
      this.vel.z += wish.z * speed * dt * 1.5;
    }
    // jump (buffered, with a short grace period after leaving the ground)
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    this.jumpBuffer -= dt;
    if (this.jumpBuffer > 0 && !this.crouching && this.airTime < 0.12 && this.vel.y <= 0.5) {
      this.vel.y = 5.5;
      this.grounded = false;
      this.airTime = 1;
      this.jumpBuffer = 0;
      this.stamina = Math.max(0, this.stamina - 0.08);
    }
    this.vel.y -= 19 * dt;

    // integrate with sub-steps for robustness
    const steps = Math.ceil((this.vel.length() * dt) / 0.25) || 1;
    const sdt = dt / steps;
    this.grounded = false;
    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, sdt);
      this.collide();
    }

    // footsteps
    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    this.noise = !this.grounded || hspeed < 0.5 ? 0 : this.crouching ? 3 : this.sprinting ? 22 : 9;
    if (this.grounded && hspeed > 0.5) {
      this.stepDist += hspeed * dt;
      const stride = this.sprinting ? 2.4 : this.crouching ? 1.2 : 1.9;
      if (this.stepDist > stride) { this.stepDist = 0; audio.footstep(undefined, this.crouching ? 0.12 : this.sprinting ? 0.45 : 0.25); }
    }

    // recoil recovery
    const rec = Math.min(1, dt * 5.5);
    this.recoilPitch -= this.recoilPitch * rec * 0.55;
    this.recoilYaw -= this.recoilYaw * rec;
  }

  private canStand() {
    const head = new THREE.Vector3(this.pos.x, this.pos.y + 1.75, this.pos.z);
    return !this.collision.raycast(new THREE.Vector3(this.pos.x, this.pos.y + this.height - 0.1, this.pos.z), UP, head.y - this.pos.y - this.height + 0.15);
  }

  private collide() {
    const start = new THREE.Vector3(this.pos.x, this.pos.y + RADIUS, this.pos.z);
    const end = new THREE.Vector3(this.pos.x, this.pos.y + this.height - RADIUS, this.pos.z);
    const delta = this.collision.resolveCapsule(start, end, RADIUS);
    if (delta.lengthSq() > 0) {
      const n = delta.clone().normalize();
      this.pos.set(start.x, start.y - RADIUS, start.z);
      if (n.y > 0.55) {
        this.grounded = true;
        if (this.vel.y < 0) this.vel.y = 0;
        if (!this.moving) {
          // standing still on a slope: resolve vertically so the push-out does not slide us downhill
          this.pos.x -= delta.x;
          this.pos.z -= delta.z;
          this.pos.y += delta.lengthSq() / delta.y - delta.y;
        }
      } else {
        // cancel velocity into the surface
        const vn = this.vel.dot(n);
        if (vn < 0) this.vel.addScaledVector(n, -vn);
        if (n.y < -0.5 && this.vel.y > 0) this.vel.y = 0;
      }
    }
    // closed doors are dynamic boxes
    for (const d of this.doors) {
      if (d.open) continue;
      const b = d.box;
      const cx = THREE.MathUtils.clamp(this.pos.x, b.min.x, b.max.x);
      const cz = THREE.MathUtils.clamp(this.pos.z, b.min.z, b.max.z);
      if (this.pos.y + this.height < b.min.y || this.pos.y > b.max.y) continue;
      const dx = this.pos.x - cx, dz = this.pos.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist < RADIUS) {
        if (dist > 1e-4) { this.pos.x = cx + (dx / dist) * RADIUS; this.pos.z = cz + (dz / dist) * RADIUS; }
        else this.pos.z = b.max.z + RADIUS;
      }
    }
    // fell through the world: snap back to ground
    if (this.pos.y < -30) { this.pos.y = (this.collision.groundAt(this.pos.x, 50, this.pos.z, 0, 200) ?? 0) + 0.2; this.vel.set(0, 0, 0); }
  }
}
