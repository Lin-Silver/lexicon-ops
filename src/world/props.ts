import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { StaticBuilder } from './builder';
import { flat, pbr, canvasTexture } from '../render/materials';
import { leafMaterial } from './signs';
import type { Rng } from '../core/rng';

/**
 * Low-poly procedural replacements for the heaviest scanned props (rocks, shrubs, desks, chairs, shelves…).
 * Interior furniture never casts sun shadows (it sits indoors) which keeps the shadow cascades cheap.
 */
const m4 = (x: number, y: number, z: number, rotY = 0) => new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
const at = (m: THREE.Matrix4, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m);

let SCREEN: THREE.MeshStandardMaterial | undefined;
const MAT = {
  oak: () => pbr('oak_wood_planks', { tint: 0xd8b48a, macro: 0 }),
  metalDark: () => flat(0x2f3338, 0.5, 0.7),
  metalGrey: () => flat(0x8e9499, 0.45, 0.6),
  plasticBlue: () => flat(0x2b4f86, 0.55, 0),
  plasticWhite: () => flat(0xe4e2dc, 0.5, 0),
  filing: () => flat(0x6e7478, 0.5, 0.5),
  black: () => flat(0x151515, 0.35, 0.2),
  screen: () => (SCREEN ??= new THREE.MeshStandardMaterial({ color: 0x0a0f14, emissive: 0x1a3550, emissiveIntensity: 0.6, roughness: 0.2 })),
  shelfWood: () => flat(0x6b4a30, 0.75, 0),
  bag: () => flat(0x111214, 0.25, 0.1),
};

function boxAt(sb: StaticBuilder, mat: THREE.Material, w: number, h: number, d: number, p: THREE.Vector3, rotY: number, shadow = false, collide = false) {
  sb.box(mat, w, h, d, p, rotY, 1, collide, shadow);
}

/** Student desk with tubular frame and book rack. */
export function schoolDesk(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = m4(x, y, z, rotY);
  boxAt(sb, MAT.oak(), 0.7, 0.03, 0.5, at(m, 0, 0.74, 0), rotY);
  boxAt(sb, MAT.metalDark(), 0.6, 0.12, 0.38, at(m, 0, 0.62, -0.02), rotY); // book rack
  for (const sx of [-0.31, 0.31]) for (const sz of [-0.2, 0.2]) boxAt(sb, MAT.metalDark(), 0.03, 0.72, 0.03, at(m, sx, 0.36, sz), rotY);
  // chair behind the desk
  boxAt(sb, MAT.oak(), 0.4, 0.025, 0.38, at(m, 0, 0.45, 0.48), rotY);
  boxAt(sb, MAT.oak(), 0.4, 0.28, 0.025, at(m, 0, 0.72, 0.68), rotY);
  for (const sx of [-0.18, 0.18]) for (const sz of [0.32, 0.64]) boxAt(sb, MAT.metalDark(), 0.025, 0.45, 0.025, at(m, sx, 0.22, sz), rotY);
  sb.colliderBox(0.72, 0.78, 0.52, m4(...at(m, 0, 0.39, 0).toArray() as [number, number, number], rotY));
}

/** Stackable plastic chair. */
export function plasticChair(sb: StaticBuilder, x: number, y: number, z: number, rotY: number, white = false) {
  const m = m4(x, y, z, rotY);
  const mat = white ? MAT.plasticWhite() : MAT.plasticBlue();
  sb.add(new RoundedBoxGeometry(0.44, 0.04, 0.42, 1, 0.02).applyMatrix4(m4(...at(m, 0, 0.44, 0).toArray() as [number, number, number], rotY)), mat, false, false);
  sb.add(new RoundedBoxGeometry(0.44, 0.36, 0.035, 1, 0.015).applyMatrix4(new THREE.Matrix4().makeRotationY(rotY).multiply(new THREE.Matrix4().makeRotationX(-0.12)).setPosition(...at(m, 0, 0.66, 0.21).toArray() as [number, number, number])), mat, false, false);
  for (const sx of [-0.19, 0.19]) for (const sz of [-0.18, 0.18]) boxAt(sb, mat, 0.03, 0.44, 0.03, at(m, sx, 0.22, sz), rotY);
}

/** Wooden bookshelf carcass (books are added separately). */
export function bookshelf(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = m4(x, y, z, rotY);
  const wood = MAT.shelfWood();
  boxAt(sb, wood, 1.36, 2.05, 0.04, at(m, 0, 1.025, -0.27), rotY);
  for (const sx of [-0.66, 0.66]) boxAt(sb, wood, 0.04, 2.05, 0.56, at(m, sx, 1.025, 0), rotY);
  for (let k = 0; k < 5; k++) boxAt(sb, wood, 1.3, 0.03, 0.54, at(m, 0, 0.08 + k * 0.47, 0), rotY);
  boxAt(sb, wood, 1.36, 0.05, 0.58, at(m, 0, 2.05, 0), rotY);
  sb.colliderBox(1.38, 2.08, 0.58, m4(...at(m, 0, 1.04, 0).toArray() as [number, number, number], rotY));
  return 2.08;
}

/** Steel filing cabinet with four drawers. */
export function filingCabinet(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = m4(x, y, z, rotY);
  boxAt(sb, MAT.filing(), 0.5, 1.32, 0.62, at(m, 0, 0.66, 0), rotY, true, true);
  for (let k = 0; k < 4; k++) {
    boxAt(sb, MAT.metalGrey(), 0.44, 0.28, 0.02, at(m, 0, 0.18 + k * 0.31, 0.315), rotY);
    boxAt(sb, MAT.metalDark(), 0.14, 0.025, 0.03, at(m, 0, 0.26 + k * 0.31, 0.33), rotY);
  }
  return 1.32;
}

export function laptop(sb: StaticBuilder, x: number, y: number, z: number, rotY: number) {
  const m = m4(x, y, z, rotY);
  boxAt(sb, MAT.metalGrey(), 0.34, 0.02, 0.24, at(m, 0, 0.01, 0), rotY);
  const lid = new THREE.BoxGeometry(0.34, 0.23, 0.012);
  lid.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY).multiply(new THREE.Matrix4().makeRotationX(-0.25)).setPosition(...at(m, 0, 0.12, -0.13).toArray() as [number, number, number]));
  sb.add(lid, MAT.metalGrey(), false, false);
  const scr = new THREE.PlaneGeometry(0.3, 0.19);
  scr.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY).multiply(new THREE.Matrix4().makeRotationX(-0.25)).setPosition(...at(m, 0, 0.122, -0.122).toArray() as [number, number, number]));
  sb.add(scr, MAT.screen(), false, false);
}

let manholeMat: THREE.MeshStandardMaterial | null = null;
export function manhole(sb: StaticBuilder, x: number, y: number, z: number) {
  if (!manholeMat) {
    const tex = canvasTexture(256, (ctx, s) => {
      ctx.fillStyle = '#3a3836'; ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2 - 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#25231f'; ctx.lineWidth = 6;
      for (let r = 30; r < s / 2; r += 24) { ctx.beginPath(); ctx.arc(s / 2, s / 2, r, 0, Math.PI * 2); ctx.stroke(); }
      for (let a = 0; a < 12; a++) { ctx.beginPath(); ctx.moveTo(s / 2, s / 2); ctx.lineTo(s / 2 + Math.cos(a / 1.91) * s / 2, s / 2 + Math.sin(a / 1.91) * s / 2); ctx.stroke(); }
      ctx.fillStyle = '#d9d4c8'; ctx.font = '700 22px Bahnschrift, Arial'; ctx.textAlign = 'center'; ctx.fillText('WATER', s / 2, s / 2 + 8);
    });
    manholeMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.7, transparent: true, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const g = new THREE.CircleGeometry(0.42, 24);
  g.rotateX(-Math.PI / 2);
  g.translate(x, y + 0.006, z);
  sb.add(g, manholeMat, false, false);
}

/** Low-poly boulder: displaced icosphere with rock texture. */
export function rock(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, size: number, collide = true) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const seed = rng() * 100;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const n = 1 + 0.22 * Math.sin(v.x * 3.1 + seed) * Math.cos(v.z * 2.7 + seed * 0.7) + 0.12 * Math.sin(v.y * 5.3 + seed * 1.3);
    v.multiplyScalar(n);
    v.y *= 0.62;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 1.5);
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(rng() * 6).scale(new THREE.Vector3(size * (0.8 + rng() * 0.5), size, size * (0.8 + rng() * 0.5))).setPosition(x, y, z));
  sb.add(g, pbr('rock_face', { macro: 1 }), collide, true);
}

/** Leafy shrub built from a cluster of crossed leaf cards. */
export function shrub(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number, size: number) {
  const mat = shrubMat();
  const parts: THREE.BufferGeometry[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const s = size * (0.7 + rng() * 0.5);
    const px = (rng() - 0.5) * size * 0.8, pz = (rng() - 0.5) * size * 0.8, py = s * 0.45;
    for (let k = 0; k < 2; k++) {
      const c = new THREE.PlaneGeometry(s, s);
      c.rotateY(k * Math.PI / 2 + rng());
      c.translate(px, py, pz);
      parts.push(c);
    }
  }
  for (const c of parts) {
    // soft normals pointing up and out
    const pos = c.getAttribute('position') as THREE.BufferAttribute;
    const nor = c.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3(pos.getX(i), pos.getY(i) - size * 0.2, pos.getZ(i)).normalize();
      v.y += 0.6;
      v.normalize();
      nor.setXYZ(i, v.x, v.y, v.z);
    }
    c.translate(x, y, z);
    sb.add(c, mat, false, true);
  }
}
let shrubM: THREE.MeshStandardMaterial | null = null;
function shrubMat() {
  if (shrubM) return shrubM;
  shrubM = leafMaterial().clone();
  shrubM.color.set(0xa8b890);
  shrubM.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  shrubM.customProgramCacheKey = () => 'shrub-cards';
  return shrubM;
}

export function trashbag(sb: StaticBuilder, rng: Rng, x: number, y: number, z: number) {
  const g = new THREE.IcosahedronGeometry(0.3, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.9 + rng() * 0.25), Math.max(-0.2, p.getY(i)) * 1.1, p.getZ(i) * (0.9 + rng() * 0.25));
  g.computeVertexNormals();
  g.translate(x, y + 0.22, z);
  sb.add(g, MAT.bag(), false, false);
}

/** Small plastic crate (open top) for clutter and loot visuals. */
export function plasticCrate(sb: StaticBuilder, x: number, y: number, z: number, rotY: number, color = 0x2d6a3a) {
  const m = m4(x, y, z, rotY);
  const mat = flat(color, 0.6, 0);
  boxAt(sb, mat, 0.5, 0.03, 0.38, at(m, 0, 0.015, 0), rotY, true, true);
  for (const s of [-1, 1]) {
    boxAt(sb, mat, 0.5, 0.28, 0.02, at(m, 0, 0.14, s * 0.18), rotY, true);
    boxAt(sb, mat, 0.02, 0.28, 0.38, at(m, s * 0.24, 0.14, 0), rotY, true);
  }
  return 0.3;
}
