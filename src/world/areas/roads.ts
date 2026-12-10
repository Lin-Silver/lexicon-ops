import * as THREE from 'three';
import type { Ctx } from '../ctx';
import { ROADS, type Road, type Rect } from '../layout';
import { worldBox } from '../builder';
import { roadLine, crosswalk, streetLight, stain, bollard } from '../kit';
import { manhole } from '../props';

const ROAD_Y = 0.03; // asphalt top
const WALK_Y = 0.16; // sidewalk top
const WALK_W = 2.6;

const isEW = (r: Road) => r.z0 === r.z1;

/** Splits [a,b] by removing the given intervals. */
function subtract(a: number, b: number, holes: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let c = a;
  for (const [h0, h1] of holes.sort((p, q) => p[0] - q[0])) {
    if (h1 <= c || h0 >= b) continue;
    if (h0 > c) out.push([c, h0]);
    c = Math.max(c, h1);
  }
  if (c < b) out.push([c, b]);
  return out;
}

/** Asphalt network with curbs, sidewalks, lane markings, crossings, street lights and manholes. */
export function buildRoads(ctx: Ctx) {
  const { sb, M } = ctx;
  for (const r of ROADS) {
    const ew = isEW(r);
    const a = ew ? Math.min(r.x0, r.x1) : Math.min(r.z0, r.z1);
    const b = ew ? Math.max(r.x0, r.x1) : Math.max(r.z0, r.z1);
    const c = ew ? r.z0 : r.x0;
    // crossings with perpendicular roads
    const crossings: { at: number; w: number; walk: boolean; lo: number; hi: number }[] = [];
    for (const o of ROADS) {
      if (o === r || isEW(o) === ew) continue;
      const oc = isEW(o) ? o.z0 : o.x0;
      const oa = isEW(o) ? Math.min(o.x0, o.x1) : Math.min(o.z0, o.z1);
      const ob = isEW(o) ? Math.max(o.x0, o.x1) : Math.max(o.z0, o.z1);
      if (oc < a - 0.1 || oc > b + 0.1 || c < oa - r.w || c > ob + r.w) continue;
      crossings.push({ at: oc, w: o.w, walk: !!o.walk, lo: oa, hi: ob });
    }
    // asphalt (skip the parts owned by an E–W road at crossings to avoid overlap)
    const holes: [number, number][] = ew ? [] : crossings.map((k) => [k.at - k.w / 2, k.at + k.w / 2]);
    for (const [s0, s1] of subtract(a, b, holes)) {
      const len = s1 - s0, mid = (s0 + s1) / 2;
      sb.box(M.road, ew ? len : r.w, 0.2, ew ? r.w : len, { x: ew ? mid : c, y: ROAD_Y - 0.1, z: ew ? c : mid }, 0, 5, true, false);
    }
    // edge lines (not through intersections); the centre line also stops short of the zebra crossings, whose bars
    // span the lanes (2.2 m beyond the crossing road, 3 m long)
    const p = (t: number, off: number): [number, number] => (ew ? [t, c + off] : [c + off, t]);
    for (const [s0, s1] of subtract(a, b, crossings.map((k) => [k.at - k.w / 2 - 1.5, k.at + k.w / 2 + 1.5]))) {
      for (const s of [-1, 1]) roadLine(sb, ...p(s0, s * (r.w / 2 - 0.35)), ...p(s1, s * (r.w / 2 - 0.35)), ROAD_Y + 0.006, 0.12, 0xeeeeea);
    }
    for (const [s0, s1] of subtract(a, b, crossings.map((k) => [k.at - k.w / 2 - 3.9, k.at + k.w / 2 + 3.9]))) {
      roadLine(sb, ...p(s0, 0), ...p(s1, 0), ROAD_Y + 0.006, 0.14, 0xf2c94a, 3, 3);
    }
    // zebra crossings beside each intersection
    for (const k of crossings) for (const s of [-1, 1]) {
      const at = k.at + s * (k.w / 2 + 2.2);
      if (at < a + 2 || at > b - 2) continue;
      if (ew) crosswalk(sb, at, c, ROAD_Y + 0.007, Math.PI / 2, r.w);
      else crosswalk(sb, c, at, ROAD_Y + 0.007, 0, r.w);
    }
    // sidewalks with curbs — a side only breaks where the crossing road actually continues on that side
    if (r.walk) {
      for (const s of [-1, 1]) {
        const off = s * (r.w / 2 + WALK_W / 2);
        const sideHoles: [number, number][] = [];
        for (const k of crossings) {
          const reaches = c + off > k.lo - 0.5 && c + off < k.hi + 0.5;
          if (!reaches) continue;
          sideHoles.push([k.at - k.w / 2 - (k.walk ? WALK_W : 0), k.at + k.w / 2 + (k.walk ? WALK_W : 0)]);
          if (k.walk && ew) for (const e of [-1, 1]) {
            // corner square shared by both sidewalks (only where this road goes on: past its end the crossing
            // road's own sidewalk already paves it)
            const cx = k.at + e * (k.w / 2 + WALK_W / 2);
            if (cx < a || cx > b) continue;
            sb.box(M.sidewalk, WALK_W, 0.24, WALK_W, { x: ew ? cx : c + off, y: WALK_Y - 0.12, z: ew ? c + off : cx }, 0, 2.5, true, false);
          }
        }
        for (const [s0, s1] of subtract(a, b, sideHoles)) {
          const len = s1 - s0, mid = (s0 + s1) / 2;
          sb.box(M.sidewalk, ew ? len : WALK_W, 0.24, ew ? WALK_W : len, { x: ew ? mid : c + off, y: WALK_Y - 0.12, z: ew ? c + off : mid }, 0, 2.5, true, false);
          // the curb stands 2 cm proud of the sidewalk's edge and ends, so no face of it lies in a sidewalk face
          const coff = s * (r.w / 2 + 0.09);
          sb.box(M.curb, ew ? len + 0.02 : 0.22, 0.26, ew ? 0.22 : len + 0.02, { x: ew ? mid : c + coff, y: WALK_Y - 0.11, z: ew ? c + coff : mid }, 0, 1, false, false);
          // street lights every 28 m, alternating sides
          for (let t = s0 + 8 + (s > 0 ? 14 : 0); t < s1 - 4; t += 28) {
            const lo = s * (r.w / 2 + 0.6);
            const [x, z] = ew ? [t, c + lo] : [c + lo, t];
            streetLight(sb, x, WALK_Y, z, ew ? (s > 0 ? Math.PI / 2 : -Math.PI / 2) : (s > 0 ? Math.PI : 0));
          }
        }
      }
    }
    // manholes and stains
    for (let t = a + 12; t < b - 6; t += 22 + ctx.rng() * 14) {
      if (crossings.some((k) => Math.abs(k.at - t) < k.w)) continue;
      const off = (ctx.rng() < 0.5 ? -1 : 1) * r.w * 0.22;
      const [x, z] = ew ? [t, c + off] : [c + off, t];
      manhole(sb, x, ROAD_Y, z);
      if (ctx.rng() < 0.6) stain(sb, x + (ctx.rng() - 0.5) * 6, ROAD_Y + 0.004, z + (ctx.rng() - 0.5) * 6, 1.5 + ctx.rng() * 3, ctx.rng() * 6);
    }
  }
  // gate bollards on the north road
  for (const x of [15, 25]) bollard(sb, x, ROAD_Y, -150);
}

/** Road footprints including their sidewalks (x0, z0, x1, z1). */
const ROAD_RECTS: Rect[] = ROADS.map((r) => {
  const half = r.w / 2 + (r.walk ? WALK_W : 0);
  return [Math.min(r.x0, r.x1) - (isEW(r) ? 0 : half), Math.min(r.z0, r.z1) - (isEW(r) ? half : 0), Math.max(r.x0, r.x1) + (isEW(r) ? 0 : half), Math.max(r.z0, r.z1) + (isEW(r) ? half : 0)];
});

/** The parts of rectangle `a` outside every rectangle in `holes`. */
function subtractRects(a: Rect, holes: Rect[]): Rect[] {
  let parts: Rect[] = [a];
  for (const [h0, h1, h2, h3] of holes) {
    const next: Rect[] = [];
    for (const p of parts) {
      const [x0, z0, x1, z1] = p;
      if (h2 <= x0 || h0 >= x1 || h3 <= z0 || h1 >= z1) { next.push(p); continue; }
      if (h0 > x0) next.push([x0, z0, h0, z1]);
      if (h2 < x1) next.push([h2, z0, x1, z1]);
      const cx0 = Math.max(x0, h0), cx1 = Math.min(x1, h2);
      if (h1 > z0) next.push([cx0, z0, cx1, h1]);
      if (h3 < z1) next.push([cx0, h3, cx1, z1]);
    }
    parts = next.filter(([x0, z0, x1, z1]) => x1 - x0 > 0.01 && z1 - z0 > 0.01);
  }
  return parts;
}

/**
 * Flat paved area (plaza, parking, apron). It leaves out the roads with their sidewalks and the `cut` rectangles:
 * two flat surfaces a few centimetres apart in the same place flicker against each other in the distance.
 * The top is mapped in world space, so the pieces around a road join without a texture seam.
 */
export function pave(ctx: Ctx, mat: THREE.Material, x0: number, z0: number, x1: number, z1: number, y = 0.06, tex = 3, cut: Rect[] = []) {
  for (const [a0, b0, a1, b1] of subtractRects([x0, z0, x1, z1], [...ROAD_RECTS, ...cut])) {
    const g = worldBox(a1 - a0, 0.24, b1 - b0, tex);
    g.translate((a0 + a1) / 2, y - 0.12, (b0 + b1) / 2);
    const pos = g.getAttribute('position'), nrm = g.getAttribute('normal'), uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) if (nrm.getY(i) > 0.5) uv.setXY(i, pos.getX(i) / tex, -pos.getZ(i) / tex);
    ctx.sb.add(g, mat, true, false);
  }
}

export { ROAD_Y, WALK_Y };
