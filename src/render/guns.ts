import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getProp } from './assets';
import type { AttachSlot } from '../data/types';
import { GEAR } from '../data/gear';
import { EDGE_OUTLINE, CRESCENT_OUTLINE } from './knifeOutlines';

export type GunKind = 'pistol' | 'smg' | 'ar' | 'dmr' | 'bolt';
export interface GunModel {
  group: THREE.Group;
  muzzle: THREE.Vector3; // local muzzle position
  sightY: number; // height of the sight line above the model origin
  sightZ: number; // where the eye should sit relative to the model (z)
  length: number;
}

/**
 * Gun finish: object-space grain breaks up roughness and tone, and bevelled edges (where the
 * interpolated normal turns quickly across a pixel) wear through to a lighter base material.
 */
const WEAR_PARS = /* glsl */ `
varying vec3 vGunP;
varying vec3 vGunN;
uniform vec3 uWearColor;
float gunH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gunN(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gunH(i), gunH(i + vec3(1, 0, 0)), f.x), mix(gunH(i + vec3(0, 1, 0)), gunH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(gunH(i + vec3(0, 0, 1)), gunH(i + vec3(1, 0, 1)), f.x), mix(gunH(i + vec3(0, 1, 1)), gunH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const gunCache = new Map<string, THREE.MeshStandardMaterial>();
function gunMat(color: number, roughness: number, metalness: number, wearColor: number, wearMetal: number, wear: number) {
  const key = [color, roughness, metalness, wearColor, wearMetal, wear].join('|');
  let m = gunCache.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color, roughness, metalness, envMapIntensity: 1.1 });
  const wc = new THREE.Color(wearColor);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWearColor = { value: wc };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGunP;\nvarying vec3 vGunN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGunP = position;\nvGunN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WEAR_PARS)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float gn1 = gunN(vGunP * 90.0), gn2 = gunN(vGunP * 430.0);
  // curvature (1/m) = normal change per metre of surface: resolution- and distance-independent
  float gunCurv = length(fwidth(vGunN)) / max(length(fwidth(vGunP)), 1e-6);
  float gunWear = smoothstep(110.0, 260.0, gunCurv) * smoothstep(0.38, 0.68, gn1 * 0.55 + gn2 * 0.45) * ${wear.toFixed(2)};
  diffuseColor.rgb *= 0.88 + 0.24 * gn1;
  diffuseColor.rgb = mix(diffuseColor.rgb, uWearColor, gunWear);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor * (0.78 + 0.44 * gn2) - gunWear * 0.2, 0.05, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, ${wearMetal.toFixed(2)}, gunWear);`);
  };
  m.customProgramCacheKey = () => 'gun|' + key;
  gunCache.set(key, m);
  return m;
}
// slightly warm base tones offset the strong blue sky fill on the always-visible viewmodel
const polymer = () => gunMat(0x2f2d2b, 0.72, 0.0, 0x6f6c69, 0.0, 0.6);
const steel = () => gunMat(0x484745, 0.42, 0.75, 0xb8b7b4, 1.0, 0.85);
const tan = () => gunMat(0x927b58, 0.66, 0.0, 0xcbb994, 0.0, 0.75);
const anodized = () => gunMat(0x312f2d, 0.58, 0.18, 0xbdbcb9, 1.0, 1.0);
const lens = () => new THREE.MeshPhysicalMaterial({ color: 0x0a1420, roughness: 0.05, metalness: 0.2, clearcoat: 1, envMapIntensity: 2 });

/** Set while building a reduced-detail gun for AI soldiers (seen from metres away, drawn many times). */
let lite = false;

function box(g: THREE.Group, mat: THREE.Material, w: number, h: number, l: number, x: number, y: number, z: number, rx = 0) {
  const r = Math.min(w, h, l) * 0.22;
  const m = new THREE.Mesh(r > 0.002 && !lite ? new RoundedBoxGeometry(w, h, l, 2, r) : new THREE.BoxGeometry(w, h, l), mat);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.castShadow = true;
  g.add(m);
  return m;
}
function cyl(g: THREE.Group, mat: THREE.Material, r: number, l: number, x: number, y: number, z: number, seg = 14, axis: 'z' | 'x' = 'z') {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, lite ? Math.min(seg, 8) : seg), mat);
  if (axis === 'z') m.rotation.x = Math.PI / 2; else m.rotation.z = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}

/**
 * Extruded side profile: points are (u forward, v up) in metres, extruded across the gun's width.
 * Optional holes (e.g. handguard slots) cut straight through.
 */
function prof(g: THREE.Group, mat: THREE.Material, pts: [number, number][], width: number, bevel = 0.003, holes: [number, number][][] = []) {
  const shape = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
  if (!lite) for (const h of holes) shape.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: lite ? 1 : 2, curveSegments: lite ? 3 : 6 });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(Math.PI / 2); // shape +x (forward) → −z, extrusion → x
  geo = toCreasedNormals(geo, 0.9); // smooth bevels (catch highlights), keep real corners sharp
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  g.add(m);
  return m;
}

/** Flat ring facing the shooter (axis along z), e.g. a rear sight aperture. */
function ring(g: THREE.Group, mat: THREE.Material, rOut: number, rIn: number, depth: number, x: number, y: number, z: number) {
  const s = new THREE.Shape();
  s.absarc(0, 0, rOut, 0, Math.PI * 2, false);
  const h = new THREE.Path();
  h.absarc(0, 0, rIn, 0, Math.PI * 2, true);
  s.holes.push(h);
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.0006, bevelSegments: 2, curveSegments: 20 });
  geo.translate(0, 0, -depth / 2);
  geo = toCreasedNormals(geo, 0.9);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

/**
 * Knife materials by the material names of the Blender knife models (tools/blender/models/knives.py): the
 * models carry only the names, the game gives them the gun finish (object-space grain and edge wear).
 */
const KNIFE_MATS: Record<string, () => THREE.Material> = {
  blade: () => gunMat(0x5a5d62, 0.3, 0.9, 0xc9ccd0, 1.0, 0.6), // stonewashed flats
  edge: () => gunMat(0xc9ccd0, 0.12, 1.0, 0xe8eaec, 1.0, 0.15), // polished bevel
  steel,
  polymer,
  blackSteel: () => gunMat(0x1d1f23, 0.34, 0.85, 0x8d939a, 1.0, 0.55),
  polish: () => gunMat(0xd2d6da, 0.08, 1.0, 0xeef0f2, 1.0, 0.1),
  g10: () => gunMat(0x1f2427, 0.58, 0.05, 0x5f6c74, 0.0, 0.55),
  liner: () => gunMat(0x1f8f86, 0.45, 0.1, 0x7fe0d6, 0.0, 0.3),
  bolt: () => gunMat(0xb9bdc1, 0.16, 1.0, 0xeef0f2, 1.0, 0.2),
  glow: () => new THREE.MeshStandardMaterial({ color: 0x0c2c2a, emissive: 0x3ff2de, emissiveIntensity: 2.6, roughness: 0.3, metalness: 0 }),
};
export function knifeMaterial(name: string): THREE.Material {
  return (KNIFE_MATS[name] ?? polymer)();
}

/**
 * Flat side view of a knife skin for menus: SVG paths in a 200 x 70 box, blade to the right.
 * Drawn from the outlines the Blender script exports with the models.
 */
export function knifeIcon(id: 'edge' | 'crescent'): { d: string; fill: string; rule?: 'evenodd' }[] {
  type Pts = [number, number][];
  const path = (pts: Pts, map: (p: [number, number]) => [number, number]) => 'M' + pts.map((p) => map(p).map((n) => n.toFixed(1)).join(' ')).join('L') + 'Z';
  if (id === 'edge') {
    const E = EDGE_OUTLINE;
    const m = ([u, v]: [number, number]): [number, number] => [88 + u * 610, 36 - v * 610];
    const rect = (u0: number, u1: number, v0: number, v1: number): Pts => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    return [
      { d: path(rect(-0.127, -0.11, -0.0158, 0.0134), m), fill: '#8a8782' },
      { d: path(E.handle, m), fill: '#3a3835' },
      { d: path(E.blade, m), fill: '#7d8187' },
      { d: path(E.bevel, m), fill: '#d6d9dc' },
      { d: path(rect(-0.004, 0.003, -0.024, 0.015), m), fill: '#8a8782' },
    ];
  }
  const C = CRESCENT_OUTLINE;
  const [ru, rOut, rIn] = C.ring;
  const m = ([u, v]: [number, number]): [number, number] => [80 + u * 690, 36 - v * 690];
  const circle = (r: number): Pts => [...Array(40).keys()].map((i) => [ru + r * Math.cos((i / 40) * Math.PI * 2), r * Math.sin((i / 40) * Math.PI * 2)]);
  return [
    { d: path(circle(rOut), m) + path(circle(rIn), m), fill: '#3a3e44', rule: 'evenodd' },
    { d: path(C.handle, m), fill: '#2f383d' },
    { d: path(C.blade, m), fill: '#25282d' },
    { d: path(C.bevel, m), fill: '#dde0e3' },
    { d: path(C.inlay, m), fill: '#3ff2de' },
  ];
}

/** Attaches a Poly Haven prop as a gun, filtering variant meshes and aligning its long axis with -Z. */
function propGun(name: string, keep: (n: string) => boolean, flipMuzzle: boolean, targetLen: number) {
  const t = getProp(name);
  const inner = new THREE.Group();
  for (const p of t.parts) {
    if (!keep(p.name)) continue;
    const m = new THREE.Mesh(p.geometry, p.material);
    m.matrixAutoUpdate = false;
    m.matrix.copy(p.local);
    m.castShadow = true;
    inner.add(m);
  }
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = targetLen / size.x;
  const holder = new THREE.Group();
  inner.position.copy(center).multiplyScalar(-1);
  holder.add(inner);
  holder.scale.setScalar(s);
  holder.rotation.y = flipMuzzle ? -Math.PI / 2 : Math.PI / 2;
  const g = new THREE.Group();
  g.add(holder);
  return { g, height: size.y * s };
}

export function buildGun(kind: GunKind, att: Partial<Record<AttachSlot, string>> = {}, reduced = false): GunModel {
  lite = reduced;
  const g = new THREE.Group();
  let muzzleZ = -0.6, sightY = 0.075, length = 0.8, sightZ = 0.1, railY = 0.06, gripZ = -0.45, boreY = 0.012;
  // AI soldiers carry light procedural stand-ins for the scanned (16k+ triangle) pistol and rifle props
  if (lite && kind === 'pistol') {
    box(g, steel(), 0.026, 0.028, 0.21, 0, 0.011, -0.05);
    box(g, polymer(), 0.024, 0.016, 0.17, 0, -0.011, -0.045);
    prof(g, polymer(), [[0.0, -0.018], [-0.012, -0.07], [-0.055, -0.07], [-0.045, -0.018]], 0.026, 0.003);
    box(g, polymer(), 0.006, 0.004, 0.036, 0, -0.031, -0.014);
    cyl(g, steel(), 0.005, 0.01, 0, 0.012, -0.157, 8);
    return { group: g, muzzle: new THREE.Vector3(0, 0.012, -0.16), sightY: 0.027, sightZ: 0.32, length: 0.22 };
  }
  if (lite && kind === 'bolt') {
    const wood = gunMat(0x6b4426, 0.6, 0.0, 0x8a5a36, 0.0, 0.3);
    prof(g, wood, [[0.62, 0.0], [0.62, 0.02], [0.08, 0.022], [-0.04, 0.02], [-0.1, -0.005], [-0.27, 0.025], [-0.275, -0.1], [-0.215, -0.105], [-0.08, -0.04], [0.0, -0.035], [0.1, -0.02], [0.62, -0.01]], 0.04, 0.004);
    cyl(g, steel(), 0.014, 0.2, 0, 0.032, 0, 10);
    cyl(g, steel(), 0.0095, 0.26, 0, 0.015, -0.75, 8);
    cyl(g, steel(), 0.004, 0.05, 0.03, 0.032, 0.06, 6, 'x');
    box(g, steel(), 0.006, 0.004, 0.05, 0, -0.04, -0.02);
    return { group: g, muzzle: new THREE.Vector3(0, 0.012, -0.88), sightY: 0.06, sightZ: 0.15, length: 1.15 };
  }
  if (kind === 'pistol') {
    const p = propGun('service_pistol', (n) => n.endsWith('_a') || n.includes('magazine_loaded'), false, 0.21);
    p.g.position.set(0, -0.02, -0.05);
    g.add(p.g);
    return { group: g, muzzle: new THREE.Vector3(0, 0.012, -0.16), sightY: 0.027, sightZ: 0.32, length: 0.22 };
  }
  if (kind === 'bolt') {
    const p = propGun('bolt_action_rifle_7_62', (n) => !n.includes('bullet'), false, 1.15);
    p.g.position.set(0, -0.01, -0.3);
    g.add(p.g);
    muzzleZ = -0.88; sightY = 0.06; length = 1.15; railY = 0.045; sightZ = 0.15;
  } else {
    const anod = anodized();
    const furn = kind === 'dmr' ? tan() : polymer();
    const dmr = kind === 'dmr', smg = kind === 'smg';
    const rX = smg ? 0.14 : 0.19; // receiver front
    const hgEnd = smg ? 0.29 : dmr ? 0.53 : 0.475;
    const barEnd = smg ? 0.37 : dmr ? 0.8 : 0.66;
    // upper & lower receiver
    prof(g, anod, [[-0.13, 0.0], [rX, 0.0], [rX, 0.055], [-0.1, 0.055], [-0.13, 0.036]], 0.046);
    prof(g, anod, [[-0.13, 0.0], [smg ? 0.09 : 0.12, 0.0], [smg ? 0.09 : 0.12, -0.016], [0.078, -0.016], [0.078, -0.056], [0.0, -0.056], [-0.022, -0.032], [-0.13, -0.022]], 0.05);
    // picatinny rail with teeth
    box(g, anod, 0.022, 0.013, hgEnd + 0.12, 0, 0.0615, -((hgEnd - 0.12) / 2));
    if (!lite) for (let u = -0.115; u < hgEnd - 0.01; u += 0.0105) box(g, anod, 0.027, 0.006, 0.005, 0, 0.071, -u);
    // ejection port cover, forward assist, selector, charging handle
    box(g, steel(), 0.003, 0.026, 0.075, 0.0245, 0.026, -0.06);
    cyl(g, anod, 0.007, 0.02, 0.028, 0.04, 0.01, 10, 'x');
    box(g, steel(), 0.004, 0.008, 0.02, -0.027, -0.008, 0.04);
    box(g, anod, 0.05, 0.008, 0.024, 0, 0.05, 0.118);
    // brass deflector, bolt catch, magazine release, takedown and pivot pins
    box(g, anod, 0.008, 0.016, 0.022, 0.026, 0.044, -0.005);
    box(g, anod, 0.004, 0.022, 0.012, -0.026, -0.004, 0.012);
    if (!lite) {
      cyl(g, steel(), 0.0055, 0.006, 0.027, -0.028, -0.035, 10, 'x');
      for (const u of [0.105, -0.11]) cyl(g, steel(), 0.0036, 0.054, 0, u > 0 ? -0.008 : -0.006, -u, 10, 'x');
    }
    // dust-cover hinge rod and ejection port opening
    if (!lite) cyl(g, steel(), 0.0022, 0.085, 0.0245, 0.011, -0.06, 8);
    // pistol grip and trigger guard
    prof(g, furn, [[-0.055, -0.02], [-0.018, -0.02], [-0.044, -0.138], [-0.088, -0.138], [-0.082, -0.112]], 0.033, 0.006);
    box(g, anod, 0.012, 0.006, 0.07, 0, -0.058, 0.03);
    box(g, steel(), 0.004, 0.022, 0.006, 0, -0.035, 0.012); // trigger
    // magazine
    const magScale = att.mag ? 1.45 : 1;
    const mag = smg
      ? [[0.006, -0.05], [0.056, -0.05], [0.06, -0.05 - 0.21 * magScale], [0.012, -0.05 - 0.21 * magScale]]
      : dmr
        ? [[0.004, -0.05], [0.082, -0.05], [0.086, -0.05 - 0.1 * magScale], [0.006, -0.05 - 0.1 * magScale]]
        : [[0.004, -0.05], [0.073, -0.05], [0.087, -0.05 - 0.07 * magScale], [0.104, -0.05 - 0.15 * magScale], [0.043, -0.05 - 0.165 * magScale], [0.026, -0.05 - 0.08 * magScale]];
    prof(g, dmr ? steel() : polymer(), mag as [number, number][], smg ? 0.026 : 0.029, 0.004);
    // handguard with M-LOK slots
    const slots: [number, number][][] = [];
    for (let u = rX + 0.03; u < hgEnd - 0.04; u += 0.046) slots.push([[u, 0.012], [u + 0.03, 0.012], [u + 0.03, 0.027], [u, 0.027]]);
    prof(g, furn === polymer() ? anod : furn, [[rX, -0.013], [hgEnd - 0.005, -0.013], [hgEnd, -0.006], [hgEnd, 0.05], [hgEnd - 0.005, 0.057], [rX, 0.057]], 0.057, 0.005, slots);
    // barrel, gas block and flash hider
    cyl(g, steel(), 0.0105, barEnd - hgEnd, 0, 0.022, -(hgEnd + barEnd) / 2);
    cyl(g, steel(), 0.014, 0.05, 0, 0.022, -(barEnd + 0.025), 12);
    for (let k = 0; k < 3; k++) box(g, polymer(), 0.03, 0.003, 0.03, 0, 0.022 + (k - 1) * 0.008, -(barEnd + 0.03));
    // flip-up iron sights: standing on their own, folded flat under an optic
    const fz = -(hgEnd - 0.016);
    if (!att.scope) {
      // front post (top on the sight line) with protective wings
      box(g, steel(), 0.024, 0.008, 0.02, 0, 0.072, fz);
      box(g, steel(), 0.0035, 0.01, 0.004, 0, 0.077, fz);
      for (const sx of [-0.011, 0.011]) box(g, steel(), 0.003, 0.022, 0.014, sx, 0.084, fz);
      // rear sight: low base, protective ears and a ring aperture centred on the sight line
      box(g, steel(), 0.03, 0.007, 0.03, 0, 0.0725, 0.077);
      for (const sx of [-0.0108, 0.0108]) box(g, steel(), 0.0045, 0.025, 0.018, sx, 0.0845, 0.077);
      ring(g, steel(), 0.0086, 0.0052, 0.004, 0, 0.082, 0.077);
    } else {
      box(g, steel(), 0.024, 0.009, 0.032, 0, 0.0725, fz);
      box(g, steel(), 0.026, 0.009, 0.034, 0, 0.0725, 0.077);
    }
    // buffer tube castle nut and end plate
    cyl(g, steel(), 0.0195, 0.007, 0, 0.022, 0.137, 16);
    box(g, anod, 0.046, 0.05, 0.004, 0, 0.012, 0.132);
    // stock
    if (smg) {
      for (const sx of [-0.017, 0.017]) cyl(g, steel(), 0.005, 0.2, sx, 0.01, 0.23);
      prof(g, polymer(), [[-0.32, 0.04], [-0.34, 0.04], [-0.345, -0.06], [-0.32, -0.06]], 0.046, 0.004);
    } else {
      cyl(g, anod, 0.016, 0.2, 0, 0.022, 0.23);
      prof(g, furn, dmr
        ? [[-0.19, 0.05], [-0.39, 0.058], [-0.395, -0.07], [-0.34, -0.08], [-0.25, -0.005], [-0.19, 0.0]]
        : [[-0.2, 0.042], [-0.37, 0.046], [-0.38, -0.062], [-0.33, -0.074], [-0.245, 0.0], [-0.2, 0.0]], 0.044, 0.006);
      box(g, polymer(), 0.046, 0.115, 0.014, 0, -0.008, dmr ? 0.4 : 0.385);
    }
    if (att.stock) prof(g, polymer(), [[-0.24, 0.046], [-0.34, 0.05], [-0.34, 0.075], [-0.25, 0.07]], 0.04, 0.004);
    muzzleZ = -(barEnd + 0.05);
    railY = 0.068;
    boreY = 0.022;
    sightY = 0.082;
    sightZ = 0.205;
    length = barEnd + 0.4;
    gripZ = -(rX + hgEnd) / 2 - 0.03;
  }
  // ---- attachments ----
  if (att.grip) prof(g, polymer(), [[0, 0], [0.03, 0], [0.026, -0.085], [0.004, -0.085]], 0.026, 0.004).position.set(0, -0.012, gripZ);
  if (att.muzzle) {
    const quiet = GEAR.get(att.muzzle)?.gear?.attachment?.quiet;
    const l = quiet ? 0.17 : 0.05;
    cyl(g, quiet ? polymer() : steel(), quiet ? 0.021 : 0.016, l, 0, boreY, muzzleZ - l / 2, 18);
    muzzleZ -= l;
  }
  if (att.scope) {
    const zoom = GEAR.get(att.scope)?.gear?.attachment?.zoom ?? 1;
    // glowing reticle (HDR colour so bloom picks it up) and lightly tinted, non-occluding glass
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.07, 0.05), fog: false });
    const glass = (tint: number, w: number, h: number, x: number, y: number, z: number, round = false) => {
      const m = new THREE.Mesh(round ? new THREE.CircleGeometry(w, 24) : new THREE.PlaneGeometry(w, h),
        new THREE.MeshPhysicalMaterial({ color: tint, transparent: true, opacity: 0.16, roughness: 0.02, metalness: 0, depthWrite: false, side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.renderOrder = 2;
      g.add(m);
    };
    if (zoom < 0.5) {
      // 4x scope: tube, objective bell, eyepiece, turrets and two ring mounts
      const y = railY + 0.045;
      cyl(g, polymer(), 0.0155, 0.2, 0, y, -0.06, 20);
      cyl(g, polymer(), 0.024, 0.055, 0, y, -0.195, 24);
      cyl(g, polymer(), 0.0195, 0.022, 0, y, -0.158, 24);
      cyl(g, polymer(), 0.021, 0.06, 0, y, 0.075, 24);
      cyl(g, steel(), 0.0225, 0.008, 0, y, 0.1, 24);
      cyl(g, polymer(), 0.0085, 0.018, 0, y + 0.022, -0.055, 16);
      cyl(g, polymer(), 0.0085, 0.018, 0.022, y, -0.055, 16, 'x');
      const front = cyl(g, lens(), 0.0215, 0.003, 0, y, -0.222, 24);
      front.renderOrder = 1;
      for (const mz of [-0.11, 0.02]) {
        box(g, anodized(), 0.026, 0.024, 0.016, 0, railY + 0.014, mz);
        ring(g, anodized(), 0.0195, 0.0155, 0.014, 0, y, mz);
      }
      sightY = y;
    } else if (zoom < 0.75) {
      // holographic sight: boxy body, hooded rectangular window, ring-and-dot reticle
      const y = railY + 0.036, z = -0.035;
      box(g, polymer(), 0.034, 0.014, 0.09, 0, railY + 0.009, z + 0.008);
      box(g, polymer(), 0.03, 0.01, 0.026, 0, railY + 0.012, z + 0.042); // battery cap / buttons, below the sight line
      for (const sx of [-0.0185, 0.0185]) box(g, polymer(), 0.005, 0.036, 0.034, sx, y, z - 0.012);
      box(g, polymer(), 0.042, 0.006, 0.04, 0, y + 0.02, z - 0.012);
      box(g, steel(), 0.026, 0.006, 0.02, 0, railY + 0.002, z + 0.01);
      glass(0x9fc8ff, 0.032, 0.03, 0, y, z - 0.028);
      const ret = new THREE.Mesh(new THREE.TorusGeometry(0.0042, 0.0003, 6, 48), glow);
      ret.position.set(0, y, z - 0.1);
      g.add(ret);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0005, 8, 6), glow);
      dot.position.set(0, y, z - 0.1);
      g.add(dot);
      sightY = y;
    } else {
      // red dot: short open tube on a riser with lens rings and turrets
      const y = railY + 0.034, z = -0.03;
      box(g, anodized(), 0.022, 0.02, 0.034, 0, railY + 0.013, z);
      box(g, steel(), 0.028, 0.006, 0.026, 0, railY + 0.002, z);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.0172, 0.0172, 0.044, 28, 1, true), polymer().clone());
      (tube.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, y, z);
      g.add(tube);
      for (const dz of [-0.022, 0.022]) ring(g, anodized(), 0.0195, 0.0158, 0.005, 0, y, z + dz);
      cyl(g, anodized(), 0.0068, 0.012, 0, y + 0.021, z, 14);
      cyl(g, anodized(), 0.0068, 0.012, 0.021, y, z, 14, 'x');
      glass(0xffd9a8, 0.0158, 0, 0, y, z - 0.021, true);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0011, 10, 8), glow);
      dot.position.set(0, y, z - 0.09);
      g.add(dot);
      sightY = y;
    }
  }
  return { group: g, muzzle: new THREE.Vector3(0, boreY, muzzleZ), sightY, sightZ, length };
}
