import * as THREE from 'three';
import type { Ctx } from '../ctx';
import { building } from '../structures';
import { pave } from './roads';
import { fence, jersey, truck, forklift, car, sign, roofClutter, pallet, bench, trashBin, streetLight, roadLine, KM, type CarStyle } from '../kit';
import { office, storage, dormRoom } from '../furnish';
import { pick } from '../../core/rng';
import { rock, shrub } from '../props';
import { isBuilt } from '../layout';
import { hedgeMaterial } from '../vegetation';
import { flat } from '../../render/materials';

/*
 * Outlying districts that fill the open ground inside the perimeter fence:
 * a motor pool in the north, staff housing in the south-west, a pump station in the south,
 * the academy's staff car park and garden, and woodland groves along the western edge.
 */

const zone = (ctx: Ctx, id: string, name: string, cx: number, cz: number, radius: number, guards: number, pts: [number, number][]) =>
  ctx.zones.push({ id, name, center: new THREE.Vector3(cx, 0, cz), radius, guards, points: pts.map(([x, z]) => new THREE.Vector3(x, ctx.ground(x, z) + 0.15, z)) });

const CAR_STYLES: CarStyle[] = ['sedan', 'hatch', 'suv', 'van', 'pickup'];
const rubber = () => flat(0x151515, 0.9, 0);

/** Stack of tyres. */
function tyres(ctx: Ctx, x: number, z: number, n: number) {
  for (let i = 0; i < n; i++) {
    const g = new THREE.TorusGeometry(0.36, 0.14, 8, 18);
    g.rotateX(Math.PI / 2);
    g.translate(x + (ctx.rng() - 0.5) * 0.08, 0.2 + i * 0.27, z + (ctx.rng() - 0.5) * 0.08);
    ctx.sb.add(g, rubber(), i === 0);
  }
}

/** Oil drum. */
function drum(ctx: Ctx, x: number, z: number, color: number) {
  const g = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 16);
  g.translate(x, 0.5, z);
  ctx.sb.add(g, flat(color, 0.55, 0.4), true);
  for (const y of [0.3, 0.7]) { const r = new THREE.TorusGeometry(0.295, 0.018, 4, 18); r.rotateX(Math.PI / 2); r.translate(x, y, z); ctx.sb.add(r, flat(color, 0.5, 0.5), false, false); }
}

/** Vertical storage tank in white painted steel with weld bands, ladder and roof rail. */
export function storageTank(ctx: Ctx, x: number, z: number, r: number, h: number, base = 0.05) {
  const { sb, M } = ctx;
  const g = new THREE.CylinderGeometry(r, r, h, 48, 4);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // one texture repeat = 8 m of circumference × 7.2 m of height (2 m × 1.8 m plates)
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round((r * 6.28) / 8)), uv.getY(i) * (h / 7.2));
  g.translate(x, base + h / 2, z);
  sb.add(g, M.tankWhite, true);
  const roof = new THREE.ConeGeometry(r + 0.08, r * 0.18, 48);
  roof.translate(x, base + h + r * 0.09, z);
  sb.add(roof, M.tankWhite, true);
  for (let y = 1.8; y < h; y += 1.8) { const b = new THREE.TorusGeometry(r + 0.015, 0.03, 4, 48); b.rotateX(Math.PI / 2); b.translate(x, base + y, z); sb.add(b, M.trim, false, false); }
  const plinth = new THREE.CylinderGeometry(r + 0.35, r + 0.45, 0.35, 32); plinth.translate(x, base + 0.12, z); sb.add(plinth, M.roughConcrete, true);
  // caged ladder on the east side and a guard rail round the roof edge
  for (let y = 0.6; y < h; y += 0.3) sb.box(KM.galv(), 0.46, 0.03, 0.03, { x: x + r + 0.24, y: base + y, z }, 0, 1, false, false);
  for (const dz of [-0.23, 0.23]) sb.box(KM.galv(), 0.04, h + 1, 0.04, { x: x + r + 0.24, y: base + (h + 1) / 2, z: z + dz }, 0, 1, false, false);
  for (let y = 2.2; y < h + 1; y += 0.9) { const c = new THREE.TorusGeometry(0.38, 0.015, 4, 12, Math.PI); c.rotateX(Math.PI / 2); c.rotateY(-Math.PI / 2); c.translate(x + r + 0.24, base + y, z); sb.add(c, KM.galv(), false, false); }
  const rail = new THREE.TorusGeometry(r - 0.1, 0.025, 4, 48); rail.rotateX(Math.PI / 2); rail.translate(x, base + h + 1.0, z); sb.add(rail, KM.galv(), false, false);
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) sb.box(KM.galv(), 0.035, 1.0, 0.035, { x: x + Math.cos(a) * (r - 0.1), y: base + h + 0.5, z: z + Math.sin(a) * (r - 0.1) }, 0, 1, false, false);
}

/** Vehicle maintenance yard between the fuel depot and the truck park. */
export function motorPool(ctx: Ctx) {
  const { sb, M, rng } = ctx;
  pave(ctx, M.asphalt, -94, -148, -48, -112, 0.05, 5);
  building(sb, {
    x0: -90, z0: -146, x1: -64, z1: -130, floors: 1, floorH: 5.2, ext: M.corrugated, int: M.concreteWall, floor: M.slab, roof: M.corrugated, trim: M.darkTrim,
    doors: [{ side: 's', at: 6.5, w: 4.2, h: 4.3 }, { side: 's', at: 15.5, w: 4.2, h: 4.3 }, { side: 'e', at: 5 }],
    windowEvery: 4.2, windowSill: 3.0, windowTop: 4.4,
    style: { plinth: M.roughConcrete, coping: M.darkTrim, ceiling: M.ceiling, lights: true, gable: { axis: 'x', mat: M.corrugated, pitch: 0.22 }, downpipes: true, facade: 'industrial' },
  });
  sign(sb, 'MOTOR POOL · 车辆维修场', { bg: '#2b3a22', fg: '#f2efe6', sub: 'AUTHORISED VOCABULARY ONLY' }, -70, 4.6, -129.83, 0, 5.2, 1.0);
  // workshop interior: shelving and benches along the back wall, a truck in the west bay, tyres and drums
  storage(ctx, { x0: -89.6, z0: -145.6, x1: -64.4, z1: -142.4, y: 0.14 }, 'Motor Pool', 1);
  truck(sb, rng, -83.5, 0.14, -137.5, Math.PI / 2, false);
  tyres(ctx, -66, -132, 4); tyres(ctx, -66.9, -132.2, 3);
  for (const [dx, c] of [[0, 0x9a2a20], [0.65, 0x23466e], [1.3, 0x9a2a20]] as const) drum(ctx, -76 + dx, -144.6, c);
  ctx.lootAt('toolbox', 'Motor Pool', -74.5, -139, 0, 0.14);
  ctx.lootAt('toolbox', 'Motor Pool', -66, -144.4, Math.PI, 0.14);
  // apron: parked trucks, forklift, fuel island with canopy, tyre stacks, drums and barriers
  truck(sb, rng, -86, 0.05, -118, -Math.PI / 2, true);
  truck(sb, rng, -56, 0.05, -138, Math.PI, false);
  forklift(sb, -60, 0.05, -122, 0.6);
  const fx = -54, fz = -124;
  sb.box(M.roughConcrete, 6, 0.25, 2.2, { x: fx, y: 0.17, z: fz }, 0, 2, true);
  for (const dx of [-1.6, 1.6]) { sb.box(M.whitePaint, 0.8, 1.6, 0.5, { x: fx + dx, y: 1.1, z: fz }, 0, 1, true); sb.box(M.redPaint, 0.82, 0.25, 0.52, { x: fx + dx, y: 1.6, z: fz }, 0, 1, false); }
  for (const [dx, dz] of [[-3, -1.5], [3, -1.5], [-3, 1.5], [3, 1.5]]) sb.box(M.whitePaint, 0.25, 4.6, 0.25, { x: fx + dx, y: 2.3, z: fz + dz }, 0, 1, true);
  sb.box(M.whitePaint, 7.2, 0.45, 4, { x: fx, y: 4.8, z: fz }, 0, 2, false);
  sb.box(M.redPaint, 7.24, 0.18, 4.04, { x: fx, y: 4.62, z: fz }, 0, 1, false, false);
  for (const [x, z] of [[-92, -114], [-92, -116], [-49.5, -146]]) tyres(ctx, x, z, 3 + Math.floor(rng() * 3));
  for (let i = 0; i < 5; i++) drum(ctx, -91.5 + (i % 3) * 0.66, -128 + Math.floor(i / 3) * 0.66, i % 2 ? 0x2b5a3a : 0x23466e);
  for (const x of [-78, -75.5, -73]) jersey(sb, x, 0.05, -112.6, 0);
  for (let i = 0; i < 3; i++) pallet(sb, rng, -50 + i * 1.4, 0.06, -114.5, 0, true);
  ctx.lootAt('weaponcrate', 'Motor Pool', -90.5, -124, Math.PI / 2, 0.05);
  ctx.lootAt('crate', 'Motor Pool', -51, -114.6, 0, 0.06);
  ctx.lootAt('car', 'Motor Pool', -86, -121, 0, 0.05);
  roofClutter(sb, rng, -90, -146, -64, -130, 5.4);
  zone(ctx, 'motor', 'Motor Pool', -71, -128, 18, 2, [[-70, -120], [-58, -132], [-84, -124], [-76, -138]]);
}

/** One staff house: rendered walls, tiled gable roof, porch, garden fence, car and bins. */
function house(ctx: Ctx, x0: number, z0: number, x1: number, z1: number, front: 'n' | 's', ext: THREE.Material, safe: boolean) {
  const { sb, M, rng } = ctx;
  const w = x1 - x0;
  const split = x0 + w * 0.55;
  building(sb, {
    x0, z0, x1, z1, floors: 1, floorH: 3, ext, int: M.plaster, floor: M.laminate, roof: M.slab, trim: M.trim,
    doors: [{ side: front, at: w * 0.28, canopy: true, steps: true }], windowEvery: 2.6,
    partitions: [{ x0: split, z0, x1: split, z1, doors: [(z1 - z0) / 2] }],
    style: { plinth: M.roughConcrete, ceiling: M.ceiling, lights: true, downpipes: true, gable: { axis: 'x', mat: M.roofTiles, pitch: 0.55 }, facade: 'classic', quoins: ext === M.brick, accent: M.stone },
  });
  const y = 0.14;
  office(ctx, { x0: x0 + 0.4, z0: z0 + 0.4, x1: split - 0.4, z1: z1 - 0.4, y }, 'Staff Housing', 1);
  dormRoom(ctx, { x0: split + 0.4, z0: z0 + 0.4, x1: x1 - 0.4, z1: z1 - 0.4, y }, 'Staff Housing', front);
  if (safe) ctx.lootAt('safe', 'Staff Housing', x1 - 0.6, front === 's' ? z0 + 0.6 : z1 - 0.6, front === 's' ? 0 : Math.PI, y);
  // front garden: picket fence with a gap at the path, path slabs, shrubs, bins and a car in the drive
  const gd = front === 's' ? 4.6 : 3.4;
  const gz0 = front === 's' ? z1 : z0 - gd, gz1 = front === 's' ? z1 + gd : z0;
  const gy = (x: number, z: number) => ctx.ground(x, z);
  const fz = front === 's' ? gz1 : gz0;
  const gate = x0 + w * 0.28;
  const fy = gy(gate, fz);
  for (let x = x0; x <= x1 + 0.01; x += 0.5) if (Math.abs(x - gate) > 0.7) sb.box(M.white, 0.07, 1.1, 0.07, { x, y: fy + 0.35, z: fz }, 0, 1, false, false);
  for (const yy of [0.35, 0.75]) for (const [a, b] of [[x0, gate - 0.7], [gate + 0.7, x1]]) sb.box(M.white, b - a, 0.06, 0.04, { x: (a + b) / 2, y: fy + yy, z: fz }, 0, 1, true, false);
  for (let t = 0; t * 1.05 + 0.6 < gd; t++) { const sz = gz0 + 0.6 + t * 1.05; sb.box(M.stone, 1.0, 0.08, 0.7, { x: gate, y: gy(gate, sz) + 0.02, z: sz }, 0, 1, false, false); }
  for (let i = 0; i < 3; i++) { const sx = x0 + 1 + rng() * (w * 0.15), sz = (gz0 + gz1) / 2 + (rng() - 0.5) * 2; shrub(sb, rng, sx, gy(sx, sz), sz, 0.7 + rng() * 0.4); }
  const bz = fz + (front === 's' ? -0.6 : 0.6);
  trashBin(sb, x1 - 0.6, gy(x1 - 0.6, bz), bz, 0x2f5d3a);
  trashBin(sb, x1 - 1.3, gy(x1 - 1.3, bz), bz, 0x3a4a6a);
  const tx = x0 + w * 0.8, tz = (gz0 + gz1) / 2;
  ctx.trees.broad.push({ x: tx, y: gy(tx, tz), z: tz, s: 0.7 + rng() * 0.3 });
  sb.colliderBox(0.6, 5, 0.6, new THREE.Matrix4().setPosition(tx, 2.5, tz));
  // mailbox
  const mz = fz + (front === 's' ? 0.25 : -0.25);
  sb.box(M.darkTrim, 0.08, 1.4, 0.08, { x: gate + 1.0, y: fy + 0.45, z: mz }, 0, 1, false, false);
  sb.box(M.redPaint, 0.3, 0.22, 0.42, { x: gate + 1.0, y: fy + 1.2, z: mz }, 0, 1, false, false);
}

/** Row of staff houses on a quiet lane in the south-west. */
export function staffHousing(ctx: Ctx) {
  const { sb, M, rng } = ctx;
  const exts = [M.plasterExt, M.yellowPlaster, M.brick, M.beige, M.plasteredWall];
  house(ctx, -142, 117, -133, 125, 's', exts[0], false);
  house(ctx, -128, 117, -119, 125, 's', exts[1], true);
  house(ctx, -114, 117, -105, 125, 's', exts[2], false);
  house(ctx, -140, 141.2, -132, 147.2, 'n', exts[3], false);
  house(ctx, -124, 141.2, -116, 147.2, 'n', exts[4], false);
  // cars along the kerb and in drives
  car(sb, rng, -137.5, 0.03, 132.2, 0, pick(rng, CAR_STYLES));
  car(sb, rng, -110.5, 0.03, 135.8, Math.PI, pick(rng, CAR_STYLES));
  car(sb, rng, -103.2, 0.03, 128.5, Math.PI / 2, pick(rng, CAR_STYLES));
  ctx.lootAt('car', 'Staff Housing', -110.5, 135.8, 0, 0.03);
  for (const x of [-129.5, -112]) { bench(sb, x, 0.16, 130.6, 0); }
  sign(sb, 'MAPLE LANE · STAFF HOUSING', { bg: '#1d3a2a', fg: '#ffffff' }, -100.6, 2.4, 131, -Math.PI / 2, 2.6, 0.5);
  sb.box(M.darkTrim, 0.1, 2.2, 0.1, { x: -100.6, y: 1.1, z: 131.6 }, 0, 1, false, false);
  zone(ctx, 'housing', 'Staff Housing', -122, 128, 22, 2, [[-126, 131], [-110, 131], [-137, 128], [-120, 137]]);
}

/** Water pump station: brick pump house, two tanks, a settling basin and pipework, fenced. */
export function pumpStation(ctx: Ctx) {
  const { sb, M, rng } = ctx;
  pave(ctx, M.gravel, -26, 106, 13, 146, 0.04, 4);
  building(sb, {
    x0: -22, z0: 110, x1: -6, z1: 122, floors: 1, floorH: 4, ext: M.factoryBrick, int: M.concreteWall, floor: M.slab, roof: M.slab, trim: M.darkTrim,
    doors: [{ side: 'e', at: 6, w: 1.4, canopy: true, sign: { text: 'PUMP STATION · 泵站', style: { bg: '#1d2f4a', fg: '#ffffff', sub: 'WATER · 水 · H2O' }, w: 3.2, h: 0.8 } }, { side: 's', at: 3 }], windowEvery: 3.2, windowSill: 1.6,
    style: { plinth: M.roughConcrete, band: M.darkTrim, coping: M.darkTrim, ceiling: M.ceiling, lights: true, downpipes: true, facade: 'industrial', cornice: 'fascia' },
  });
  // pumps: motor drums on plinths with a manifold running along the north wall
  for (const px of [-19, -15, -11]) {
    sb.box(M.roughConcrete, 1.6, 0.3, 1.0, { x: px, y: 0.29, z: 113.2 }, 0, 1, true);
    const motor = new THREE.CylinderGeometry(0.38, 0.38, 1.0, 16); motor.rotateZ(Math.PI / 2); motor.translate(px - 0.2, 0.85, 113.2); sb.add(motor, M.bluePaint, true);
    const vol = new THREE.CylinderGeometry(0.32, 0.32, 0.5, 14); vol.translate(px + 0.55, 0.75, 113.2); sb.add(vol, M.bluePaint, false);
    const riser = new THREE.CylinderGeometry(0.12, 0.12, 1.6, 10); riser.translate(px + 0.55, 1.6, 112.6); sb.add(riser, M.yellow, false);
  }
  const manifold = new THREE.CylinderGeometry(0.16, 0.16, 14, 12); manifold.rotateZ(Math.PI / 2); manifold.translate(-13, 2.4, 110.7); sb.add(manifold, M.yellow, false);
  storage(ctx, { x0: -21.6, z0: 117, x1: -10, z1: 121.6, y: 0.14 }, 'Pump Station', 1);
  ctx.lootAt('toolbox', 'Pump Station', -8, 119.8, -Math.PI / 2, 0.14);
  // tanks and the pipe bridge to the pump house
  storageTank(ctx, 5, 115, 3.2, 7.5);
  storageTank(ctx, 5, 131, 3.2, 7.5);
  for (const [z0, z1] of [[115, 115], [131, 131]]) {
    const p = new THREE.CylinderGeometry(0.18, 0.18, 9.6, 12); p.rotateZ(Math.PI / 2); p.translate(-3.6, 1.2, z0); sb.add(p, M.bluePaint, false);
    void z1;
  }
  for (const x of [-1.5, 1.2]) sb.box(M.darkTrim, 0.15, 1.2, 0.15, { x, y: 0.6, z: 115 }, 0, 1, false, false);
  // settling basin: concrete rim with still water
  const bx0 = -22, bx1 = -6, bz0 = 128, bz1 = 142;
  // the north and south rims run through the corners, the east and west ones stop against them
  for (const [x, z, w, d] of [[(bx0 + bx1) / 2, bz0, bx1 - bx0 + 0.4, 0.4], [(bx0 + bx1) / 2, bz1, bx1 - bx0 + 0.4, 0.4], [bx0, (bz0 + bz1) / 2, 0.4, bz1 - bz0 - 0.4], [bx1, (bz0 + bz1) / 2, 0.4, bz1 - bz0 - 0.4]] as const)
    sb.box(M.roughConcrete, w, 1.0, d, { x, y: 0.5, z }, 0, 2, true);
  const water = new THREE.PlaneGeometry(bx1 - bx0 - 0.4, bz1 - bz0 - 0.4); water.rotateX(-Math.PI / 2); water.translate((bx0 + bx1) / 2, 0.72, (bz0 + bz1) / 2);
  sb.add(water, flat(0x1d3a3a, 0.08, 0.1, { envMapIntensity: 1.4 }), true, false);
  for (let x = bx0 + 2; x < bx1; x += 3) sb.box(KM.galv(), 0.05, 1.0, 0.05, { x, y: 1.5, z: bz0 - 0.25 }, 0, 1, false, false);
  sb.box(KM.galv(), bx1 - bx0, 0.05, 0.05, { x: (bx0 + bx1) / 2, y: 2.0, z: bz0 - 0.25 }, 0, 1, false, false);
  // fence with a gate onto the avenue
  fence(sb, ctx.ground, -26, 106, 13, 106);
  fence(sb, ctx.ground, -26, 146, 13, 146);
  fence(sb, ctx.ground, -26, 106, -26, 146);
  fence(sb, ctx.ground, 13, 106, 13, 120);
  fence(sb, ctx.ground, 13, 127, 13, 146);
  for (let i = 0; i < 3; i++) pallet(sb, rng, 9.5, 0.05, 140 - i * 1.5, Math.PI / 2, i < 2);
  ctx.lootAt('crate', 'Pump Station', 10.5, 136, Math.PI / 2, 0.05);
  ctx.lootAt('drawer', 'Pump Station', -21.4, 114.6, Math.PI / 2, 0.14);
  zone(ctx, 'pump', 'Pump Station', -6, 126, 18, 1, [[-2, 124], [-14, 125], [8, 123], [-2, 140]]);
}

/** Staff car park and a small garden on the academy's north side. */
export function hallGrounds(ctx: Ctx) {
  const { sb, M, rng } = ctx;
  pave(ctx, M.asphalt, -86, -76, -62, -57, 0.05, 5);
  for (let i = 0; i <= 8; i++) {
    const x = -85 + i * 2.75;
    roadLine(sb, x, -76, x, -71, 0.062, 0.1, 0xeeeeea);
    roadLine(sb, x, -62, x, -57, 0.062, 0.1, 0xeeeeea);
  }
  for (let i = 0; i < 8; i++) {
    if (rng() < 0.3) continue;
    const row = i % 2, k = Math.floor(i / 2) * 2 + row;
    car(sb, rng, -83.6 + k * 2.75, 0.05, row ? -59.6 : -73.4, row ? Math.PI : 0, pick(rng, CAR_STYLES));
  }
  ctx.lootAt('car', 'Academy Hall', -78.1, -73.4, 0, 0.05);
  streetLight(sb, -62.8, 0.05, -67, Math.PI, 7);
  // paved staff garden: hedged beds round four trees, benches on the cross path
  pave(ctx, M.pavers, -61, -76, -44, -57, 0.06, 2.5);
  for (const [x, z] of [[-57.5, -71.5], [-48.5, -71.5], [-57.5, -60.5], [-48.5, -60.5]]) {
    sb.box(hedgeMaterial(), 5.6, 0.8, 0.8, { x, y: 0.46, z: z + (z < -66 ? -2.4 : 2.4) }, 0, 1.5, true);
    sb.box(hedgeMaterial(), 0.8, 0.8, 4.1, { x: x + (x < -53 ? -2.4 : 2.4), y: 0.46, z: z + (z < -66 ? 0.05 : -0.05) }, 0, 1.5, true); // stops against the long side
    ctx.trees.broad.push({ x, y: 0.06, z, s: 0.85 + rng() * 0.25 });
    sb.colliderBox(0.6, 5, 0.6, new THREE.Matrix4().setPosition(x, 2.5, z));
  }
  bench(sb, -53, 0.06, -63.8, 0);
  bench(sb, -53, 0.06, -68.2, Math.PI);
  trashBin(sb, -51.4, 0.06, -63.8);
}

/** Woodland groves on the open strips along the western fence and south of the workshop. */
export function groves(ctx: Ctx, veg: number) {
  const { sb, rng } = ctx;
  const rects: [number, number, number, number][] = [[-153, -100, -137, -44], [-153, 52, -130, 110], [-128, 72, -102, 108]];
  const spawns: [number, number][] = [[-150, 128], [-150, -40], [60, 140], [-150, -140]];
  const clear = (x: number, z: number) => !isBuilt(x, z, 3) && spawns.every(([sx, sz]) => Math.hypot(x - sx, z - sz) > 9)
    && !ctx.bare.some(([a, b, c, d]) => x > a - 2 && x < c + 2 && z > b - 2 && z < d + 2);
  for (const [x0, z0, x1, z1] of rects) {
    const area = (x1 - x0) * (z1 - z0);
    const n = Math.round((area / 42) * Math.max(0.5, veg));
    for (let i = 0; i < n; i++) {
      const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0);
      if (!clear(x, z)) continue;
      const y = ctx.ground(x, z);
      if (rng() < 0.45) ctx.trees.pines.push({ x, y, z, s: 0.55 + rng() * 0.45 });
      else ctx.trees.broad.push({ x, y, z, s: 0.7 + rng() * 0.5 });
      sb.colliderBox(0.6, 6, 0.6, new THREE.Matrix4().setPosition(x, y + 3, z));
    }
    // undergrowth, boulders and fallen trunks
    for (let i = 0; i < area / 30; i++) {
      const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0);
      if (clear(x, z)) shrub(sb, rng, x, ctx.ground(x, z), z, 0.8 + rng() * 0.9);
    }
    for (let i = 0; i < area / 400; i++) {
      const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0);
      if (clear(x, z)) rock(sb, rng, x, ctx.ground(x, z) - 0.15, z, 0.6 + rng() * 1.0);
    }
    for (let i = 0; i < area / 700; i++) {
      const x = x0 + 2 + rng() * (x1 - x0 - 4), z = z0 + 2 + rng() * (z1 - z0 - 4);
      if (!clear(x, z)) continue;
      const len = 3 + rng() * 3, r = 0.16 + rng() * 0.1, rot = rng() * Math.PI;
      const g = new THREE.CylinderGeometry(r * 0.8, r, len, 9);
      g.rotateZ(Math.PI / 2); g.rotateY(rot); g.translate(x, ctx.ground(x, z) + r * 0.8, z);
      sb.add(g, M_BARK(), true);
    }
  }
}
const M_BARK = () => flat(0x4a3b2c, 0.95, 0);
