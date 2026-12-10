import * as THREE from 'three';
import type { StaticBuilder } from './builder';
import { canvasTexture, flat } from '../render/materials';

/*
 * Architectural detailing for building(): profiled cornices and string courses, window units (frame, sill, surround,
 * lintel, blinds), quoins, pilaster caps, entrance lamps and gable-roof trim.
 *
 * Everything here keeps to the flicker rules of the building code: no two faces that look the same way share a plane.
 * Parts that meet a wall are sunk 1–2 cm into it, parts that meet each other either stop against one another or
 * differ in depth by at least 5 mm.
 */

/** How a facade is dressed. classic: moulded surrounds and hoods; brick: stone sills, lintels with keystones and
 * quoins; modern: slim metal sills; industrial: concrete lintels; plain: frames and glass only (ship, huts). */
export type FacadeKind = 'classic' | 'brick' | 'modern' | 'industrial' | 'plain';

const Y = new THREE.Vector3(0, 1, 0);

/**
 * A moulding along the outer face of a wall, from A to B (the outer face line, corner to corner). `prof` lists
 * (out, up) points from the bottom at the wall round to the top at the wall; the segment back along the wall is
 * not built. Ends are mitred at 45° (outer corners of a rectangle), so four runs close round a building.
 * The outward side is to the right of A→B seen from above with north up (the winding building() uses).
 */
export function profileRun(sb: StaticBuilder, mat: THREE.Material, prof: [number, number][], ax: number, az: number, bx: number, bz: number,
  y0: number, shadow = true, texSize = 1) {
  const len = Math.hypot(bx - ax, bz - az);
  const dx = (bx - ax) / len, dz = (bz - az) / len;
  const ox = dz, oz = -dx;
  const pos: number[] = [], uv: number[] = [];
  const P = (s: number, o: number, y: number) => new THREE.Vector3(ax + dx * s + ox * o, y0 + y, az + dz * s + oz * o);
  let arc = 0;
  for (let i = 0; i < prof.length - 1; i++) {
    const [o0, y1] = prof[i], [o1, y2] = prof[i + 1];
    const seg = Math.hypot(o1 - o0, y2 - y1);
    if (seg < 1e-5) continue;
    const a = P(-o0, o0, y1), b = P(len + o0, o0, y1), c = P(len + o1, o1, y2), d = P(-o1, o1, y2);
    // outward normal of this facet: profile points run anticlockwise in (out, up)
    const n = new THREE.Vector3(ox * (y2 - y1), 0, oz * (y2 - y1)).addScaledVector(Y, -(o1 - o0));
    const flip = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).dot(n) < 0;
    const tri = (p: THREE.Vector3[], t: number[][]) => {
      const order = flip ? [0, 2, 1] : [0, 1, 2];
      for (const k of order) { pos.push(p[k].x, p[k].y, p[k].z); uv.push(t[k][0], t[k][1]); }
    };
    const v0 = arc / texSize, v1 = (arc + seg) / texSize;
    const u = (s: number) => s / texSize;
    tri([a, b, c], [[u(-o0), v0], [u(len + o0), v0], [u(len + o1), v1]]);
    tri([a, c, d], [[u(-o0), v0], [u(len + o1), v1], [u(-o1), v1]]);
    arc += seg;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  sb.add(g, mat, false, shadow);
}

/**
 * Cornice profiles; `at` is the profile's foot relative to the wall top. classic: a moulded cornice round the roof
 * slab. fascia: metal cladding over the top of the parapet (its back runs 4 cm in, into the parapet, which stands
 * 3 cm behind the wall face), under the coping.
 */
export const CORNICE: Record<'classic' | 'fascia', { at: number; prof: [number, number][] }> = {
  classic: { at: -0.12, prof: [[0, 0], [0.05, 0], [0.05, 0.06], [0.09, 0.1], [0.09, 0.16], [0.14, 0.2], [0.14, 0.24], [0.28, 0.3], [0.28, 0.38], [0.32, 0.38], [0.32, 0.45], [0, 0.45]] },
  fascia: { at: 0.76, prof: [[-0.04, 0], [0.05, 0], [0.05, 0.03], [0.06, 0.04], [0.06, 0.33], [-0.04, 0.33]] },
};
/** String course between floors: 20 cm, its top on the floor line. */
export const BAND_PROFILE: [number, number][] = [[0, 0], [0.05, 0], [0.07, 0.03], [0.07, 0.15], [0.09, 0.17], [0.09, 0.2], [0, 0.2]];

// ---------------------------------------------------------------- materials
let BLINDS: THREE.MeshStandardMaterial | undefined;
/** 2×2 atlas: venetian blind, roller blind, navy curtains, cream curtains (curtains leave the middle open). */
function blindsMaterial() {
  if (BLINDS) return BLINDS;
  const tex = canvasTexture(512, (c, s) => {
    const T = s / 2;
    c.clearRect(0, 0, s, s);
    // venetian (top-left): off-white slats with a shadow under each
    for (let y = 0; y < T; y += 6) {
      const g = c.createLinearGradient(0, y, 0, y + 6);
      g.addColorStop(0, '#f1efe8'); g.addColorStop(0.65, '#d9d6cc'); g.addColorStop(1, '#8f8c84');
      c.fillStyle = g; c.fillRect(0, y, T, 6);
    }
    c.fillStyle = 'rgba(120,116,108,0.5)'; for (const x of [T * 0.25, T * 0.75]) c.fillRect(x, 0, 2, T); // ladder cords
    // roller (top-right): woven beige fabric
    c.fillStyle = '#cfc4ae'; c.fillRect(T, 0, T, T);
    for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? '255,250,240' : '90,80,64'},0.08)`; c.fillRect(T + Math.random() * T, Math.random() * T, 1, 2 + Math.random() * 5); }
    const shade = c.createLinearGradient(T, 0, s, 0);
    shade.addColorStop(0, 'rgba(0,0,0,0.12)'); shade.addColorStop(0.5, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.12)');
    c.fillStyle = shade; c.fillRect(T, 0, T, T);
    // curtains (bottom row): two folded drapes, open in the middle
    const drapes = (x0: number, base: [number, number, number]) => {
      for (const [a, b] of [[0, 0.3], [0.7, 1]]) {
        for (let x = a * T; x < b * T; x++) {
          const k = 0.72 + 0.28 * Math.sin((x / T) * Math.PI * 18) ** 2;
          c.fillStyle = `rgb(${base.map((v) => Math.round(v * k)).join(',')})`;
          c.fillRect(x0 + x, T, 1, T);
        }
      }
      c.fillStyle = `rgb(${base.map((v) => Math.round(v * 0.6)).join(',')})`; c.fillRect(x0, T, T, 10); // valance
    };
    drapes(0, [52, 66, 104]);
    drapes(T, [214, 204, 182]);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  BLINDS = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 });
  BLINDS.name = 'blinds';
  return BLINDS;
}

const metalSill = () => flat(0x6d7277, 0.45, 0.7);
const frameDark = () => flat(0x2c3034, 0.5, 0.4);
let LAMP: THREE.MeshStandardMaterial | undefined;
const lampLens = () => (LAMP ??= new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffe2b0, emissiveIntensity: 1.8, roughness: 0.3 }));

/** Deterministic 0..1 from a position (window variety without an rng, so builds stay stable). */
export const hash3 = (x: number, y: number, z: number) => {
  const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

// ---------------------------------------------------------------- window unit
export interface WindowCtx {
  sb: StaticBuilder; kind: FacadeKind;
  frame: THREE.Material; accent: THREE.Material; glass: THREE.Material;
  /** wall start, direction, outward normal and box rotation for this side */
  dx: number; dz: number; ox: number; oz: number; rot: number;
  t: number; floorH: number;
}

/**
 * One window: frame at the glass line (sunk 2 cm into the reveals), glazing bars, glass, an inside board, the
 * exterior sill and, by facade kind, a moulded surround with a hood, a stone lintel with a keystone or a plain
 * lintel, and a blind or curtains behind the glass.
 */
export function windowUnit(c: WindowCtx, cx: number, cz: number, y: number, w: number, bottom: number, top: number) {
  const { sb, kind, dx, dz, ox, oz, rot, t } = c;
  const h = top - bottom;
  // local frame: s along the wall, o outward from the wall centre line, v up from the floor
  const at = (s: number, o: number, v: number) => ({ x: cx + dx * s + ox * o, y: y + v, z: cz + dz * s + oz * o });
  const box = (mat: THREE.Material, s0: number, s1: number, o0: number, o1: number, v0: number, v1: number, shadow = false) =>
    sb.box(mat, s1 - s0, v1 - v0, o1 - o0, at((s0 + s1) / 2, (o0 + o1) / 2, (v0 + v1) / 2), rot, 1, false, shadow);
  const half = w / 2, face = t / 2;
  const frame = kind === 'industrial' || kind === 'modern' ? frameDark() : c.frame;

  // frame: head proud of the jambs by 5 mm, bottom rail 5 mm behind them, so no two front faces share a plane
  box(frame, -half - 0.02, half + 0.02, -0.05, 0.05, top - 0.07, top + 0.02);
  for (const sgn of [-1, 1]) box(frame, sgn < 0 ? -half - 0.02 : half - 0.07, sgn < 0 ? -half + 0.07 : half + 0.02, -0.045, 0.045, bottom + 0.02, top - 0.03);
  box(frame, -half + 0.03, half - 0.03, -0.04, 0.04, bottom + 0.025, bottom + 0.08); // its underside clear of the jambs'
  const panes = Math.max(1, Math.round(w / 1.6));
  if (w > 1.2) for (let k = 1; k <= panes; k++) {
    const s = -half + (w * k) / (panes + 1);
    box(frame, s - 0.025, s + 0.025, -0.03, 0.03, bottom + 0.06, top - 0.05);
  }
  // transom 4 mm shallower than the bars it crosses
  if (h > 1.2) box(frame, -half + 0.05, half - 0.05, -0.026, 0.026, h * 0.62 + bottom - 0.025, h * 0.62 + bottom + 0.025);
  box(c.glass, -half + 0.05, half - 0.05, -0.01, 0.01, bottom + 0.06, top - 0.05);

  // inside board and outside sill
  box(c.frame, -half - 0.05, half + 0.05, -face - 0.04, -0.02, bottom - 0.02, bottom + 0.03);
  if (kind === 'modern' || kind === 'industrial' || kind === 'plain') {
    box(metalSill(), -half - 0.06, half + 0.06, -0.03, face + 0.07, bottom - 0.03, bottom + 0.025, kind !== 'plain');
  } else {
    box(c.accent, -half - 0.14, half + 0.14, -0.03, face + 0.14, bottom - 0.07, bottom + 0.04, true);
  }

  // dressing above and around
  if (kind === 'classic') {
    const fo0 = face - 0.01, fo1 = face + 0.035;
    for (const sgn of [-1, 1]) box(c.frame, sgn < 0 ? -half - 0.12 : half - 0.02, sgn < 0 ? -half + 0.02 : half + 0.12, fo0, fo1, bottom + 0.04, top - 0.02, true);
    box(c.frame, -half - 0.12, half + 0.12, fo0, fo1, top - 0.02, top + 0.12, true);
    if (top + 0.25 < c.floorH - 0.22) {
      box(c.frame, -half - 0.2, half + 0.2, fo0, face + 0.09, top + 0.12, top + 0.2, true);
      box(c.frame, -half - 0.17, half + 0.17, fo0, face + 0.065, top + 0.2, top + 0.24, true);
    }
  } else if (kind === 'brick') {
    box(c.accent, -half - 0.16, half + 0.16, face - 0.02, face + 0.02, top - 0.01, top + 0.22, true);
    box(c.accent, -0.11, 0.11, face - 0.02, face + 0.045, top - 0.04, top + 0.27, true); // keystone
  } else if (kind === 'industrial') {
    box(c.accent, -half - 0.2, half + 0.2, face - 0.02, face + 0.03, top - 0.01, top + 0.2, true);
  }

  // blinds and curtains: a few windows are left bare
  if (kind === 'plain') return;
  const r = hash3(cx, y + bottom, cz);
  const bare = kind === 'industrial' ? 0.6 : 0.2;
  if (r < bare) return;
  const v = Math.min(3, Math.floor(((r - bare) / (1 - bare)) * 4));
  const mat = blindsMaterial();
  const bw = w - 0.16, bo = -0.06;
  const full = v >= 2; // curtains hang the full height
  const drop = full ? h - 0.12 : Math.min(h - 0.15, (0.18 + hash3(cz, cx, y) * 0.62) * h);
  const bt = top - 0.07, bb = bt - drop;
  const g = new THREE.PlaneGeometry(bw, drop);
  const tile = [[0, 0.5], [0.5, 0.5], [0, 0], [0.5, 0]][v];
  const vSpan = full ? 0.5 : Math.min(0.5, (drop / 1.1) * 0.5);
  const uva = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uva.count; i++) uva.setXY(i, tile[0] + uva.getX(i) * 0.5, tile[1] + 0.5 - vSpan + uva.getY(i) * vSpan);
  // PlaneGeometry faces +z; box rotations put local +z inward, so turn it to face out
  g.rotateY(Math.PI);
  const p = at(0, bo, (bt + bb) / 2);
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition(p.x, p.y, p.z));
  sb.add(g, mat, false, false);
  if (!full) box(frame, -bw / 2, bw / 2, bo - 0.015, bo + 0.015, bb - 0.025, bb + 0.005); // bottom rail
}

// ---------------------------------------------------------------- quoins, pilaster caps, lamps
/**
 * Alternating long and short stone blocks up each corner (outer corner point cx,cz; ax,az / bx,bz point along the two
 * faces away from the corner). The block on face A runs through the corner; the one on face B stops against it.
 */
export function quoins(sb: StaticBuilder, mat: THREE.Material, cx: number, cz: number, ax: number, az: number, bx: number, bz: number, y0: number, y1: number) {
  const p = 0.035, e = 0.02, bh = 0.3, gap = 0.04;
  let k = 0;
  for (let y = y0; y + bh <= y1; y += bh + gap, k++) {
    const la = k % 2 ? 0.34 : 0.62, lb = k % 2 ? 0.62 : 0.34;
    // face A's block: from p round the corner to la along A, from p proud of face A to e inside it (outward from
    // face A is -B); face B's block: the same depth along -A, stopping against A's block
    const blockA = boxFromSpans(cx, cz, ax, az, -p, la, bx, bz, -p, e);
    const blockB = boxFromSpans(cx, cz, ax, az, -p, e, bx, bz, e, lb);
    for (const q of [blockA, blockB]) sb.box(mat, q.w, bh, q.d, { x: q.x, y: y + bh / 2, z: q.z }, 0, 1, false, true);
  }
}
/** Axis-aligned box spanning s∈[s0,s1] along (ax,az) and r∈[r0,r1] along (bx,bz) from the corner (both axis-aligned). */
function boxFromSpans(cx: number, cz: number, ax: number, az: number, s0: number, s1: number, bx: number, bz: number, r0: number, r1: number) {
  const xs = [cx + ax * s0 + bx * r0, cx + ax * s1 + bx * r1], zs = [cz + az * s0 + bz * r0, cz + az * s1 + bz * r1];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
}

/** A wall lamp: dark housing with a glowing lens, on the outer face at (x,z) facing out. */
export function wallLamp(sb: StaticBuilder, x: number, y: number, z: number, ox: number, oz: number, rot: number) {
  const housing = frameDark();
  sb.box(housing, 0.16, 0.3, 0.16, { x: x + ox * 0.07, y, z: z + oz * 0.07 }, rot, 1, false, false);
  sb.box(lampLens(), 0.11, 0.2, 0.03, { x: x + ox * 0.155, y: y - 0.01, z: z + oz * 0.155 }, rot, 1, false, false);
  sb.box(housing, 0.2, 0.04, 0.2, { x: x + ox * 0.09, y: y + 0.17, z: z + oz * 0.09 }, rot, 1, false, false); // cap
}

export { blindsMaterial, frameDark, metalSill };
