import * as THREE from 'three';
import type { Ctx } from '../ctx';
import { building, stairs } from '../structures';
import { pave } from './roads';
import { SPORTS_FIELD } from '../layout';
import { container, straddleCarrier, truck, forklift, pallet, mooringBollard, sign, roadLine, strut, railing, KM } from '../kit';
import { canvasTexture, flat } from '../../render/materials';
import { pick } from '../../core/rng';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const zone = (ctx: Ctx, id: string, name: string, cx: number, cz: number, radius: number, guards: number, pts: [number, number, number?][]) =>
  ctx.zones.push({ id, name, center: new THREE.Vector3(cx, 0, cz), radius, guards, points: pts.map(([x, z, y]) => new THREE.Vector3(x, y ?? 0.15, z)) });

const QUAY_Y = 0.3;
/** aircraft warning lamps on the cranes */
const RED_LAMP = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2a1a, emissiveIntensity: 2.5, roughness: 0.4 });

/** Industrial pallet racking (3 bays × 4 levels) with loaded pallets. */
function racking(ctx: Ctx, x: number, z: number, len: number) {
  const { sb, M } = ctx;
  const upright = KM.galv(), beam = M.redPaint;
  for (let k = 0; k <= 3; k++) for (const dz of [-0.55, 0.55]) sb.box(KM.frame(), 0.1, 6.2, 0.1, { x: x - len / 2 + (k * len) / 3, y: 3.1, z: z + dz }, 0, 1);
  for (const y of [0.15, 1.7, 3.25, 4.8]) {
    for (const dz of [-0.55, 0.55]) sb.box(beam, len, 0.12, 0.08, { x, y, z: z + dz }, 0, 1, false);
    if (y > 0.2) for (let k = 0; k < 3; k++) if (ctx.rng() < 0.8) pallet(sb, ctx.rng, x - len / 2 + len / 6 + (k * len) / 3, y + 0.06, z, 0, ctx.rng() < 0.85);
  }
  void upright;
  sb.colliderBox(len, 6.2, 1.2, new THREE.Matrix4().setPosition(x, 3.1, z));
}

function warehouse(ctx: Ctx, cz: number, name: string, id: string, flip: number) {
  const { sb, M } = ctx;
  const x0 = -24, x1 = 24, z0 = cz - 12, z1 = cz + 12, H = 9;
  pave(ctx, M.yard, -32, cz - 19, 32, cz + 19, 0.05, 4, [SPORTS_FIELD]); // stops at the running track beside warehouse B
  const front = flip > 0 ? 's' : 'n';
  building(sb, {
    x0, z0, x1, z1, floors: 1, floorH: H, ext: M.corrugated, int: M.corrugated, floor: M.slab, roof: M.rustSheet, trim: M.darkTrim,
    doors: [{ side: 'e', at: 12, w: 6, h: 5.2 }, { side: 'w', at: 12, w: 6, h: 5.2 }, { side: front, at: 14, w: 1.4 }, { side: front, at: 34, w: 6, h: 5.2 }],
    partitions: [{ x0: 16, z0: flip > 0 ? z1 - 7 : z0, x1: 16, z1: flip > 0 ? z1 : z0 + 7, doors: [3] }, { x0: 16, z0: flip > 0 ? z1 - 7 : z0 + 7, x1, z1: flip > 0 ? z1 - 7 : z0 + 7, doors: [] }],
    windowEvery: 6, windowSill: 6.2, windowTop: 7.6, thick: 0.25, blank: [{ side: front, from: 12.6, to: 23.4 }], // behind the name sign
    style: { plinth: M.roughConcrete, gable: { axis: 'x', mat: M.rustSheet, pitch: 0.12 }, lights: true, facade: 'industrial' },
  });
  // half-open roller shutters and painted name
  for (const sx of [x0, x1]) sb.box(M.shutter, 0.15, 2.4, 6, { x: sx, y: 5.2 + 1.2 - 0.1, z: cz }, 0, 3, false);
  const fz = flip > 0 ? z1 + 0.14 : z0 - 0.14;
  sb.box(M.shutter, 6, 2.0, 0.15, { x: x0 + 34, y: 5.2 + 1.0, z: flip > 0 ? z1 : z0 }, 0, 3, false);
  sign(sb, name.toUpperCase(), { bg: '#1f3f6b', fg: '#ffffff', sub: 'LEXICON LOGISTICS' }, -6, 7.0, fz, flip > 0 ? 0 : Math.PI, 9, 1.8);
  // loading dock along the front with bumpers
  const dz = flip > 0 ? z1 + 2 : z0 - 2;
  sb.box(M.roughConcrete, 14, 1.2, 4, { x: -14, y: 0.6, z: dz }, 0, 2);
  for (const x of [-19.5, -15.5]) {
    sb.box(KM.black(), 0.5, 0.4, 0.25, { x, y: 0.9, z: dz + flip * 2.1 }, 0, 1, false);
    ctx.prop('rollershutter_door', x, flip > 0 ? z1 + 0.131 : z0 - 0.131, flip > 0 ? 0 : Math.PI, 1.2, 1.0, false); // back 5 mm off the wall face (slats used to cut through it)
  }
  stairs(sb, M.roughConcrete, -21.8, -20.8, dz + flip * 4.6, dz + flip * 2.1, 0.05, 1.2);
  // interior: racking rows, overhead crane, lamps, forklift, floor markings
  for (let i = 0; i < 3; i++) racking(ctx, -14 + i * 9, cz - 6.5 * flip, 7.2);
  for (let i = 0; i < 2; i++) racking(ctx, -14 + i * 9, cz + 1.5 * flip, 7.2);
  ctx.prop('overhead_crane', -2, cz, 0, 7.6, 1.0, false);
  for (let x = -18; x <= 18; x += 9) ctx.prop('hanging_industrial_lamp', x, cz + 4 * flip, 0, H - 1.5, 0.9, false);
  forklift(sb, 6, 0.14, cz + 5 * flip, flip > 0 ? Math.PI / 2 : -Math.PI / 2);
  for (const zz of [cz - 2.5 * flip, cz + 4.2 * flip]) roadLine(sb, x0 + 1, zz, 15, zz, 0.15, 0.1, 0xf2c94a);
  for (let i = 0; i < 6; i++) pallet(sb, ctx.rng, -20 + ctx.rng() * 34, cz + (flip > 0 ? 9.5 : -9.5), 0.14, ctx.rng() * 0.3, ctx.rng() < 0.7);
  ctx.lootAt('crate', name, -18, cz + 4.5 * flip, 0.3, 0.14);
  ctx.lootAt('crate', name, 2, cz - 2 * flip, 1.2, 0.14);
  ctx.lootAt('toolbox', name, 12, cz - 9.5 * flip, 0, 0.14);
  ctx.lootAt('weaponcrate', name, -5, cz + 7 * flip, 0, 0.14);
  // dock office (partitioned corner)
  ctx.lootAt('computer', name, 20, flip > 0 ? z1 - 3.5 : z0 + 3.5, Math.PI / 2, 0.14);
  ctx.lootAt(flip > 0 ? 'medbox' : 'filing', name, 22.6, flip > 0 ? z1 - 1.2 : z0 + 1.2, 0, 0.14);
  // exterior clutter
  forklift(sb, 28, 0.05, cz - 4 * flip, 0.3);
  for (let i = 0; i < 5; i++) pallet(sb, ctx.rng, 27 + (i % 2) * 1.5, cz + 4 + Math.floor(i / 2) * 1.4, 0.05, 0, ctx.rng() < 0.5);
  truck(sb, ctx.rng, 14, 0.05, cz + flip * 16.5, flip > 0 ? 0 : Math.PI, true, (x, y, z, r) => container(sb, pick(ctx.rng, M.containers), M.planks, x, y, z, r, { brand: Math.floor(ctx.rng() * 8) }));
  zone(ctx, id, name, 0, cz, 28, 2, [[-18, cz], [0, cz], [18, cz], [-28, cz - 14 * flip], [28, cz + 14 * flip], [0, cz + 16 * flip]]);
}

// ------------------------------------------------------------------ container yard
function containerYard(ctx: Ctx) {
  const { sb, M } = ctx;
  pave(ctx, M.yard, 34, -122, 104, 122, 0.05, 5);
  const cols = [44, 56, 68, 80, 92];
  let open = 0;
  for (const cx of cols) {
    for (let z = -116; z <= 116; z += 2.75) {
      const r = ctx.rng();
      if (Math.abs(z) < 9 || Math.abs(z % 40) < 3 || r < 0.08) continue;
      const stack = r < 0.35 ? 1 : r < 0.75 ? 2 : r < 0.95 ? 3 : 4;
      for (let s = 0; s < stack; s++) {
        const isOpen = s === 0 && open < 14 && ctx.rng() < 0.09;
        const doorEnd = ctx.rng() < 0.5 ? 1 : -1;
        container(sb, pick(ctx.rng, M.containers), M.planks, cx + (ctx.rng() - 0.5) * 0.2, 0.07 + s * 2.6, z, 0, { open: isOpen, brand: ctx.rng() < 0.75 ? Math.floor(ctx.rng() * 8) : undefined, doorEnd: doorEnd as 1 | -1, reefer: cx === 92 && ctx.rng() < 0.5 });
        if (isOpen) { open++; ctx.lootAt(ctx.rng() < 0.25 ? 'weaponcrate' : 'crate', 'Container Yard', cx - doorEnd * 1.2, z, 0, 0.2); } // on the container floor (base 0.07 + 0.13)
      }
    }
    // painted bay markings
    roadLine(sb, cx - 3.4, -118, cx - 3.4, 118, 0.06, 0.1, 0xf2c94a);
    roadLine(sb, cx + 3.4, -118, cx + 3.4, 118, 0.06, 0.1, 0xf2c94a);
  }
  // reefer power towers in the east column
  for (let z = -100; z <= 100; z += 40) {
    sb.box(KM.galv(), 0.4, 6, 0.4, { x: 98.5, y: 3, z }, 0, 1);
    sb.box(KM.white(), 0.8, 1.2, 0.5, { x: 98.5, y: 2.2, z }, 0, 1, false);
  }
  straddleCarrier(sb, 62, 0.07, -38, 0);
  straddleCarrier(sb, 86, 0.07, 46, 0);
  straddleCarrier(sb, 50, 0.07, 90, 0);
  // high-mast lights
  for (const [x, z] of [[38, -80], [38, 0], [38, 80], [101, -60], [101, 30], [101, 100]] as const) {
    const g = new THREE.CylinderGeometry(0.22, 0.38, 24, 10); g.translate(x, 12, z); sb.add(g, KM.galv(), true);
    const ring = new THREE.TorusGeometry(1.2, 0.12, 6, 16); ring.rotateX(Math.PI / 2); ring.translate(x, 24, z); sb.add(ring, KM.frame(), false);
    for (let k = 0; k < 6; k++) sb.box(KM.lampGlow(), 0.5, 0.3, 0.2, { x: x + Math.cos(k) * 1.2, y: 23.8, z: z + Math.sin(k) * 1.2 }, -k, 1, false);
  }
  truck(sb, ctx.rng, 74, 0.07, -6, 0, true, (x, y, z, r) => container(sb, pick(ctx.rng, M.containers), M.planks, x, y, z, r, { brand: 2 }));
  truck(sb, ctx.rng, 40, 0.07, 5.5, Math.PI, true);
  zone(ctx, 'yard', 'Container Yard', 68, 0, 60, 4, [[50, -100], [62, -60], [74, -20], [86, 20], [50, 60], [62, 100], [98, -96], [98, 96], [40, 0], [100, 0], [50, -20], [86, -80]]);
}

// ------------------------------------------------------------------ quay, rail, cranes
/**
 * Ship-to-shore container crane: four tapered legs on gantry bogies, braced portal frames, two Warren-truss boom
 * girders with catwalks, a trolley with hoist ropes and spreader, the operator cab, the machinery house with its
 * platform, and the A-frame with fore- and backstays.
 */
function stsCrane(ctx: Ctx, cz: number) {
  const { sb, M } = ctx;
  const blue = M.bluePaint, white = M.white, Y0 = QUAY_Y;
  const rail = KM.frame(), dark = KM.black(), steel = KM.galv();
  const warn = flat(0xe0aa1a, 0.45, 0.3);
  const LX = [124, 138], DZ = [-8, 8];
  // legs: a 1.5 m box tapering to 1.2 m, a yellow-and-black foot band, and a bogie with eight wheels under each
  for (const lx of LX) for (const dz of DZ) {
    const z = cz + dz;
    sb.box(blue, 1.5, 14, 1.5, { x: lx, y: Y0 + 1.2 + 7, z }, 0, 2);
    sb.box(blue, 1.25, 15.2, 1.25, { x: lx, y: Y0 + 15.2 + 7.6, z }, 0, 2);
    for (let k = 0; k < 4; k++) sb.box(k % 2 ? dark : warn, 1.53, 0.4, 1.53, { x: lx, y: Y0 + 1.4 + k * 0.4, z }, 0, 1, false, false);
    sb.box(blue, 2.4, 0.7, 4.2, { x: lx, y: Y0 + 1.05, z }, 0, 1); // equaliser beam (solid: nobody crawls under it)
    for (const wz of [-1.5, -0.5, 0.5, 1.5]) for (const wx of [-0.55, 0.55]) {
      const wh = new THREE.CylinderGeometry(0.38, 0.38, 0.25, 16); wh.rotateZ(Math.PI / 2);
      wh.translate(lx + wx, Y0 + 0.38, z + wz);
      sb.add(wh, dark, false);
    }
  }
  // portal frames: a beam between the land and water legs at the top, ties between each pair along the quay with
  // X-bracing above head height, knee braces under the top beams
  for (const dz of DZ) {
    sb.box(blue, LX[1] - LX[0] + 1.4, 1.8, 1.3, { x: (LX[0] + LX[1]) / 2, y: Y0 + 29.3, z: cz + dz }, 0, 2, false);
    for (const [lx, s] of [[LX[0], 1], [LX[1], -1]] as const) strut(sb, blue, lx + s * 0.6, Y0 + 24, cz + dz, lx + s * 4.2, Y0 + 28.5, cz + dz, 0.55);
  }
  for (const lx of LX) {
    for (const y of [Y0 + 12, Y0 + 28]) sb.box(blue, 1.1, 1.4, 16.2, { x: lx, y, z: cz }, 0, 2, false);
    strut(sb, blue, lx, Y0 + 12.6, cz - 7.4, lx, Y0 + 27.4, cz + 7.4, 0.45);
    strut(sb, blue, lx, Y0 + 12.6, cz + 7.4, lx, Y0 + 27.4, cz - 7.4, 0.45);
  }
  // boom: two Warren-truss girders (chords, verticals, alternating diagonals) from the backreach to the tip
  const bx0 = 104, bx1 = 196, top = Y0 + 33.2, bot = Y0 + 30.4;
  for (const dz of DZ) {
    const z = cz + dz;
    sb.box(white, bx1 - bx0, 0.6, 0.7, { x: (bx0 + bx1) / 2, y: top, z }, 0, 2, false);
    sb.box(white, bx1 - bx0, 0.7, 0.8, { x: (bx0 + bx1) / 2, y: bot, z }, 0, 2, false);
    for (let x = bx0 + 0.5, i = 0; x <= bx1 - 0.5; x += 4, i++) {
      sb.box(white, 0.28, top - bot - 0.6, 0.28, { x, y: (top + bot) / 2, z }, 0, 1, false, false);
      if (x + 4 <= bx1) strut(sb, white, x, i % 2 ? top - 0.3 : bot + 0.3, z, x + 4, i % 2 ? bot + 0.3 : top - 0.3, z, 0.24, false);
    }
    // catwalk on the outside of each girder: grating, brackets, railing
    const side = dz > 0 ? 1 : -1, wz = z + side * 1.05;
    sb.box(M.grate, bx1 - bx0 - 2, 0.06, 0.9, { x: (bx0 + bx1) / 2, y: bot - 0.32, z: wz }, 0, 1, false, false);
    for (let x = bx0 + 2; x < bx1 - 1; x += 6) sb.box(rail, 0.12, 0.12, 1.1, { x, y: bot - 0.42, z: z + side * 0.95 }, 0, 1, false, false);
    railing(sb, rail, bx0 + 1, wz + side * 0.42, bx1 - 1, wz + side * 0.42, bot - 0.29);
    // warning lamp at the boom tip
    sb.box(dark, 0.3, 0.2, 0.3, { x: bx1 - 0.3, y: top + 0.4, z }, 0, 1, false, false);
    sb.box(RED_LAMP, 0.22, 0.22, 0.22, { x: bx1 - 0.3, y: top + 0.61, z }, 0, 1, false, false);
  }
  // cross girders between the two booms (top and bottom), trolley rails on the bottom chords
  // (ends sunk into the chords; one extra cross girder carries the cab)
  for (const x of [143, ...Array.from({ length: 12 }, (_, i) => bx0 + 2 + i * 8)]) sb.box(white, 0.45, 0.45, 15.6, { x, y: bot - 0.1, z: cz }, 0, 1, false, false);
  for (let x = bx0 + 6; x < bx1; x += 8) sb.box(white, 0.35, 0.35, 15.6, { x, y: top, z: cz }, 0, 1, false, false);
  for (const dz of [-7.75, 7.75]) sb.box(steel, bx1 - bx0 - 4, 0.15, 0.15, { x: (bx0 + bx1) / 2, y: bot + 0.415, z: cz + dz }, 0, 1, false, false);
  // trolley, hoist ropes and spreader
  const tx = 150;
  sb.box(white, 4.4, 1.4, 14.6, { x: tx, y: bot + 1.2, z: cz }, 0, 1, false);
  sb.box(dark, 4.6, 0.25, 14.8, { x: tx, y: bot + 1.95, z: cz }, 0, 1, false, false);
  for (const wz of [-7.75, 7.75]) for (const wx of [-1.6, 1.6]) {
    const wh = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 12); wh.rotateX(Math.PI / 2); wh.translate(tx + wx, bot + 0.79, cz + wz);
    sb.add(wh, dark, false, false);
  }
  sb.box(dark, 6.4, 0.5, 2.6, { x: tx, y: Y0 + 18, z: cz }, 0, 1, false); // spreader
  sb.box(warn, 6.0, 0.18, 2.2, { x: tx, y: Y0 + 18.33, z: cz }, 0, 1, false, false);
  for (const ex of [-3.1, 3.1]) for (const ez of [-1.2, 1.2]) sb.box(warn, 0.3, 0.6, 0.3, { x: tx + ex, y: Y0 + 17.55, z: cz + ez }, 0, 1, false, false); // twistlock guides
  for (const dx of [-2.2, 2.2]) for (const dz2 of [-0.9, 0.9]) {
    const c = new THREE.CylinderGeometry(0.035, 0.035, bot + 0.6 - Y0 - 18.3, 5); c.translate(tx + dx, (bot + 0.6 + Y0 + 18.3) / 2, cz + dz2);
    sb.add(c, dark, false, false);
  }
  // operator cab hung under the trolley line: framed glass on three sides and a glass floor panel
  const cx = 143, cy = Y0 + 28.2;
  sb.box(white, 3.2, 0.5, 3.2, { x: cx, y: cy + 1.35, z: cz }, 0, 1, false);
  sb.box(white, 3.2, 0.35, 3.2, { x: cx, y: cy - 1.32, z: cz }, 0, 1, false);
  sb.box(KM.glassDark(), 3.0, 2.3, 3.0, { x: cx, y: cy, z: cz }, 0, 1, false);
  for (const ex of [-1.55, 1.55]) for (const ez of [-1.55, 1.55]) sb.box(white, 0.12, 2.3, 0.12, { x: cx + ex, y: cy, z: cz + ez }, 0, 1, false, false);
  sb.box(white, 0.5, bot - 0.1 - (cy + 1.5), 0.5, { x: cx, y: (bot - 0.1 + cy + 1.5) / 2, z: cz }, 0, 1, false, false); // hanger up to its cross girder
  // machinery house on a gridded platform with railings, louvres and a door
  const mx = 127, my = Y0 + 34.5;
  sb.box(M.grate, 13, 0.12, 17.2, { x: mx, y: top + 0.36, z: cz }, 0, 2, false, false);
  sb.box(white, 9, 4, 8, { x: mx, y: my + 0.4, z: cz }, 0, 2, false);
  sb.box(white, 9.4, 0.25, 8.4, { x: mx, y: my + 2.52, z: cz }, 0, 1, false); // roof edge
  for (let k = 0; k < 3; k++) {
    const lz = cz - 2.6 + k * 2.6;
    for (let r = 0; r < 6; r++) sb.box(dark, 0.06, 0.08, 1.8, { x: mx - 4.53, y: my - 0.4 + r * 0.22, z: lz }, 0, 1, false, false);
  }
  sb.box(dark, 1.0, 2.1, 0.06, { x: mx + 2.8, y: top + 0.42 + 1.05, z: cz - 4.03 }, 0, 1, false, false); // door, standing on the platform
  for (const [x0, z0, x1, z1] of [[mx - 6.4, cz - 8.5, mx + 6.4, cz - 8.5], [mx - 6.4, cz + 8.5, mx + 6.4, cz + 8.5], [mx - 6.4, cz - 8.5, mx - 6.4, cz + 8.5]] as const) railing(sb, rail, x0, z0, x1, z1, top + 0.42);
  sign(sb, 'LEXICON PORT', { bg: '#ffffff', fg: '#1f3f6b' }, mx, my + 0.6, cz + 4.03, 0, 7, 1.4);
  // A-frame with a crosshead, sheaves and stays to the boom tip and the backreach
  const ay = Y0 + 50;
  for (const dz of DZ) {
    strut(sb, blue, 124.5, top + 0.4, cz + dz, 128.4, ay, cz + dz, 0.9);
    strut(sb, blue, 133.5, top + 0.4, cz + dz, 129.2, ay - 1.2, cz + dz, 0.75);
    for (const [ex, ey] of [[bx1 - 4, top + 0.2], [bx0 + 1, top + 0.2]]) strut(sb, rail, 128.6, ay - 0.4, cz + dz, ex, ey, cz + dz, 0.16, false);
  }
  sb.box(blue, 1.6, 1.4, 17.4, { x: 128.6, y: ay, z: cz }, 0, 2, false);
  for (const dz of [-3, 3]) { const sh = new THREE.CylinderGeometry(0.7, 0.7, 0.3, 18); sh.rotateX(Math.PI / 2); sh.translate(128.6, ay + 0.9, cz + dz); sb.add(sh, dark, false, false); }
  sb.box(RED_LAMP, 0.3, 0.3, 0.3, { x: 128.6, y: ay + 0.9, z: cz }, 0, 1, false, false);
}

function quay(ctx: Ctx) {
  const { sb, M } = ctx;
  sb.box(M.yard, 29.9, 4.4, 284, { x: 126.95, y: QUAY_Y - 2.2, z: 0 }, 0, 6); // ends at the quay wall, whose top it would share
  sb.box(M.concreteWall, 0.6, 4.4, 284, { x: 142.2, y: QUAY_Y - 2.2, z: 0 }, 0, 3);
  roadLine(sb, 141.4, -141, 141.4, 141, QUAY_Y + 0.006, 0.25, 0xf2c94a);
  for (let z = -136; z <= 136; z += 8) ctx.prop('old_tyre', 142.65, z, Math.PI / 2, -0.9, 1.25, false);
  for (let z = -132; z <= 132; z += 16) mooringBollard(sb, 140.6, QUAY_Y, z);
  for (let z = -120; z <= 120; z += 40) {
    for (let y = -3.2; y < QUAY_Y; y += 0.35) sb.box(KM.galv(), 0.6, 0.04, 0.04, { x: 142.6, y, z }, 0, 1, false); // ladder rungs
    for (const dz of [-0.3, 0.3]) sb.box(KM.galv(), 0.05, 3.6, 0.05, { x: 142.6, y: -1.5, z: z + dz }, 0, 1, false);
  }
  // rail sidings with sleepers and ballast
  for (const rx of [116, 121]) {
    sb.box(M.gravel, 3.2, 0.12, 280, { x: rx, y: QUAY_Y + 0.02, z: 0 }, 0, 2, false, false);
    const sleepers: THREE.BufferGeometry[] = [];
    for (let z = -139; z <= 139; z += 0.7) { const g = new THREE.BoxGeometry(2.6, 0.12, 0.24); g.translate(rx, QUAY_Y + 0.12, z); sleepers.push(g); }
    sb.add(mergeGeometries(sleepers)!, M.darkWood, false, false);
    for (const s of [-0.72, 0.72]) sb.box(KM.galv(), 0.08, 0.14, 280, { x: rx + s, y: QUAY_Y + 0.25, z: 0 }, 0, 1, false);
  }
  // freight wagons carrying containers
  for (const [rx, z0, n] of [[116, -120, 5], [121, 30, 4], [116, 70, 3]] as const) {
    for (let i = 0; i < n; i++) {
      const z = z0 + i * 14;
      sb.box(KM.frame(), 2.6, 0.4, 13, { x: rx, y: QUAY_Y + 1.0, z }, 0, 1, true);
      for (const dz of [-4.5, 4.5]) for (const s of [-0.72, 0.72]) {
        const w = new THREE.CylinderGeometry(0.42, 0.42, 0.14, 16); w.rotateZ(Math.PI / 2); w.translate(rx + s, QUAY_Y + 0.65, z + dz); sb.add(w, KM.black(), false);
      }
      container(sb, pick(ctx.rng, M.containers), M.planks, rx, QUAY_Y + 1.2, z - 3.1, Math.PI / 2, { brand: Math.floor(ctx.rng() * 8) });
      if (ctx.rng() < 0.7) container(sb, pick(ctx.rng, M.containers), M.planks, rx, QUAY_Y + 1.2, z + 3.1, Math.PI / 2, { brand: Math.floor(ctx.rng() * 8) });
    }
  }
  stsCrane(ctx, -92);
  stsCrane(ctx, -58);
  stsCrane(ctx, 58);
  for (let i = 0; i < 8; i++) ctx.prop(pick(ctx.rng, ['Barrel_01', 'barrel_03', 'wooden_crate_01', 'metal_jerrycan', 'propane_tank', 'small_lpg_tank']), 126 + ctx.rng() * 12, -130 + ctx.rng() * 260, ctx.rng() * 6, QUAY_Y);
  ctx.lootAt('crate', 'Quay', 132, -20, 0.5, QUAY_Y);
  ctx.lootAt('toolbox', 'Quay', 128, 74, 0, QUAY_Y);
  ctx.lootAt('crate', 'Quay', 136, 104, 0, QUAY_Y);
  zone(ctx, 'quay', 'Quay', 126, 0, 40, 2, [[126, -110, QUAY_Y], [130, -40, QUAY_Y], [130, 0, QUAY_Y], [126, 40, QUAY_Y], [130, 110, QUAY_Y], [138, 20, QUAY_Y]]);
}

// ------------------------------------------------------------------ docked container ship
function ship(ctx: Ctx) {
  const { sb, M } = ctx;
  const x0 = 146.5, x1 = 172.5, z0 = -130, z1 = -40, deck = 7.2;
  const cx = (x0 + x1) / 2, beam = x1 - x0;
  const outline = new THREE.Shape();
  outline.moveTo(-beam / 2, z1);
  outline.lineTo(beam / 2, z1);
  outline.lineTo(beam / 2, z0 + 22);
  outline.quadraticCurveTo(beam / 2, z0 + 4, 0, z0);
  outline.quadraticCurveTo(-beam / 2, z0 + 4, -beam / 2, z0 + 22);
  outline.closePath();
  const hull = (yb: number, yt: number, mat: THREE.Material) => {
    const g = new THREE.ExtrudeGeometry(outline, { depth: yt - yb, bevelEnabled: false, curveSegments: 16 });
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, uv.getY(i) / 4);
    g.rotateX(Math.PI / 2); // extrude goes along −y now; shape y → z
    g.translate(cx, yt, 0);
    sb.add(g, mat, true);
  };
  hull(-8, -0.5, M.hullRed);
  hull(-0.5, deck, M.hullBlue);
  sb.box(M.white, beam - 0.4, 0.4, 0.1, { x: cx, y: deck - 0.4, z: z1 + 0.06 }, 0, 1, false);
  // deck plate & bulwarks
  sb.box(M.paintedConcrete, beam - 0.6, 0.1, z1 - z0 - 6, { x: cx, y: deck + 0.05, z: (z0 + z1) / 2 + 3 }, 0, 4);
  // bulwarks (the port side has an opening where the gangway lands)
  const bz0 = z0 + 16, bz1 = z1;
  sb.box(M.hullBlue, 0.2, 1.1, bz1 - bz0, { x: cx + (beam / 2 - 0.1), y: deck + 0.55, z: (bz0 + bz1) / 2 }, 0, 2);
  for (const [a, c] of [[bz0, -79.6], [-74.6, bz1]]) sb.box(M.hullBlue, 0.2, 1.1, c - a, { x: cx - (beam / 2 - 0.1), y: deck + 0.55, z: (a + c) / 2 }, 0, 2);
  // name on the hull
  const nameTex = canvasTexture(1024, (c, s) => { c.clearRect(0, 0, s, s); c.fillStyle = '#ffffff'; c.font = `800 150px Bahnschrift, Arial`; c.textAlign = 'center'; c.fillText('MV  VOCABULARY', s / 2, s / 2); });
  const nameMat = new THREE.MeshStandardMaterial({ map: nameTex, transparent: true, alphaTest: 0.3, roughness: 0.6 });
  const nm = new THREE.PlaneGeometry(26, 26); nm.rotateY(-Math.PI / 2); nm.translate(x0 - 0.05, deck - 3.0, z0 + 40);
  sb.add(nm, nameMat, false, false);
  // container stacks on hatch covers (length along z)
  for (let bz = z0 + 18; bz < z1 - 21; bz += 6.6) {
    sb.box(M.darkSteel, beam - 5, 0.6, 6.3, { x: cx, y: deck + 0.4, z: bz }, 0, 2);
    for (let row = 0; row < 8; row++) {
      const x = x0 + 3 + row * 2.6;
      const tiers = 1 + Math.floor(ctx.rng() * 4);
      for (let t = 0; t < tiers; t++) {
        const isOpen = false;
        container(sb, pick(ctx.rng, M.containers), M.planks, x, deck + 0.7 + t * 2.6, bz, Math.PI / 2, { brand: Math.floor(ctx.rng() * 8), open: isOpen, doorEnd: row === 0 ? -1 : 1 });
      }
    }
  }
  // superstructure aft
  building(sb, {
    x0: 150, z0: -56, x1: 169, z1: -44, base: deck, floors: 5, floorH: 2.9, ext: M.white, int: M.plaster, floor: M.rubberFloor, roof: M.slab, trim: M.darkTrim,
    doors: [{ side: 'n', at: 4, w: 1.2 }, { side: 'n', at: 15, w: 1.2 }], windowEvery: 2.4, windowSill: 1.0, windowTop: 2.1,
    style: { band: M.white, coping: M.darkTrim, lights: true, facade: 'plain' },
  });
  sb.box(M.white, 30, 0.3, 4, { x: cx, y: deck + 5 * 2.9 + 0.18, z: -54 }, 0, 2, false); // bridge wings, 2 cm under the roof top
  sb.box(KM.glassDark(), 18.8, 1.4, 0.05, { x: 159.5, y: deck + 4 * 2.9 + 1.5, z: -56.17 }, 0, 1, false);
  const funnel = new THREE.CylinderGeometry(2.2, 2.6, 8, 20); funnel.translate(159.5, deck + 5 * 2.9 + 4.4, -47);
  sb.add(funnel, M.redPaint, false);
  sb.box(KM.black(), 4.6, 1.2, 5.4, { x: 159.5, y: deck + 5 * 2.9 + 8.6, z: -47 }, 0, 1, false);
  for (let k = 0; k < 2; k++) { const mast = new THREE.CylinderGeometry(0.12, 0.12, 9, 6); mast.translate(156 + k * 7, deck + 5 * 2.9 + 5, -52); sb.add(mast, M.white, false); }
  // cargo on the open fore-deck
  ctx.lootAt('crate', 'Cargo Ship', cx - 4, z0 + 13, 0.2, deck + 0.1);
  ctx.lootAt('weaponcrate', 'Cargo Ship', cx + 3, z0 + 11, -0.3, deck + 0.1);
  ctx.lootAt('crate', 'Cargo Ship', cx + 6, z0 + 15, 1.1, deck + 0.1);
  ctx.lootAt('computer', 'Cargo Ship', 156, -53, 0, deck + 0.1);
  ctx.lootAt('locker', 'Cargo Ship', 166, -45, Math.PI, deck + 0.1);
  // gangway from the quay up to the deck
  stairs(sb, KM.galv(), 141.0, 142.3, -60, -76, QUAY_Y, deck + 0.1, true);
  sb.box(KM.galv(), 6.0, 0.08, 2.2, { x: 144.0, y: deck + 0.07, z: -77.1 }, 0, 1); // 1 cm proud of the deck plate
  for (const zz of [-76.05, -78.15]) sb.box(M.railing, 6.0, 0.05, 0.05, { x: 144.2, y: deck + 1.05, z: zz }, 0, 1, false);
  for (const s of [140.95, 142.35]) {
    const len = Math.hypot(16, deck);
    const rail = new THREE.BoxGeometry(0.05, 0.05, len);
    rail.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.atan2(deck, 16)).setPosition(s, (QUAY_Y + deck) / 2 + 1.0, -68));
    sb.add(rail, M.railing, false);
  }
  zone(ctx, 'ship', 'Cargo Ship', cx, -85, 30, 2, [[x0 + 1.5, -70, deck + 0.15], [x1 - 1.5, -100, deck + 0.15], [x0 + 1.5, -110, deck + 0.15], [159, -60, deck + 0.15]]);
}

// ------------------------------------------------------------------ pier with the extraction boat
function speedboat(ctx: Ctx, x: number, y: number, z: number, rotY: number) {
  const { sb, M } = ctx;
  const shape = new THREE.Shape();
  shape.moveTo(-1.4, -4); shape.lineTo(1.4, -4); shape.lineTo(1.4, 2.2); shape.quadraticCurveTo(1.2, 4.2, 0, 5.2); shape.quadraticCurveTo(-1.2, 4.2, -1.4, 2.2); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1.3, bevelEnabled: true, bevelSize: 0.15, bevelThickness: 0.15, bevelSegments: 3, curveSegments: 12 });
  g.rotateX(Math.PI / 2);
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y + 1.0, z));
  sb.add(g, M.white, true);
  const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  const at = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  sb.box(M.bluePaint, 2.95, 0.25, 9.2, at(0, 0.3, 0.5), rotY, 1, false);
  sb.box(M.white, 2.2, 1.0, 2.2, at(0, 1.5, 0.2), rotY, 1, false);
  sb.box(KM.glassDark(), 2.1, 0.7, 0.06, at(0, 1.9, 1.32), rotY, 1, false);
  for (const s of [-0.6, 0.6]) sb.box(KM.black(), 0.5, 1.2, 0.6, at(s, 0.9, -4.3), rotY, 1, false);
  sb.box(M.redPaint, 0.08, 0.08, 6, at(1.45, 1.1, 0.5), rotY, 1, false);
}

function pier(ctx: Ctx) {
  const { sb, M } = ctx;
  sb.box(M.deck, 49.5, 0.3, 8, { x: 167.25, y: 0.15, z: 20 }, 0, 1.6); // starts at the quay wall's face
  for (let x = 146; x <= 190; x += 5) for (const dz of [-3.6, 3.6]) {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 6.98, 10); g.translate(x, -3.21, 20 + dz); sb.add(g, M.darkWood, false); // tops 2 cm under the deck
  }
  for (const dz of [-3.9, 3.9]) sb.box(M.darkWood, 50, 0.25, 0.25, { x: 167, y: 0.0, z: 20 + dz }, 0, 1, false);
  for (let x = 148; x <= 188; x += 10) for (const dz of [-3.7, 3.7]) mooringBollard(sb, x, 0.3, 20 + dz);
  // moored clear of the deck (their outboards used to sit inside it)
  speedboat(ctx, 186, -1.2, 28.7, 0);
  speedboat(ctx, 160, -1.2, 11.2, Math.PI);
  ctx.prop('lifebuoy', 166, 23.8, 0, 0.3, 1, false);
  ctx.prop('lifebuoy', 180, 16.2, Math.PI, 0.3, 1, false);
  ctx.prop('life_jacket', 184, 22, 0.3, 0.3, 1, false);
  sign(ctx.sb, 'EXFIL · PIER BOAT', { bg: '#0f3b1f', fg: '#b8f03c' }, 182, 2.2, 23.9, Math.PI, 2.6, 0.5);
  sb.box(KM.galv(), 0.1, 1.9, 0.1, { x: 182, y: 1.25, z: 23.95 }, 0, 1, false);
  for (const [x, z, name] of [[200, -20, 'ocean_buoy'], [215, 60, 'lateral_sea_marker'], [196, 90, 'ocean_buoy'], [230, -90, 'lateral_sea_marker']] as const) ctx.prop(name, x, z, ctx.rng() * 6, name === 'ocean_buoy' ? -1.6 : -3.4, 1, false);
}

export function buildPort(ctx: Ctx) {
  warehouse(ctx, -85, 'Warehouse A', 'wa', 1);
  warehouse(ctx, 85, 'Warehouse B', 'wb', -1);
  containerYard(ctx);
  quay(ctx);
  ship(ctx);
  pier(ctx);
}
