import * as THREE from 'three';
import { canvasTexture } from './materials';

interface Particle { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number; size: number; color: THREE.Color; grav: number }

/** Tracers, impact decals, sparks/dust/blood particles and muzzle flashes. */
export class Effects {
  private tracers: { mesh: THREE.Mesh; life: number }[] = [];
  private decals: THREE.Mesh[] = [];
  private decalIdx = 0;
  private particles: Particle[] = [];
  private points: THREE.Points;
  private pGeo: THREE.BufferGeometry;
  private flashLight = new THREE.PointLight(0xffb060, 0, 9, 2);
  private flashes: { sprite: THREE.Sprite; life: number }[] = [];
  private tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd38a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  private tracerGeo = new THREE.BoxGeometry(0.015, 0.015, 1);
  private flashMat: THREE.SpriteMaterial;
  private MAX_P = 600;

  constructor(private scene: THREE.Scene) {
    const decalTex = canvasTexture(64, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(10,8,6,1)'); g.addColorStop(0.35, 'rgba(25,20,16,0.9)'); g.addColorStop(1, 'rgba(40,35,30,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    });
    const decalMat = new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.9 });
    const decalGeo = new THREE.PlaneGeometry(0.11, 0.11);
    for (let i = 0; i < 160; i++) {
      const m = new THREE.Mesh(decalGeo, decalMat);
      m.visible = false;
      scene.add(m);
      this.decals.push(m);
    }
    this.pGeo = new THREE.BufferGeometry();
    this.pGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.MAX_P * 3), 3));
    this.pGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(this.MAX_P * 3), 3));
    const dot = canvasTexture(32, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    });
    this.points = new THREE.Points(this.pGeo, new THREE.PointsMaterial({ size: 0.09, map: dot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    scene.add(this.flashLight);
    const flashTex = canvasTexture(128, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(0.25, 'rgba(255,190,90,0.9)'); g.addColorStop(1, 'rgba(255,120,20,0)');
      ctx.fillStyle = g; ctx.translate(s / 2, s / 2);
      for (let i = 0; i < 6; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.ellipse(0, 0, s / 2, s / 9, 0, 0, Math.PI * 2); ctx.fill(); }
    });
    this.flashMat = new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffffff });
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    const len = from.distanceTo(to);
    if (len < 2) return;
    const m = new THREE.Mesh(this.tracerGeo, this.tracerMat);
    m.position.copy(from).lerp(to, 0.5);
    m.lookAt(to);
    m.scale.set(1, 1, Math.min(len, 18));
    this.scene.add(m);
    this.tracers.push({ mesh: m, life: 0.05 });
  }

  impact(p: THREE.Vector3, n: THREE.Vector3, kind: 'dust' | 'metal' | 'blood' = 'dust') {
    if (kind !== 'blood') {
      const d = this.decals[this.decalIdx++ % this.decals.length];
      d.position.copy(p).addScaledVector(n, 0.01);
      d.lookAt(p.clone().add(n));
      d.rotateZ(Math.random() * 6);
      d.visible = true;
    }
    const n0 = kind === 'blood' ? 14 : 10;
    for (let i = 0; i < n0; i++) {
      const v = n.clone().multiplyScalar(1 + Math.random() * 2).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(2.2));
      const color = kind === 'metal' ? new THREE.Color(3, 2, 0.8) : kind === 'blood' ? new THREE.Color(0.5, 0.02, 0.02) : new THREE.Color(0.45, 0.4, 0.34);
      this.spawn(p, v, kind === 'metal' ? 0.25 : 0.5, color, kind === 'metal' ? 9 : 4);
    }
  }

  private spawn(p: THREE.Vector3, v: THREE.Vector3, life: number, color: THREE.Color, grav: number) {
    if (this.particles.length >= this.MAX_P) this.particles.shift();
    this.particles.push({ pos: p.clone(), vel: v, life, max: life, size: 1, color, grav });
  }

  muzzleFlash(p: THREE.Vector3, scale = 1, attachTo?: THREE.Object3D) {
    const s = new THREE.Sprite(this.flashMat);
    s.scale.setScalar(0.28 * scale);
    s.material.rotation = Math.random() * 6;
    if (attachTo) { attachTo.add(s); s.position.copy(p); } else { s.position.copy(p); this.scene.add(s); }
    s.renderOrder = 10;
    this.flashes.push({ sprite: s, life: 0.045 });
    const wp = attachTo ? attachTo.localToWorld(p.clone()) : p;
    this.flashLight.position.copy(wp);
    this.flashLight.intensity = 25 * scale;
  }

  update(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) { this.scene.remove(t.mesh); this.tracers.splice(i, 1); }
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      if (f.life <= 0) { f.sprite.removeFromParent(); this.flashes.splice(i, 1); }
    }
    this.flashLight.intensity *= Math.max(0, 1 - dt * 30);
    const pos = this.pGeo.getAttribute('position') as THREE.BufferAttribute;
    const col = this.pGeo.getAttribute('color') as THREE.BufferAttribute;
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.vel.y -= p.grav * dt;
      p.vel.multiplyScalar(1 - dt * 2.5);
      p.pos.addScaledVector(p.vel, dt);
      const a = p.life / p.max;
      pos.setXYZ(n, p.pos.x, p.pos.y, p.pos.z);
      col.setXYZ(n, p.color.r * a, p.color.g * a, p.color.b * a);
      n++;
    }
    this.pGeo.setDrawRange(0, n);
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  clear() {
    for (const d of this.decals) d.visible = false;
    this.particles.length = 0;
  }
}
