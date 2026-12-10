import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { StaticBuilder, worldBox } from './builder';
import { flat } from '../render/materials';
import { containerBrandMaterial, chainLinkMaterial, lineMaterial, stainMaterial, signMaterial, type SignStyle } from './signs';
import type { Rng } from '../core/rng';

/**
 * Procedural scenery kit. Everything is emitted into a StaticBuilder so it gets merged by material
 * (few draw calls) and, where it matters for gameplay, into the collision BVH.
 */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const mtx = (x: number, y: number, z: number, rotY = 0) => new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
const local = (m: THREE.Matrix4, x: number, y: number, z: number) => V(x, y, z).applyMatrix4(m);

let LAMP: THREE.MeshStandardMaterial | undefined;
export const KM = {
  frame: () => flat(0x3a3c3e, 0.55, 0.7),
  rubber: () => flat(0x161616, 0.85, 0),
  chrome: () => flat(0xb8bcc0, 0.22, 1),
  glassDark: () => flat(0x1a242c, 0.08, 0.2, { envMapIntensity: 1.6 }),
  headlight: () => flat(0xfaf6e8, 0.15, 0.1, { emissive: 0x222018 }),
  taillight: () => flat(0x8a0d0d, 0.3, 0.1, { emissive: 0x200000 }),
  galv: () => flat(0x9ea3a6, 0.42, 0.85),
  yellow: () => flat(0xe0aa1a, 0.45, 0.4),
  black: () => flat(0x1b1c1d, 0.6, 0.2),
  white: () => flat(0xe9e8e3, 0.55, 0.05),
  concrete: () => flat(0x9a968e, 0.9, 0),
  wood: () => flat(0x7a5a3a, 0.8, 0),
  cardboard: () => flat(0xb08a5a, 0.85, 0),
  wrap: () => flat(0xc8d0d4, 0.2, 0, { transparent: true, opacity: 0.22, depthWrite: false }),
  lampGlow: () => (LAMP ??= new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff1d6, emissiveIntensity: 2.2, roughness: 0.4 })),
};

function addGeo(sb: StaticBuilder, g: THREE.BufferGeometry, mat: THREE.Material, m: THREE.Matrix4, collide = false, shadow = true) {
  g.applyMatrix4(m);
  sb.add(g, mat, collide, shadow);
}
function rbox(sb: StaticBuilder, mat: THREE.Material, w: number, h: number, d: number, m: THREE.Matrix4, r = 0.05, collide = false) {
  addGeo(sb, new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, m, collide);
}
function cylZ(sb: StaticBuilder, mat: THREE.Material, r: number, l: number, m: THREE.Matrix4, seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, l, seg);
  g.rotateZ(Math.PI / 2);
  addGeo(sb, g, mat, m);
}

// ---------------------------------------------------------------- shipping container
export interface ContainerOpts { open?: boolean; brand?: number; doorEnd?: 1 | -1; reefer?: boolean }

/** 20ft container with frame rails, corner castings, door end with locking bars, and shipping-line branding. */
export function container(sb: StaticBuilder, paint: THREE.Material, inner: THREE.Material, x: number, y: number, z: number, rotY: number, o: ContainerOpts = {}) {
  const L = 6.06, H = 2.59, W = 2.44;
  const m = mtx(x, y, z, rotY);
  const frame = KM.frame();
  const de = o.doorEnd ?? 1;
  if (!o.open) sb.box(paint, L - 0.1, H - 0.16, W - 0.08, local(m, 0, H / 2, 0), rotY, 2.6);
  else {
    const t = 0.06;
    sb.box(paint, L - 0.1, H - 0.16, t, local(m, 0, H / 2, W / 2 - t / 2 - 0.04), rotY, 2.6);
    sb.box(paint, L - 0.1, H - 0.16, t, local(m, 0, H / 2, -W / 2 + t / 2 + 0.04), rotY, 2.6);
    sb.box(paint, t, H - 0.16, W - 0.1, local(m, -de * (L / 2 - 0.08), H / 2, 0), rotY, 2.6);
    sb.box(paint, L - 0.1, 0.06, W - 0.1, local(m, 0, H - 0.1, 0), rotY, 2.6);
    sb.box(inner, L - 0.12, 0.09, W - 0.12, local(m, 0, 0.085, 0), rotY, 1.4); // top 1 cm above the frame's door sill
  }
  // frame rails and posts
  for (const sy of [0.06, H - 0.06]) for (const sz of [-W / 2 + 0.06, W / 2 - 0.06]) sb.box(frame, L, 0.12, 0.12, local(m, 0, sy, sz), rotY, 1, false);
  for (const sx of [-L / 2 + 0.06, L / 2 - 0.06]) {
    for (const sz of [-W / 2 + 0.06, W / 2 - 0.06]) sb.box(frame, 0.12, H, 0.12, local(m, sx, H / 2, sz), rotY, 1, false);
    sb.box(frame, 0.12, 0.12, W, local(m, sx, 0.06, 0), rotY, 1, false);
    sb.box(frame, 0.12, 0.16, W, local(m, sx, H - 0.08, 0), rotY, 1, false);
  }
  // door end
  const dx = de * (L / 2 - 0.02);
  if (!o.open) {
    sb.box(paint, 0.04, H - 0.32, W - 0.26, local(m, dx, H / 2, 0), rotY, 2, false); // clear of the header rail's face
    for (const zz of [-0.78, -0.42, 0.42, 0.78]) {
      sb.box(KM.galv(), 0.05, H - 0.25, 0.035, local(m, dx + de * 0.03, H / 2, zz), rotY, 1, false);
      sb.box(KM.galv(), 0.06, 0.05, 0.12, local(m, dx + de * 0.05, H * 0.45, zz + 0.04), rotY, 1, false);
    }
    sb.box(frame, 0.03, H - 0.3, 0.03, local(m, dx + de * 0.02, H / 2, 0), rotY, 1, false);
  } else {
    // doors swung fully open against the sides
    for (const s of [-1, 1]) sb.box(paint, W / 2, H - 0.2, 0.05, local(m, dx + de * (W / 4 + 0.05), H / 2, s * (W / 2 + 0.06)), rotY, 2);
  }
  if (o.reefer) {
    const rx = -de * (L / 2 + 0.02);
    sb.box(KM.white(), 0.16, H - 0.3, W - 0.3, local(m, rx, H / 2, 0), rotY, 1, false);
    sb.box(KM.black(), 0.05, 0.5, 0.6, local(m, rx - de * 0.09, H * 0.62, -0.4), rotY, 1, false);
  }
  // branding decals on both long sides
  if (o.brand !== undefined) {
    const mat = containerBrandMaterial();
    const i = o.brand % 8;
    const u0 = (i % 2) * 0.5, v0 = 1 - (Math.floor(i / 2) + 1) * 0.25;
    for (const s of [-1, 1]) {
      const g = new THREE.PlaneGeometry(4.2, 1.05);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * 0.5, v0 + uv.getY(k) * 0.25);
      g.rotateY(s > 0 ? 0 : Math.PI);
      g.translate(0, H * 0.58, s * (W / 2 - 0.01));
      addGeo(sb, g, mat, m, false, false);
    }
  }
  // a closed box is one solid block; an open one collides through its walls, roof and floor so it can be walked into
  if (!o.open) sb.colliderBox(L, H, W, mtx(local(m, 0, H / 2, 0).x, y + H / 2, local(m, 0, 0, 0).z, rotY));
}

// ---------------------------------------------------------------- vehicles
export type CarStyle = 'sedan' | 'hatch' | 'suv' | 'van' | 'pickup';
const CAR_COLORS = [0x2b3a55, 0x8a1e1e, 0xd7d7d2, 0x1f1f22, 0x6d7478, 0x3f5a3c, 0xb8a27a, 0x2f6f8f, 0xe3e1da];

const CAR_PROFILES: Record<CarStyle, { body: [number, number][]; glass: [number, number][]; W: number; wheelR: number; wheelX: number }> = {
  sedan: {
    body: [[-2.3, 0.35], [-2.32, 0.86], [-2.05, 0.97], [-1.2, 1.0], [-0.72, 1.43], [0.42, 1.46], [1.18, 1.02], [2.2, 0.9], [2.33, 0.62], [2.26, 0.35]],
    glass: [[-1.12, 1.02], [-0.7, 1.38], [0.4, 1.41], [1.08, 1.04]], W: 1.8, wheelR: 0.33, wheelX: 1.42,
  },
  hatch: {
    body: [[-1.98, 0.35], [-2.02, 1.0], [-1.86, 1.4], [0.35, 1.44], [1.05, 1.02], [1.92, 0.9], [2.03, 0.62], [1.96, 0.35]],
    glass: [[-1.9, 1.05], [-1.78, 1.36], [0.33, 1.39], [0.97, 1.04]], W: 1.75, wheelR: 0.32, wheelX: 1.28,
  },
  suv: {
    body: [[-2.33, 0.42], [-2.36, 1.18], [-2.2, 1.74], [0.62, 1.78], [1.32, 1.22], [2.28, 1.1], [2.38, 0.72], [2.3, 0.42]],
    glass: [[-2.24, 1.24], [-2.12, 1.68], [0.6, 1.72], [1.22, 1.24]], W: 1.92, wheelR: 0.39, wheelX: 1.48,
  },
  van: {
    body: [[-2.55, 0.42], [-2.57, 2.02], [-2.4, 2.12], [1.48, 2.12], [2.18, 1.34], [2.5, 1.14], [2.57, 0.72], [2.5, 0.42]],
    glass: [[1.0, 1.36], [1.0, 2.0], [1.46, 2.06], [2.08, 1.36]], W: 1.98, wheelR: 0.38, wheelX: 1.65,
  },
  pickup: {
    body: [[-2.65, 0.42], [-2.66, 1.08], [-0.52, 1.08], [-0.47, 1.76], [0.55, 1.79], [1.26, 1.22], [2.55, 1.07], [2.66, 0.72], [2.6, 0.42]],
    glass: [[-0.42, 1.2], [-0.42, 1.72], [0.53, 1.74], [1.16, 1.23]], W: 1.9, wheelR: 0.39, wheelX: 1.7,
  },
};

/** Passenger vehicle built from an extruded side profile with a dark glass greenhouse. */
export function car(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, rotY: number, style: CarStyle, color?: number) {
  sb.vehicle(() => carBody(sb, rng, x, y, z, rotY, style, color));
}
function carBody(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, rotY: number, style: CarStyle, color?: number) {
  const m = mtx(x, y, z, rotY);
  const P = CAR_PROFILES[style];
  const paint = flat(color ?? CAR_COLORS[Math.floor(rng() * CAR_COLORS.length)], 0.3, 0.55, { envMapIntensity: 1.35 });
  const W = P.W;
  const shape = new THREE.Shape(P.body.map(([px, py]) => new THREE.Vector2(px, py)));
  const body = new THREE.ExtrudeGeometry(shape, { depth: W - 0.12, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 4 });
  body.translate(0, 0, -(W - 0.12) / 2);
  addGeo(sb, body, paint, m.clone());
  // glass: pushed out of the body along the profile so it sits on top of the paint
  const gc = P.glass.reduce((a, [px, py]) => [a[0] + px / P.glass.length, a[1] + py / P.glass.length], [0, 0]);
  const gpts = P.glass.map(([px, py]) => { const dx = px - gc[0], dy = py - gc[1], d = Math.hypot(dx, dy) || 1; return new THREE.Vector2(px + (dx / d) * 0.03, py + (dy / d) * 0.06); });
  const glass = new THREE.ExtrudeGeometry(new THREE.Shape(gpts), { depth: W + 0.02, bevelEnabled: false });
  glass.translate(0, 0.0, -(W + 0.02) / 2);
  addGeo(sb, glass, KM.glassDark(), m.clone());
  if (style === 'van') {
    // side windows along the van body
    const sw = new THREE.BoxGeometry(2.8, 0.55, W + 0.03); sw.translate(-0.8, 1.62, 0);
    addGeo(sb, sw, KM.glassDark(), m.clone());
  }
  if (style === 'pickup') {
    const bed = new THREE.BoxGeometry(2.0, 0.08, W - 0.3); bed.translate(-1.55, 1.04, 0);
    addGeo(sb, bed, KM.black(), m.clone());
  }
  // wheels with rims and dark arches
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wm = mtx(...local(m, sx * P.wheelX, P.wheelR, sz * (W / 2 - 0.1)).toArray() as [number, number, number], rotY);
    const g = new THREE.CylinderGeometry(P.wheelR, P.wheelR, 0.24, 22); g.rotateX(Math.PI / 2);
    addGeo(sb, g, KM.rubber(), wm);
    const h = new THREE.CylinderGeometry(P.wheelR * 0.62, P.wheelR * 0.62, 0.26, 16); h.rotateX(Math.PI / 2);
    addGeo(sb, h, KM.chrome(), wm.clone());
  }
  // lights, bumpers, mirrors, plate
  const front = P.body.reduce((a, p) => Math.max(a, p[0]), -9), rear = P.body.reduce((a, p) => Math.min(a, p[0]), 9);
  const lowY = style === 'van' || style === 'suv' || style === 'pickup' ? 0.82 : 0.72;
  for (const s of [-1, 1]) {
    sb.box(KM.headlight(), 0.06, 0.12, 0.36, local(m, front + 0.01, lowY, s * (W / 2 - 0.3)), rotY, 1, false);
    sb.box(KM.taillight(), 0.06, 0.14, 0.3, local(m, rear - 0.01, lowY + 0.1, s * (W / 2 - 0.25)), rotY, 1, false);
    const gx = P.glass[3][0];
    sb.box(KM.black(), 0.14, 0.1, 0.16, local(m, gx - 0.05, P.glass[3][1] + 0.05, s * (W / 2 + 0.1)), rotY, 1, false);
  }
  sb.box(KM.black(), 0.16, 0.2, W - 0.06, local(m, front - 0.03, 0.47, 0), rotY, 1, false);
  sb.box(KM.black(), 0.16, 0.2, W - 0.06, local(m, rear + 0.03, 0.47, 0), rotY, 1, false);
  sb.box(KM.white(), 0.02, 0.12, 0.5, local(m, front + 0.06, 0.48, 0), rotY, 1, false);
  const top = P.body.reduce((a, p) => Math.max(a, p[1]), 0);
  sb.colliderBox(front - rear, top, W, mtx(...local(m, (front + rear) / 2, top / 2, 0).toArray() as [number, number, number], rotY));
}


/** Semi tractor (with optional container chassis). */
export function truck(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, rotY: number, trailer: boolean, cargo?: (x: number, y: number, z: number, rotY: number) => void) {
  sb.vehicle(() => truckBody(sb, rng, x, y, z, rotY, trailer, cargo));
}
function truckBody(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, rotY: number, trailer: boolean, cargo?: (x: number, y: number, z: number, rotY: number) => void) {
  const m = mtx(x, y, z, rotY);
  const paint = flat([0xb31c1c, 0x1f4e8c, 0xe8e6e0, 0x2c6e3a][Math.floor(rng() * 4)], 0.35, 0.5);
  const at = (lx: number, ly: number, lz: number) => mtx(...local(m, lx, ly, lz).toArray() as [number, number, number], rotY);
  rbox(sb, paint, 2.3, 2.1, 2.45, at(3.1, 2.0, 0), 0.12, true); // cab
  rbox(sb, KM.glassDark(), 0.08, 0.9, 2.2, at(4.26, 2.45, 0), 0.03);
  rbox(sb, KM.frame(), 6.4, 0.35, 1.1, at(1.2, 0.95, 0), 0.05); // chassis
  for (const lx of [3.6, 0.6, -0.6]) for (const s of [-1, 1]) {
    const g = new THREE.CylinderGeometry(0.52, 0.52, 0.32, 20); g.rotateX(Math.PI / 2);
    addGeo(sb, g, KM.rubber(), at(lx, 0.52, s * 1.0));
  }
  sb.box(KM.chrome(), 0.06, 0.5, 2.0, local(m, 4.27, 1.25, 0), rotY, 1, false); // grille
  for (const s of [-1, 1]) {
    const g = new THREE.CylinderGeometry(0.09, 0.09, 1.8, 10);
    addGeo(sb, g, KM.chrome(), at(1.9, 3.0, s * 1.05)); // exhaust stacks
  }
  if (trailer) {
    rbox(sb, KM.frame(), 12, 0.3, 2.2, at(-4.5, 1.35, 0), 0.05);
    for (const lx of [-8.4, -9.7]) for (const s of [-1, 1]) {
      const g = new THREE.CylinderGeometry(0.5, 0.5, 0.32, 20); g.rotateX(Math.PI / 2);
      addGeo(sb, g, KM.rubber(), at(lx, 0.5, s * 0.95));
    }
    sb.box(KM.galv(), 0.08, 1.2, 0.08, local(m, -2.0, 0.6, 0.9), rotY, 1, false); // landing legs
    sb.box(KM.galv(), 0.08, 1.2, 0.08, local(m, -2.0, 0.6, -0.9), rotY, 1, false);
    const cp = local(m, -4.5, 1.5, 0);
    cargo?.(cp.x, cp.y, cp.z, rotY);
  }
  sb.colliderBox(trailer ? 17 : 5.6, 2.8, 2.5, at(trailer ? -2.6 : 1.8, 1.4, 0));
}

export function forklift(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = mtx(x, y, z, rotY);
  const at = (lx: number, ly: number, lz: number) => mtx(...local(m, lx, ly, lz).toArray() as [number, number, number], rotY);
  const paint = flat(0xe4a51c, 0.45, 0.35);
  rbox(sb, paint, 2.2, 0.9, 1.2, at(0, 0.75, 0), 0.1);
  rbox(sb, KM.black(), 0.7, 0.8, 1.1, at(-0.9, 0.9, 0), 0.1); // counterweight
  for (const s of [-1, 1]) {
    sb.box(KM.frame(), 0.08, 2.1, 0.08, local(m, -0.2, 2.1, s * 0.55), rotY, 1, false); // roof posts
    sb.box(KM.frame(), 0.08, 2.1, 0.08, local(m, 0.6, 2.1, s * 0.55), rotY, 1, false);
    sb.box(KM.frame(), 0.1, 2.6, 0.12, local(m, 1.15, 1.4, s * 0.38), rotY, 1, false); // mast
    sb.box(KM.galv(), 1.1, 0.05, 0.12, local(m, 1.75, 0.12, s * 0.3), rotY, 1, false); // forks
  }
  sb.box(KM.frame(), 1.0, 0.06, 1.2, local(m, 0.2, 3.15, 0), rotY, 1, false);
  sb.box(KM.black(), 0.4, 0.4, 0.5, local(m, -0.2, 1.35, 0), rotY, 1, false); // seat
  for (const lx of [0.7, -0.6]) for (const s of [-1, 1]) {
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.25, 16); g.rotateX(Math.PI / 2);
    addGeo(sb, g, KM.rubber(), at(lx, 0.3, s * 0.55));
  }
  sb.colliderBox(2.8, 3.2, 1.3, at(0.3, 1.6, 0));
}

/** Container straddle carrier: four tall legs, two top beams and a cab. */
export function straddleCarrier(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = mtx(x, y, z, rotY);
  const at = (lx: number, ly: number, lz: number) => mtx(...local(m, lx, ly, lz).toArray() as [number, number, number], rotY);
  const paint = flat(0xd9d4c8, 0.5, 0.4);
  for (const sx of [-3.2, 3.2]) for (const sz of [-1.9, 1.9]) {
    rbox(sb, paint, 0.5, 9.5, 0.5, at(sx, 5.4, sz), 0.06, true);
    const g = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 20); g.rotateX(Math.PI / 2);
    addGeo(sb, g, KM.rubber(), at(sx, 0.55, sz));
  }
  for (const sz of [-1.9, 1.9]) rbox(sb, paint, 7.4, 0.9, 0.6, at(0, 10.4, sz), 0.08);
  for (const sx of [-3.2, 3.2]) rbox(sb, paint, 0.6, 0.6, 4.4, at(sx, 10.2, 0), 0.08);
  rbox(sb, paint, 1.6, 1.6, 1.4, at(3.6, 9.8, 1.9), 0.12);
  rbox(sb, KM.glassDark(), 0.06, 0.9, 1.2, at(4.42, 9.9, 1.9), 0.02);
  sb.box(KM.black(), 6.2, 0.3, 2.6, local(m, 0, 8.6, 0), rotY, 1, false); // spreader
}

// ---------------------------------------------------------------- fences, barriers, street furniture
/** Chain-link fence from (x0,z0) to (x1,z1) on terrain-following posts. */
export function fence(sb: StaticBuilder, ground: (x: number, z: number) => number, x0: number, z0: number, x1: number, z1: number, h = 2.4, barbed = true) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(len / 3));
  const rot = -Math.atan2(z1 - z0, x1 - x0);
  const post = KM.galv();
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n, y = ground(x, z);
    const g = new THREE.CylinderGeometry(0.035, 0.035, h + 0.4, 8);
    g.translate(x, y + (h + 0.4) / 2 - 0.2, z);
    sb.add(g, post, false);
    if (barbed) {
      const arm = new THREE.BoxGeometry(0.03, 0.4, 0.03);
      arm.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.6, rot, 0, 'YXZ')).setPosition(x, y + h + 0.15, z));
      sb.add(arm, post, false);
    }
  }
  // mesh panel per segment following the ground
  const mat = chainLinkMaterial();
  for (let i = 0; i < n; i++) {
    const ax = x0 + ((x1 - x0) * i) / n, az = z0 + ((z1 - z0) * i) / n;
    const bx = x0 + ((x1 - x0) * (i + 1)) / n, bz = z0 + ((z1 - z0) * (i + 1)) / n;
    const ya = ground(ax, az), yb = ground(bx, bz);
    const seg = Math.hypot(bx - ax, bz - az);
    const g = new THREE.BufferGeometry();
    const p = [ax, ya + 0.05, az, bx, yb + 0.05, bz, bx, yb + h, bz, ax, ya + h, az];
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, seg / 1.2, 0, seg / 1.2, h / 1.2, 0, h / 1.2], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    sb.add(g, mat, false, true);
    // top rail
    const rail = new THREE.CylinderGeometry(0.025, 0.025, seg, 6);
    rail.rotateZ(Math.PI / 2);
    rail.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition((ax + bx) / 2, (ya + yb) / 2 + h, (az + bz) / 2));
    sb.add(rail, post, false);
    if (barbed) for (const k of [0.12, 0.24, 0.36]) {
      const w = new THREE.CylinderGeometry(0.006, 0.006, seg, 4);
      w.rotateZ(Math.PI / 2);
      w.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition((ax + bx) / 2 + Math.sin(rot) * k * 0.7, (ya + yb) / 2 + h + k * 0.8, (az + bz) / 2 + Math.cos(rot) * k * 0.7));
      sb.add(w, post, false, false);
    }
    sb.colliderBox(seg, h + 0.6, 0.12, mtx((ax + bx) / 2, (ya + yb) / 2 + h / 2, (az + bz) / 2, rot));
  }
}

/** Concrete jersey barrier (extruded profile). */
export function jersey(sb: StaticBuilder, x: number, y: number, z: number, rotY: number, color?: number) {
  const s = new THREE.Shape();
  s.moveTo(-0.3, 0); s.lineTo(0.3, 0); s.lineTo(0.3, 0.08); s.lineTo(0.2, 0.3); s.lineTo(0.09, 0.82); s.lineTo(-0.09, 0.82); s.lineTo(-0.2, 0.3); s.lineTo(-0.3, 0.08); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 2, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 });
  g.translate(0, 0, -1);
  g.rotateY(Math.PI / 2);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.5, uv.getY(i) * 0.5);
  g.applyMatrix4(mtx(x, y, z, rotY));
  sb.add(g, color ? flat(color, 0.8, 0) : KM.concrete(), true);
}

export function bollard(sb: StaticBuilder, x: number, y: number, z: number, mat = KM.yellow()) {
  const g = new THREE.CylinderGeometry(0.1, 0.11, 1.0, 12); g.translate(x, y + 0.5, z);
  sb.add(g, mat, true);
  const c = new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); c.translate(x, y + 1.0, z);
  sb.add(c, mat, false);
}

/** Ship mooring bollard. */
export function mooringBollard(sb: StaticBuilder, x: number, y: number, z: number) {
  const mat = flat(0x2c2e30, 0.55, 0.7);
  const g = new THREE.CylinderGeometry(0.22, 0.3, 0.6, 14); g.translate(x, y + 0.3, z);
  sb.add(g, mat, true);
  const top = new THREE.CylinderGeometry(0.34, 0.3, 0.12, 14); top.translate(x, y + 0.64, z);
  sb.add(top, mat, false);
}

export function bench(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = mtx(x, y, z, rotY);
  const wood = flat(0x8a6240, 0.7, 0);
  for (let i = 0; i < 3; i++) sb.box(wood, 1.8, 0.04, 0.12, local(m, 0, 0.45, -0.15 + i * 0.15), rotY, 1, false);
  for (let i = 0; i < 2; i++) sb.box(wood, 1.8, 0.12, 0.04, local(m, 0, 0.62 + i * 0.16, 0.24 + i * 0.03), rotY, 1, false);
  for (const s of [-0.75, 0.75]) {
    sb.box(KM.black(), 0.06, 0.45, 0.5, local(m, s, 0.22, 0), rotY, 1, false);
    sb.box(KM.black(), 0.06, 0.5, 0.06, local(m, s, 0.7, 0.26), rotY, 1, false);
  }
  sb.colliderBox(1.8, 0.9, 0.6, mtx(...local(m, 0, 0.45, 0).toArray() as [number, number, number], rotY));
}

export function trashBin(sb: StaticBuilder, x: number, y: number, z: number, color = 0x2f5d3a) {
  const g = new THREE.CylinderGeometry(0.28, 0.25, 0.9, 16, 1, true); g.translate(x, y + 0.45, z);
  sb.add(g, flat(color, 0.5, 0.3, { side: THREE.DoubleSide }), true);
  const lid = new THREE.CylinderGeometry(0.3, 0.3, 0.06, 16); lid.translate(x, y + 0.93, z);
  sb.add(lid, KM.black(), false);
}

/** Modern street light: tapered pole, arm and an emissive head. */
export function streetLight(sb: StaticBuilder, x: number, y: number, z: number, rotY: number, h = 7) {
  const m = mtx(x, y, z, rotY);
  const pole = flat(0x5a6066, 0.45, 0.8);
  const g = new THREE.CylinderGeometry(0.07, 0.12, h, 10); g.translate(0, h / 2, 0);
  addGeo(sb, g, pole, m.clone(), true);
  const arm = new THREE.CylinderGeometry(0.04, 0.05, 1.6, 8); arm.rotateZ(Math.PI / 2 - 0.15); arm.translate(0.75, h + 0.05, 0);
  addGeo(sb, arm, pole, m.clone());
  rbox(sb, pole, 0.7, 0.14, 0.3, mtx(...local(m, 1.5, h + 0.12, 0).toArray() as [number, number, number], rotY), 0.04);
  rbox(sb, KM.lampGlow(), 0.6, 0.03, 0.24, mtx(...local(m, 1.5, h + 0.04, 0).toArray() as [number, number, number], rotY), 0.01);
}

export function flagPole(sb: StaticBuilder, group: THREE.Group, x: number, y: number, z: number, flagMat: THREE.Material, h = 10) {
  const g = new THREE.CylinderGeometry(0.05, 0.08, h, 10); g.translate(x, y + h / 2, z);
  sb.add(g, KM.galv(), true);
  const ball = new THREE.SphereGeometry(0.09, 10, 8); ball.translate(x, y + h + 0.05, z);
  sb.add(ball, flat(0xd4af37, 0.3, 1), false);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5, 16, 8), flagMat);
  flag.geometry.translate(1.2, 0, 0);
  flag.position.set(x + 0.06, y + h - 0.9, z);
  flag.castShadow = true;
  flag.name = 'flag';
  group.add(flag);
}

/** Simple building sign: a backing board with the text facing +z (local). */
export function sign(sb: StaticBuilder, text: string, st: SignStyle, x: number, y: number, z: number, rotY: number, w: number, h: number) {
  const mat = signMaterial(text, { ...st, w: 1024, h: Math.max(64, Math.round((1024 * h) / w)) });
  const m = mtx(x, y, z, rotY);
  sb.box(KM.frame(), w + 0.1, h + 0.1, 0.06, local(m, 0, 0, -0.03), rotY, 1, false);
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(0, 0, 0.005);
  addGeo(sb, g, mat, m, false, false);
}

// ---------------------------------------------------------------- road markings & decals
/** Dashed or solid painted line along a segment, lying on y. */
export function roadLine(sb: StaticBuilder, x0: number, z0: number, x1: number, z1: number, y: number, width: number, color: number, dash = 0, gap = 0) {
  const mat = lineMaterial(color);
  const len = Math.hypot(x1 - x0, z1 - z0);
  const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
  const rot = -Math.atan2(dz, dx);
  const piece = (a: number, b: number) => {
    const g = new THREE.PlaneGeometry(b - a, width);
    g.rotateX(-Math.PI / 2);
    g.applyMatrix4(mtx(x0 + dx * (a + b) / 2, y, z0 + dz * (a + b) / 2, rot));
    sb.add(g, mat, false, false);
  };
  if (!dash) piece(0, len);
  else for (let a = 0; a < len; a += dash + gap) piece(a, Math.min(len, a + dash));
}

/** Zebra crossing across a road centred at (x,z); `rot` = road direction angle. */
export function crosswalk(sb: StaticBuilder, x: number, z: number, y: number, rot: number, roadWidth: number) {
  const mat = lineMaterial(0xeeeeea);
  // 3 m bars running with the traffic (local z, rotated by `rot`), side by side across the road inside its edge lines
  const n = Math.floor((roadWidth - 0.8) / 0.9);
  for (let k = 0; k < n; k++) {
    const i = (k - (n - 1) / 2) * 0.9;
    const g = new THREE.PlaneGeometry(0.5, 3);
    g.rotateX(-Math.PI / 2);
    g.applyMatrix4(mtx(x + Math.cos(rot) * i, y, z - Math.sin(rot) * i, rot));
    sb.add(g, mat, false, false);
  }
}

export function stain(sb: StaticBuilder, x: number, y: number, z: number, size: number, rot: number) {
  const g = new THREE.PlaneGeometry(size, size);
  g.rotateX(-Math.PI / 2);
  g.applyMatrix4(mtx(x, y, z, rot));
  sb.add(g, stainMaterial(), false, false);
}

/** Wooden pallet with an optional shrink-wrapped load. */
export function pallet(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, rotY: number, load: boolean) {
  const m = mtx(x, y, z, rotY);
  const wood = KM.wood();
  for (const s of [-0.5, 0, 0.5]) sb.box(wood, 1.2, 0.1, 0.1, local(m, 0, 0.05, s), rotY, 1, false);
  for (let i = 0; i < 5; i++) sb.box(wood, 0.14, 0.03, 1.1, local(m, -0.5 + i * 0.25, 0.115, 0), rotY, 1, false);
  let top = 0.13;
  if (load) {
    const layers = 1 + Math.floor(rng() * 3);
    const mat = rng() < 0.6 ? KM.cardboard() : flat([0x3a5f8a, 0x8a3a3a, 0xd6d0c0][Math.floor(rng() * 3)], 0.7, 0);
    for (let l = 0; l < layers; l++) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
      rbox(sb, mat, 0.56, 0.4, 0.52, mtx(...local(m, -0.29 + i * 0.58, top + 0.2 + l * 0.41, -0.27 + j * 0.54).toArray() as [number, number, number], rotY), 0.02);
    top += layers * 0.41;
    rbox(sb, KM.wrap(), 1.2, top - 0.1, 1.1, mtx(...local(m, 0, 0.13 + (top - 0.13) / 2, 0).toArray() as [number, number, number], rotY), 0.04);
  }
  sb.colliderBox(1.2, top, 1.1, mtx(...local(m, 0, top / 2, 0).toArray() as [number, number, number], rotY));
}

/**
 * Rooftop equipment over a flat roof rectangle: HVAC units (louvred sides, fan guards, base rails and a duct into
 * the roof), mushroom and gooseneck vents, skylights, one roof hatch and now and then a satellite dish.
 */
export function roofClutter(sb: StaticBuilder, rng: Rng, x0: number, z0: number, x1: number, z1: number, y: number) {
  const metal = flat(0xb9bcbd, 0.45, 0.7), dark = KM.black(), galv = KM.galv();
  const n = Math.max(2, Math.floor(((x1 - x0) * (z1 - z0)) / 120));
  for (let i = 0; i < n; i++) {
    const x = x0 + 2 + rng() * (x1 - x0 - 4), z = z0 + 2 + rng() * (z1 - z0 - 4);
    const r = rng();
    if (r < 0.45) {
      const w = 1.4 + rng(), d = 1.1 + rng() * 0.6, rot = rng() < 0.5 ? 0 : Math.PI / 2;
      const m = mtx(x, y, z, rot);
      for (const s of [-1, 1]) sb.box(galv, w + 0.2, 0.12, 0.12, local(m, 0, 0.06, s * (d / 2 - 0.15)), rot, 1, false, false); // base rails
      rbox(sb, metal, w, 0.95, d, mtx(x, y + 0.6, z, rot), 0.04, true);
      // louvres down one long side, 1 cm off the casing
      for (let k = 0; k < 5; k++) sb.box(dark, w - 0.3, 0.04, 0.03, local(m, 0, 0.32 + k * 0.13, d / 2 + 0.005), rot, 1, false, false);
      const fan = new THREE.CylinderGeometry(0.38, 0.38, 0.04, 20); fan.translate(x, y + 1.095, z);
      sb.add(fan, dark, false, false);
      const guard = new THREE.TorusGeometry(0.4, 0.025, 6, 24); guard.rotateX(Math.PI / 2); guard.translate(x, y + 1.13, z);
      sb.add(guard, galv, false, false);
      const hub = new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10); hub.translate(x, y + 1.13, z);
      sb.add(hub, galv, false, false);
      sb.box(galv, 0.35, 0.5, 0.35, local(m, -w / 2 - 0.25, 0.25, 0), rot, 1, false, false); // duct into the roof
    } else if (r < 0.62) {
      const g = new THREE.CylinderGeometry(0.18, 0.18, 0.8, 12); g.translate(x, y + 0.4, z);
      sb.add(g, metal, false);
      const c = new THREE.ConeGeometry(0.3, 0.2, 12); c.translate(x, y + 0.9, z);
      sb.add(c, metal, false);
      const lip = new THREE.CylinderGeometry(0.3, 0.3, 0.04, 12); lip.translate(x, y + 0.77, z); // top 1 cm under the pipe's
      sb.add(lip, metal, false, false);
    } else if (r < 0.8) {
      // gooseneck vent: a pipe up and a bend back down
      const g = new THREE.CylinderGeometry(0.12, 0.12, 0.9, 10); g.translate(x, y + 0.45, z);
      sb.add(g, galv, false);
      const bend = new THREE.TorusGeometry(0.2, 0.12, 8, 12, Math.PI); bend.translate(x + 0.2, y + 0.9, z);
      sb.add(bend, galv, false, false);
      const g2 = new THREE.CylinderGeometry(0.12, 0.14, 0.3, 10); g2.translate(x + 0.4, y + 0.75, z);
      sb.add(g2, galv, false, false);
    } else {
      sb.box(KM.white(), 2.4, 0.06, 2.4, { x, y: y + 0.03, z }, 0, 1, false); // skylight frame
      sb.box(KM.glassDark(), 2.2, 0.4, 2.2, { x, y: y + 0.25, z }, 0, 1, false);
      for (const s of [-0.55, 0.55]) sb.box(KM.white(), 0.06, 0.06, 2.2, { x: x + s, y: y + 0.48, z }, 0, 1, false, false); // glazing bars
    }
  }
  // roof hatch near a corner
  const hx = x0 + 1.6, hz = z1 - 1.6;
  sb.box(metal, 1.1, 0.45, 1.1, { x: hx, y: y + 0.225, z: hz }, 0, 1, false);
  sb.box(galv, 1.2, 0.06, 1.2, { x: hx, y: y + 0.48, z: hz }, 0, 1, false, false);
  if (rng() < 0.6) {
    // satellite dish on a short mast
    const dx = x1 - 1.8, dz = z0 + 1.8;
    const mast = new THREE.CylinderGeometry(0.04, 0.05, 1.0, 8); mast.translate(dx, y + 0.5, dz);
    sb.add(mast, galv, false, false);
    const dish = new THREE.SphereGeometry(0.45, 18, 8, 0, Math.PI * 2, 0, 0.9);
    dish.scale(1, 0.45, 1); dish.rotateX(-1.1); dish.rotateY(rng() * Math.PI * 2); dish.translate(dx, y + 1.1, dz);
    sb.add(dish, KM.white(), false, false);
  }
}

/** Downpipe from roof to ground at a building corner. */
export function downpipe(sb: StaticBuilder, x: number, z: number, y0: number, y1: number) {
  const g = new THREE.CylinderGeometry(0.06, 0.06, y1 - y0, 8); g.translate(x, (y0 + y1) / 2, z);
  sb.add(g, flat(0x7c8186, 0.5, 0.6), false);
}

/** A square member from point a to point b (truss diagonals, braces, stays). */
export function strut(sb: StaticBuilder, mat: THREE.Material, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, shadow = true) {
  const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = d.length();
  const g = new THREE.BoxGeometry(w, len, w);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, new THREE.Vector3(1, 1, 1)));
  sb.add(g, mat, false, shadow);
}

/** Straight railing: posts every ~1.5 m, a handrail and a knee rail, from (x0,z0) to (x1,z1) on a deck at y. */
export function railing(sb: StaticBuilder, mat: THREE.Material, x0: number, z0: number, x1: number, z1: number, y: number, h = 1.05) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(len / 1.5));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n;
    sb.box(mat, 0.05, h, 0.05, { x, y: y + h / 2, z }, 0, 1, false, false);
  }
  const rot = -Math.atan2(z1 - z0, x1 - x0);
  for (const [hh, t] of [[h, 0.06], [h * 0.5, 0.04]] as const) sb.box(mat, len, t, t, { x: (x0 + x1) / 2, y: y + hh, z: (z0 + z1) / 2 }, rot, 1, false, false);
}

export { worldBox, V, mtx, local, cylZ };
