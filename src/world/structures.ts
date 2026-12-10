import * as THREE from 'three';
import { StaticBuilder, wall, type Opening } from './builder';
import { flat } from '../render/materials';
import { sign } from './kit';
import type { SignStyle } from './signs';
import { profileRun, CORNICE, BAND_PROFILE, windowUnit, quoins, wallLamp, frameDark, metalSill, type FacadeKind, type WindowCtx } from './facade';

export type Side = 'n' | 's' | 'e' | 'w';

export const GLASS = new THREE.MeshPhysicalMaterial({ color: 0x8fa6b4, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.3, envMapIntensity: 1.8, depthWrite: false });
/** Ceiling light fixture positions collected while building (used by the interior light pool). */
export const LIGHT_POINTS: THREE.Vector3[] = [];

const PANEL = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff4e0, emissiveIntensity: 1.6, roughness: 0.4 });
const LAMP_LENS = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffe9c4, emissiveIntensity: 1.4, roughness: 0.3 });

export interface DoorSpec {
  side: Side; at: number; w?: number; h?: number; floor?: number; canopy?: boolean; steps?: boolean;
  /** name board standing on the canopy's front edge */
  sign?: { text: string; style: SignStyle; w: number; h: number };
}
export interface Partition { x0: number; z0: number; x1: number; z1: number; doors?: number[]; floor?: number }
export interface BuildingStyle {
  plinth?: THREE.Material; // darker band at the foot of the walls
  band?: THREE.Material; // string course between floors and under the parapet
  pilasters?: number; // spacing of vertical pilasters (0 = none)
  coping?: THREE.Material; // parapet cap
  ceiling?: THREE.Material;
  lights?: boolean; // emissive ceiling panels
  gable?: { axis: 'x' | 'z'; mat: THREE.Material; pitch: number };
  downpipes?: boolean;
  windowW?: number;
  /** how windows and walls are dressed (default 'modern') */
  facade?: FacadeKind;
  /** stone for sills, lintels and quoins (default: plinth, else trim) */
  accent?: THREE.Material;
  /** moulding at the roof line of a flat roof */
  cornice?: 'classic' | 'fascia';
  /** stone blocks up the corners (not with pilasters) */
  quoins?: boolean;
}
export interface BuildingSpec {
  x0: number; z0: number; x1: number; z1: number; // footprint (x0<x1, z0<z1); north = -z
  floors: number; floorH: number; base?: number;
  ext: THREE.Material; int: THREE.Material; floor: THREE.Material; roof: THREE.Material; trim?: THREE.Material;
  doors: DoorSpec[];
  partitions?: Partition[];
  windowEvery?: number; // 0 = none
  windowSill?: number; windowTop?: number;
  stair?: { x0: number; x1: number; z0: number; z1: number }; // stair footprint; rises from z1 (bottom) toward z0
  thick?: number;
  noRoof?: boolean;
  style?: BuildingStyle;
  /** extra wall openings (e.g. shopfront glazing) per side */
  glazing?: { side: Side; at: number; w: number; bottom: number; top: number; floor?: number }[];
  /** stretches of wall kept free of windows (e.g. behind a sign), measured like door `at` */
  blank?: { side: Side; from: number; to: number; floor?: number }[];
}

/** Multi-storey building with openings, frames, glass, architectural detailing, partitions and stairs. */
export function building(sb: StaticBuilder, b: BuildingSpec) {
  const t = b.thick ?? 0.3;
  const base = b.base ?? 0;
  const H = b.floorH;
  const st = b.style ?? {};
  const sides: Record<Side, [number, number, number, number]> = {
    n: [b.x0, b.z0, b.x1, b.z0], s: [b.x1, b.z1, b.x0, b.z1], e: [b.x1, b.z0, b.x1, b.z1], w: [b.x0, b.z1, b.x0, b.z0],
  };
  const top = base + b.floors * H;
  const kind: FacadeKind = st.facade ?? 'modern';
  const accent = st.accent ?? st.plinth ?? b.trim ?? b.ext;
  const cornice = !st.gable && !b.noRoof ? st.cornice : undefined;
  /** the outer face of a side, corner to corner (for mouldings that mitre round the building) */
  const outerLine = (side: Side): [number, number, number, number] => {
    const [x0, z0, x1, z1] = sides[side];
    const len = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / len, dz = (z1 - z0) / len, ox = dz, oz = -dx, e = t / 2;
    return [x0 - dx * e + ox * e, z0 - dz * e + oz * e, x1 + dx * e + ox * e, z1 + dz * e + oz * e];
  };
  for (let f = 0; f < b.floors; f++) {
    const y = base + f * H;
    for (const side of ['n', 's', 'e', 'w'] as Side[]) {
      const [x0, z0, x1, z1] = sides[side];
      const len = Math.hypot(x1 - x0, z1 - z0);
      const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
      const rot = -Math.atan2(dz, dx);
      const out = { x: dz, z: -dx }; // outward normal for this winding
      const ops: Opening[] = [];
      const doorOps: Opening[] = [];
      for (const d of b.doors.filter((d) => d.side === side && (d.floor ?? 0) === f)) {
        // door `at` is measured from west (n/s sides) or north (e/w sides); walls for s and w run reversed
        const at = side === 's' || side === 'w' ? len - d.at : d.at;
        const o = { at, width: d.w ?? 1.4, bottom: -1, top: d.h ?? 2.4 };
        ops.push(o); doorOps.push(o);
        const cx = x0 + dx * at, cz = z0 + dz * at;
        if (d.canopy) {
          // slim slab with a dark fascia, steel posts and two downlights in the soffit
          const depth = 2.6, cw = o.width + 2.4, cy = y + o.top + 0.55;
          sb.box(b.trim ?? b.roof, cw, 0.16, depth, { x: cx + out.x * depth / 2, y: cy, z: cz + out.z * depth / 2 }, rot, 2, false);
          sb.box(frameDark(), cw + 0.04, 0.32, 0.06, { x: cx + out.x * (depth + 0.01), y: cy - 0.02, z: cz + out.z * (depth + 0.01) }, rot, 1, false);
          for (const s of [-1, 1]) {
            const px = cx + out.x * (depth - 0.2) + dx * s * (cw / 2 - 0.2), pz = cz + out.z * (depth - 0.2) + dz * s * (cw / 2 - 0.2);
            const g = new THREE.CylinderGeometry(0.075, 0.075, o.top + 0.5, 14); g.translate(px, y + (o.top + 0.5) / 2, pz);
            sb.add(g, frameDark(), true);
            const lx = cx + out.x * (depth * 0.55) + dx * s * (o.width / 2 + 0.3), lz = cz + out.z * (depth * 0.55) + dz * s * (o.width / 2 + 0.3);
            sb.box(frameDark(), 0.3, 0.03, 0.3, { x: lx, y: cy - 0.095, z: lz }, rot, 1, false, false);
            sb.box(LAMP_LENS, 0.22, 0.02, 0.22, { x: lx, y: cy - 0.115, z: lz }, rot, 1, false, false);
          }
          if (d.sign) {
            // board front 1 cm before the fascia's, its foot 2.5 cm behind the fascia's top edge
            const k = depth + 0.05, sy = cy + 0.14 + (d.sign.h + 0.1) / 2 - 0.025;
            sign(sb, d.sign.text, d.sign.style, cx + out.x * k, sy, cz + out.z * k, rot + Math.PI, d.sign.w, d.sign.h);
          }
        } else if (f === 0 && kind !== 'plain') {
          // a wall lamp over every other ground-floor door, clear of the floor band
          const ly = Math.min(y + o.top + 0.32, y + H - 0.45);
          wallLamp(sb, cx + out.x * t / 2, ly, cz + out.z * t / 2, out.x, out.z, rot);
        }
        if (d.steps && f === 0) {
          for (let k = 0; k < 2; k++) sb.box(b.style?.plinth ?? b.floor, o.width + 2.2 - k * 0.6, 0.1 + k * 0.08, 1.6 - k * 0.6, { x: cx + out.x * (0.8 - k * 0.3), y: y + 0.05 + k * 0.04, z: cz + out.z * (0.8 - k * 0.3) }, rot, 1.5);
        }
      }
      for (const gz of (b.glazing ?? []).filter((g) => g.side === side && (g.floor ?? 0) === f)) {
        const at = side === 's' || side === 'w' ? len - gz.at : gz.at;
        ops.push({ at, width: gz.w, bottom: gz.bottom, top: gz.top });
      }
      const every = b.windowEvery ?? 4.5;
      const ww = st.windowW ?? 1.5;
      if (every > 0) {
        const blanks = (b.blank ?? []).filter((k) => k.side === side && (k.floor ?? f) === f)
          .map((k) => (side === 's' || side === 'w' ? [len - k.to, len - k.from] : [k.from, k.to]));
        for (let a = every * 0.75; a < len - 1.2; a += every) {
          if (ops.some((o) => Math.abs(o.at - a) < o.width / 2 + ww / 2 + 0.4)) continue;
          if (blanks.some(([p, q]) => a + ww / 2 > p && a - ww / 2 < q)) continue;
          ops.push({ at: a, width: ww, bottom: b.windowSill ?? 1.0, top: b.windowTop ?? 2.3 });
        }
      }
      // North and south walls run through the corners and east and west walls stop against them. Two walls that both
      // filled a corner would lay their faces in the same plane there, and the corner would flicker.
      const ns = side === 'n' || side === 's';
      const ex = ns ? t / 2 : -t / 2;
      wall(sb, b.ext, x0 - dx * ex, z0 - dz * ex, x1 + dx * ex, z1 + dz * ex, y, H, t, ops.map((o) => ({ ...o, at: o.at + ex })));
      const trim = b.trim;
      if (trim) {
        const wc: WindowCtx = { sb, kind, frame: trim, accent, glass: GLASS, dx, dz, ox: out.x, oz: out.z, rot, t, floorH: H };
        for (const o of ops) {
          const cx = x0 + dx * o.at, cz = z0 + dz * o.at;
          if (o.bottom > 0) {
            windowUnit(wc, cx, cz, y, o.width, o.bottom, o.top);
          } else {
            // door frame, 1 cm proud of the wall's reveal so their faces never share a plane
            sb.box(trim, o.width + 0.2, 0.12, t + 0.08, { x: cx, y: y + o.top + 0.05, z: cz }, rot, 1, false);
            for (const sx of [-1, 1]) sb.box(trim, 0.1, o.top - 0.01, t + 0.08, { x: cx + dx * sx * (o.width / 2 + 0.04), y: y + (o.top - 0.01) / 2, z: cz + dz * sx * (o.width / 2 + 0.04) }, rot, 1, false);
          }
        }
      }
      // facade detailing
      // corners as for the walls: north and south pieces turn them, east and west pieces stop against those
      if (f === 0 && st.plinth) {
        const pe = ns ? t / 2 + 0.06 : -(t / 2 + 0.06);
        for (const [a, c] of splitAround(-pe, len + pe, doorOps.map((o) => ({ a: o.at - o.width / 2 - 0.1, b: o.at + o.width / 2 + 0.1 })))) {
          const m = (a + c) / 2;
          sb.box(st.plinth, c - a, 0.55, t + 0.12, { x: x0 + dx * m, y: y + 0.27, z: z0 + dz * m }, rot, 1.5, false);
        }
      }
      // band and pilasters stand on the outer face only: inside, their tops would lie in the upper floor's surface
      const lastUnderCornice = cornice === 'classic' && f === b.floors - 1; // the classic cornice takes the top band's place
      if (st.band && !lastUnderCornice) {
        // a moulded string course with its top on the floor line, mitred round the corners
        const [ax, az, bx, bz] = outerLine(side);
        profileRun(sb, st.band, BAND_PROFILE, ax, az, bx, bz, y + H - 0.2, true, 2);
      }
      if (st.pilasters) {
        const off = t / 2 + 0.025, ph = H - (st.band || lastUnderCornice ? 0.01 : 0); // under a band the top hides inside it
        const capTop = lastUnderCornice ? H - 0.13 : st.band ? H - 0.21 : H - 0.05;
        const pm = st.band ?? b.ext;
        for (let a = 0; a <= len + 0.01; a += st.pilasters) {
          if (ops.some((o) => Math.abs(o.at - a) < o.width / 2 + 0.35)) continue;
          const px = x0 + dx * a, pz = z0 + dz * a;
          sb.box(pm, 0.4, ph, 0.09, { x: px + out.x * off, y: y + ph / 2, z: pz + out.z * off }, rot, 2, false);
          // capital under the band or cornice, base on the plinth or the band below (both 1 cm clear of them); at a
          // corner both sides stand a pilaster, but only the north or south one carries the capital and base, or the
          // two would lay their outer faces in the same planes
          if (!ns && (a < 0.01 || a > len - 0.01)) continue;
          sb.box(pm, 0.52, 0.12, 0.13, { x: px + out.x * (t / 2 + 0.045), y: y + capTop - 0.06, z: pz + out.z * (t / 2 + 0.045) }, rot, 1, false, false);
          sb.box(pm, 0.46, 0.05, 0.11, { x: px + out.x * (t / 2 + 0.035), y: y + capTop - 0.145, z: pz + out.z * (t / 2 + 0.035) }, rot, 1, false, false);
          const by = f === 0 && st.plinth ? 0.56 : 0.01;
          sb.box(pm, 0.5, 0.2, 0.12, { x: px + out.x * (t / 2 + 0.04), y: y + by + 0.1, z: pz + out.z * (t / 2 + 0.04) }, rot, 1, false, false);
        }
      }
      // stone quoins up the corner where this side starts (each corner is started by exactly one side)
      if (st.quoins && !st.pilasters) {
        const q0 = y + (f === 0 && st.plinth ? 0.6 : 0.04);
        const q1 = y + H - (lastUnderCornice ? 0.16 : st.band ? 0.24 : 0.04);
        const [ax, az] = outerLine(side);
        quoins(sb, accent, ax, az, dx, dz, -out.x, -out.z, q0, q1);
      }
    }
    // floor slab (with stair hole on upper floors)
    const slabY = y + (f === 0 ? 0.07 : 0);
    const slabT = f === 0 ? 0.14 : 0.3;
    const rects: [number, number, number, number][] = [];
    if (f > 0 && b.stair) {
      const s = b.stair;
      rects.push([b.x0, b.z0, b.x1, s.z0], [b.x0, s.z1, b.x1, b.z1], [b.x0, s.z0, s.x0, s.z1], [s.x1, s.z0, b.x1, s.z1]);
    } else rects.push([b.x0, b.z0, b.x1, b.z1]);
    for (const [ax, az, bx, bz] of rects) {
      if (bx - ax < 0.01 || bz - az < 0.01) continue;
      sb.box(b.floor, bx - ax, slabT, bz - az, { x: (ax + bx) / 2, y: slabY - (f === 0 ? 0 : slabT / 2), z: (az + bz) / 2 }, 0, 2.5);
      if (f > 0 && st.ceiling) sb.box(st.ceiling, bx - ax, 0.02, bz - az, { x: (ax + bx) / 2, y: y - slabT - 0.01, z: (az + bz) / 2 }, 0, 3, false, false);
    }
    // partitions
    for (const p of (b.partitions ?? []).filter((p) => (p.floor ?? 0) === f)) {
      const len = Math.hypot(p.x1 - p.x0, p.z1 - p.z0);
      wall(sb, b.int, p.x0, p.z0, p.x1, p.z1, y + (f === 0 ? 0.14 : 0), H - 0.3, 0.16,
        (p.doors ?? []).map((at) => ({ at: Math.min(len - 0.7, at), width: 1.15, bottom: -1, top: 2.25 })), 2.5);
      if (b.trim) {
        const dx = (p.x1 - p.x0) / len, dz = (p.z1 - p.z0) / len, rot = -Math.atan2(dz, dx);
        for (const at0 of p.doors ?? []) {
          const at = Math.min(len - 0.7, at0);
          const cx = p.x0 + dx * at, cz = p.z0 + dz * at, yb = y + (f === 0 ? 0.14 : 0);
          sb.box(b.trim, 1.35, 0.1, 0.22, { x: cx, y: yb + 2.29, z: cz }, rot, 1, false); // 1 cm below the opening's head
          for (const sx of [-1, 1]) sb.box(b.trim, 0.08, 2.24, 0.22, { x: cx + dx * sx * 0.62, y: yb + 1.12, z: cz + dz * sx * 0.62 }, rot, 1, false);
        }
      }
    }
    // ceiling light panels
    if (st.lights) {
      const ceil = y + H - (f === b.floors - 1 ? 0.02 : 0.32);
      for (let x = b.x0 + 2.5; x < b.x1 - 1.5; x += 5) for (let z = b.z0 + 2.5; z < b.z1 - 1.5; z += 5) {
        if (b.stair && x > b.stair.x0 - 1 && x < b.stair.x1 + 1 && z > b.stair.z0 - 1 && z < b.stair.z1 + 1) continue;
        sb.box(PANEL, 1.2, 0.04, 0.3, { x, y: ceil - 0.03, z }, 0, 1, false, false);
        LIGHT_POINTS.push(new THREE.Vector3(x, ceil - 0.7, z));
      }
    }
  }
  // stairs between floors
  if (b.stair && b.floors > 1) {
    for (let f = 0; f < b.floors - 1; f++) {
      stairs(sb, b.floor, b.stair.x0 + 0.1, b.stair.x1 - 0.1, b.stair.z1 - 0.2, b.stair.z0 + 0.02, base + f * H + 0.14, base + (f + 1) * H);
      // stair-well railing on the upper floor
      const rail = flat(0x3c3f42, 0.5, 0.7);
      const ry = base + (f + 1) * H;
      sb.box(rail, 0.05, 1.0, b.stair.z1 - b.stair.z0 - 0.6, { x: b.stair.x1, y: ry + 0.5, z: (b.stair.z0 + b.stair.z1) / 2 + 0.3 }, 0, 1, true);
    }
  }
  if (!b.noRoof) {
    if (st.gable) {
      gableRoof(sb, b, st.gable.axis, st.gable.mat, st.gable.pitch, top, t);
    } else {
      // the slab starts at the wall tops (below them its edge would share the walls' outer faces)
      sb.box(b.roof, b.x1 - b.x0 + t, 0.35, b.z1 - b.z0 + t, { x: (b.x0 + b.x1) / 2, y: top + 0.175, z: (b.z0 + b.z1) / 2 }, 0, 3);
      if (cornice) {
        const c = CORNICE[cornice];
        for (const side of ['n', 's', 'e', 'w'] as Side[]) {
          const [ax, az, bx, bz] = outerLine(side);
          profileRun(sb, st.coping ?? b.trim ?? b.ext, c.prof, ax, az, bx, bz, top + c.at, true, 2);
        }
      }
      const p = 0.75, pt = 0.24;
      for (const [side, [x0, z0, x1, z1]] of Object.entries(sides)) {
        const len = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / len, dz = (z1 - z0) / len;
        const ns = side === 'n' || side === 's', e = ns ? pt / 2 : -pt / 2; // corners as for the walls
        wall(sb, b.ext, x0 - dx * e, z0 - dz * e, x1 + dx * e, z1 + dz * e, top + 0.35, p, pt, [], 2.5);
        if (st.coping) {
          // over a fascia the coping is wider, so it still overhangs the cladding
          const cw = pt + (cornice === 'fascia' ? 0.26 : 0.12);
          sb.box(st.coping, len + (ns ? cw : -cw), 0.08, cw, { x: (x0 + x1) / 2, y: top + 0.35 + p + 0.04, z: (z0 + z1) / 2 }, -Math.atan2(dz, dx), 1, false);
        }
      }
    }
    if (st.downpipes) {
      const pipe = flat(0x7c8186, 0.5, 0.6);
      const eave = st.gable ? gableEave(b, st.gable.axis, st.gable.pitch, top) : null;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = sx < 0 ? b.x0 - t / 2 - 0.08 : b.x1 + t / 2 + 0.08, z = sz < 0 ? b.z0 - t / 2 - 0.08 : b.z1 + t / 2 + 0.08;
        // under a gable the pipe stops below the gutter and a short swan neck runs out to it
        const yTop = eave ? eave.y - 0.2 : top;
        const g = new THREE.CylinderGeometry(0.06, 0.06, yTop - base, 10); g.translate(x, base + (yTop - base) / 2, z);
        sb.add(g, pipe, false);
        const shoe = new THREE.CylinderGeometry(0.075, 0.075, 0.12, 10); shoe.translate(x, base + 0.2, z);
        sb.add(shoe, pipe, false, false);
        for (let yy = base + 1.2; yy < yTop - 0.3; yy += 1.6) {
          const clip = new THREE.CylinderGeometry(0.072, 0.072, 0.05, 10); clip.translate(x, yy, z);
          sb.add(clip, pipe, false, false);
        }
        if (eave) {
          const across = eave.axis === 'x' ? sz : sx; // the eave this corner sits under
          // eave.out is measured from the ridge line; the pipe stands 8 cm off the wall face
          const halfSpan = (eave.axis === 'x' ? b.z1 - b.z0 : b.x1 - b.x0) / 2;
          const reach = eave.out + 0.09 - (halfSpan + t / 2 + 0.08);
          const neck = new THREE.CylinderGeometry(0.05, 0.05, reach + 0.05, 8);
          neck.rotateX(Math.PI / 2);
          if (eave.axis === 'z') neck.rotateY(Math.PI / 2);
          const mx = eave.axis === 'z' ? x + across * reach / 2 : x, mz = eave.axis === 'x' ? z + across * reach / 2 : z;
          neck.translate(mx, eave.y - 0.18, mz);
          sb.add(neck, pipe, false, false);
        }
      }
    }
  }
}

function splitAround(from: number, to: number, holes: { a: number; b: number }[]): [number, number][] {
  const out: [number, number][] = [];
  let c = from;
  for (const h of [...holes].sort((p, q) => p.a - q.a)) { if (h.a > c) out.push([c, h.a]); c = Math.max(c, h.b); }
  if (c < to) out.push([c, to]);
  return out;
}

/** Pitched roof with gable end walls. */
function gableRoof(sb: StaticBuilder, b: BuildingSpec, axis: 'x' | 'z', mat: THREE.Material, pitch: number, top: number, t: number) {
  const over = 0.5;
  const spanW = axis === 'x' ? b.z1 - b.z0 : b.x1 - b.x0; // across the ridge
  const spanL = axis === 'x' ? b.x1 - b.x0 : b.z1 - b.z0; // along the ridge
  const rise = (spanW / 2) * Math.tan(pitch);
  const slope = Math.hypot(spanW / 2 + over, rise + over * Math.tan(pitch));
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
  for (const s of [-1, 1]) {
    // one side 2 cm longer: the two slopes cross at the ridge, and equal ends would share a face there
    const g = new THREE.BoxGeometry(spanL + over * 2 + (s > 0 ? 0.02 : 0), 0.18, slope);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (spanL + 1) / 2.5, uv.getY(i) * slope / 2.5);
    g.rotateX(s * pitch);
    g.translate(0, top + rise / 2, s * (spanW / 4 - over / 2 + 0.05));
    if (axis === 'z') g.rotateY(Math.PI / 2);
    g.translate(cx, 0, cz);
    sb.add(g, mat, true);
  }
  // gable triangles
  for (const s of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(-spanW / 2 - t / 2, 0); shape.lineTo(spanW / 2 + t / 2, 0); shape.lineTo(0, rise); shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2.5, uv.getY(i) / 2.5);
    g.translate(0, 0, -t / 2);
    if (axis === 'x') g.rotateY(Math.PI / 2);
    const off = s * (spanL / 2);
    g.translate(axis === 'x' ? cx + off : cx, top, axis === 'x' ? cz : cz + off);
    sb.add(g, b.ext, true);
  }
  // fascia and gutter along both eaves, barge boards up the gable ends, a ridge cap along the top
  const trimMat = b.trim ?? frameDark();
  const e = gableEave(b, axis, pitch, top);
  const L = spanL + over * 2;
  const along = (len: number, h: number, d: number, acrossPos: number, y: number, mat: THREE.Material, shadow = false) => {
    const g = new THREE.BoxGeometry(axis === 'x' ? len : d, h, axis === 'x' ? d : len);
    g.translate(axis === 'x' ? cx : cx + acrossPos, y, axis === 'x' ? cz + acrossPos : cz);
    sb.add(g, mat, false, shadow);
  };
  for (const s of [-1, 1]) {
    along(L + 0.06, 0.26, 0.04, s * (e.out - 0.01), e.y - 0.03, trimMat, true);
    const gutter = new THREE.CylinderGeometry(0.075, 0.06, L + 0.04, 10);
    gutter.rotateZ(Math.PI / 2);
    if (axis === 'z') gutter.rotateY(Math.PI / 2);
    gutter.translate(axis === 'x' ? cx : cx + s * (e.out + 0.09), e.y - 0.16, axis === 'x' ? cz + s * (e.out + 0.09) : cz);
    sb.add(gutter, metalSill(), false, false);
    // barge boards: follow each slope at both gable ends, sunk 1 cm into the slab ends
    for (const end of [-1, 1]) {
      const bb = new THREE.BoxGeometry(0.05, 0.26, slope + 0.04);
      bb.rotateX(s * pitch);
      bb.translate(end * (L / 2 + 0.015), top + rise / 2 - 0.02, s * (spanW / 4 - over / 2 + 0.05));
      if (axis === 'z') bb.rotateY(Math.PI / 2);
      bb.translate(cx, 0, cz);
      sb.add(bb, trimMat, false, false);
    }
  }
  // ridge cap runs 2 cm past the barge boards' outer faces (L/2 + 0.04), so its ends share no plane with them
  const ridge = new THREE.BoxGeometry(L + 0.12, 0.2, 0.2);
  ridge.rotateX(Math.PI / 4);
  if (axis === 'z') ridge.rotateY(Math.PI / 2);
  ridge.translate(cx, e.ridge - 0.04, cz);
  sb.add(ridge, mat, false, false);
  // ceiling slab under the roof: it starts at the wall tops and its ends stop 2 cm inside the gables, so none of its
  // faces lies in a wall or gable face
  const inset = 0.04;
  sb.box(b.roof, b.x1 - b.x0 + t - (axis === 'x' ? inset : 0), 0.25, b.z1 - b.z0 + t - (axis === 'z' ? inset : 0), { x: cx, y: top + 0.125, z: cz }, 0, 3);
}

/** Where a gable roof's eave edge is: `out` from the ridge line across the roof, at height `y`; and the ridge top. */
function gableEave(b: BuildingSpec, axis: 'x' | 'z', pitch: number, top: number) {
  const over = 0.5;
  const spanW = axis === 'x' ? b.z1 - b.z0 : b.x1 - b.x0;
  const rise = (spanW / 2) * Math.tan(pitch);
  const slope = Math.hypot(spanW / 2 + over, rise + over * Math.tan(pitch));
  const c = spanW / 4 - over / 2 + 0.05; // slab centre across the roof
  const out = c + (slope / 2) * Math.cos(pitch);
  const y = top + rise / 2 - (slope / 2) * Math.sin(pitch);
  // top surface of a slab where it reaches the ridge line
  const u = -(c + 0.09 * Math.sin(pitch)) / Math.cos(pitch);
  const ridge = top + rise / 2 + 0.09 * Math.cos(pitch) - Math.sin(pitch) * u;
  return { axis, out, y, ridge };
}

/** Visual steps plus a smooth invisible ramp collider. Rises from (zStart, y0) to (zEnd, y1). */
export function stairs(sb: StaticBuilder, mat: THREE.Material, x0: number, x1: number, zStart: number, zEnd: number, y0: number, y1: number, thin = false) {
  const run = Math.abs(zEnd - zStart);
  const rise = y1 - y0;
  const n = Math.max(2, Math.round(rise / 0.18));
  const dir = Math.sign(zEnd - zStart);
  const w = x1 - x0;
  for (let i = 0; i < n; i++) {
    const h = ((i + 1) * rise) / n;
    const zc = zStart + dir * ((i + 0.5) * run) / n;
    if (thin) sb.box(mat, w, 0.05, run / n + 0.02, { x: (x0 + x1) / 2, y: y0 + h - 0.025, z: zc }, 0, 1, false);
    else sb.box(mat, w, h, run / n + 0.01, { x: (x0 + x1) / 2, y: y0 + h / 2, z: zc }, 0, 1.5, false);
  }
  if (thin) {
    // side stringers
    const len0 = Math.hypot(run, rise), a0 = Math.atan2(rise, run);
    for (const sx of [x0, x1]) {
      const g = new THREE.BoxGeometry(0.06, 0.25, len0);
      g.applyMatrix4(new THREE.Matrix4().makeRotationX(dir > 0 ? -a0 : a0).setPosition(sx, y0 + rise / 2, (zStart + zEnd) / 2));
      sb.add(g, mat, false);
    }
  }
  const len = Math.hypot(run, rise);
  const ang = Math.atan2(rise, run);
  const m = new THREE.Matrix4().makeRotationX(dir > 0 ? -ang : ang);
  m.setPosition((x0 + x1) / 2, y0 + rise / 2 + 0.02, (zStart + zEnd) / 2);
  sb.colliderBox(w, 0.05, len, m);
}
