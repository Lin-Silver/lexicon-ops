import * as THREE from 'three';
import { StaticBuilder, wall } from './builder';
import { buildGrass, fbm, terrainMaterial } from './terrain';
import { pbr } from '../render/materials';
import { CollisionWorld } from './collision';
import { PropInstancer } from '../render/assets';
import { mulberry32 } from '../core/rng';
import { makeCtx, makeMaterials } from './ctx';
import { buildTrees, type TreePoint } from './vegetation';
import { sign, roadLine, jersey, pallet, streetLight, flagPole, container, KM } from './kit';
import { flagMaterial } from './signs';
import { flat } from '../render/materials';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MapData } from './harbor';

/*
 * BOOT CAMP · 新兵训练场: a small walled training ground for the tutorial.
 * Two lanes split by a wall. The south lane teaches moving (walk, sprint, a barrier to jump, a duct to crawl through)
 * and ends in a search yard (crates, a safe); the gap at the east end leads into the north lane: a firing line,
 * a shooting range with training dummies, a melee dummy and the extraction pad at the far end.
 */

/** Named places of the course (the tutorial steps point at them). */
export interface Course {
  spawn: THREE.Vector3; spawnYaw: number;
  walk: THREE.Vector3; sprint: THREE.Vector3; jump: THREE.Vector3; crawl: THREE.Vector3;
  /** Loot spot ids: the crate searched in the lesson, the other containers, the safe. */
  crate: string; extra: string[]; safe: string;
  firingLine: THREE.Vector3;
  /** Range dummies (position, yaw) and the melee dummy. */
  targets: { pos: THREE.Vector3; yaw: number }[];
  melee: { pos: THREE.Vector3; yaw: number };
  exit: THREE.Vector3;
}
export type BootcampMap = MapData & { course: Course };

const X0 = -46, X1 = 46, Z0 = -30, Z1 = 30; // inner faces of the perimeter wall
const DIVIDER_END = 24; // the lane divider runs from the west wall to here
const WALL_H = 3.2;
const TUNNEL = { x0: 9, x1: 15, z: 14, w: 2.4, top: 1.35 };
const BARRIER = { x: -2, h: 0.6 };

export async function buildBootcamp(): Promise<BootcampMap> {
  const root = new THREE.Group();
  root.name = 'bootcamp';
  const sb = new StaticBuilder();
  const props = new PropInstancer();
  const rng = mulberry32(20261125);
  const M = makeMaterials();
  const ground = () => 0;
  const ctx = makeCtx(sb, props, rng, M, ground);
  const V = (x: number, z: number, y = 0) => new THREE.Vector3(x, y, z);

  // ground: grassland rolling into low hills outside, gravel yard inside, concrete lanes and pads
  const land = landscape();
  root.add(land);
  sb.addCollider(land.geometry);
  sb.box(pbr('gravel_floor', { tint: 0x9c968c, macro: 1.3 }), X1 - X0, 0.04, Z1 - Z0, { x: 0, y: 0.02, z: 0 }, 0, 2.5, true, false);
  sb.box(M.yard, 70, 0.05, 5, { x: -9, y: 0.025, z: 14 }, 0, 3, false, false); // south running track
  sb.box(M.slab, 7, 0.06, 7, { x: -40, y: 0.03, z: 14 }, 0, 3, false, false); // start pad
  sb.box(M.yard, 22, 0.05, 28, { x: 35, y: 0.025, z: 15 }, 0, 3, false, false); // search yard
  sb.box(M.slab, 9, 0.06, 26, { x: 40, y: 0.03, z: -15 }, 0, 3, false, false); // firing point
  sb.box(M.slab, 9, 0.06, 9, { x: -38, y: 0.03, z: -15 }, 0, 3, false, false); // extraction pad

  // perimeter wall with a cap, and the lane divider
  const cap = KM.concrete();
  for (const [ax, az, bx, bz] of [[X0, Z0, X1, Z0], [X1, Z0, X1, Z1], [X1, Z1, X0, Z1], [X0, Z1, X0, Z0]] as const) {
    const ox = ax === bx ? Math.sign(ax) * 0.2 : 0, oz = az === bz ? Math.sign(az) * 0.2 : 0;
    wall(sb, M.concreteWall, ax + ox, az + oz, bx + ox, bz + oz, 0, WALL_H, 0.4);
    const len = Math.hypot(bx - ax, bz - az) + 0.8, rot = ax === bx ? Math.PI / 2 : 0;
    sb.box(cap, len, 0.12, 0.56, { x: (ax + bx) / 2 + ox, y: WALL_H + 0.06, z: (az + bz) / 2 + oz }, rot, 1, false);
  }
  wall(sb, M.concreteWall, X0, 0, DIVIDER_END, 0, 0, 2.6, 0.4);
  sb.box(cap, DIVIDER_END - X0 + 0.2, 0.12, 0.56, { x: (X0 + DIVIDER_END) / 2, y: 2.66, z: 0 }, 0, 1, false);
  sb.box(cap, 0.6, 2.72, 0.6, { x: DIVIDER_END, y: 1.36, z: 0 }, 0, 1); // end pillar

  // 01 start pad: flag, stripes leading east
  const flag = flagMaterial('#1d2a3a', '#f2c14e', 'LEXICON OPS');
  flagPole(sb, ctx.dyn, -44, 0.05, 20, flag, 8);
  stationSign(sb, '01  移动 MOVE', 'WASD · SHIFT 冲刺 SPRINT', -36, 0.2, 0);
  for (let x = -36; x < -4; x += 6) arrow(sb, x, 14, 0);
  roadLine(sb, -37, 11.6, -3, 11.6, 0.06, 0.12, 0xf2f2ee);
  roadLine(sb, -37, 16.4, -3, 16.4, 0.06, 0.12, 0xf2f2ee);

  // 02 jump: a timber barrier across the whole lane (too high to step over, low enough to jump)
  stationSign(sb, '02  跳跃 JUMP', 'SPACE 跳过障碍', -8, 0.2, 0);
  const len = Z1 - 0.2;
  sb.box(M.roughConcrete, 0.5, 0.18, len, { x: BARRIER.x, y: 0.09, z: len / 2 + 0.1 }, 0, 2);
  sb.box(M.planks, 0.36, BARRIER.h - 0.18, len, { x: BARRIER.x, y: 0.18 + (BARRIER.h - 0.18) / 2, z: len / 2 + 0.1 }, 0, 1.5);
  roadLine(sb, BARRIER.x - 1.2, 0.4, BARRIER.x - 1.2, Z1 - 0.4, 0.06, 0.18, 0xf2c14e, 0.6, 0.4);
  const black = flat(0x1b1c1d, 0.6, 0.1);
  for (let z = 0.3, k = 0; z < Z1 - 0.3; z += 0.6, k++) sb.box(k % 2 ? black : M.yellow, 0.38, 0.03, 0.6, { x: BARRIER.x, y: BARRIER.h + 0.012, z: z + 0.3 }, 0, 1, false, false);

  // 03 crawl: a cross wall with a low duct through it
  stationSign(sb, '03  蹲伏 CROUCH', 'C 蹲下 · 钻过通道', 5, 0.2, 0);
  const { x0: tx0, x1: tx1, z: tz, w: tw, top } = TUNNEL;
  for (const x of [tx0, tx1]) wall(sb, M.concreteWall, x, 0.2, x, Z1 - 0.2, 0, WALL_H - 0.4, 0.4, [{ at: tz - 0.2, width: tw, bottom: 0, top }]);
  for (const s of [-1, 1]) sb.box(M.roughConcrete, tx1 - tx0, top, 0.18, { x: (tx0 + tx1) / 2, y: top / 2, z: tz + s * (tw / 2 + 0.09) }, 0, 1.5);
  sb.box(M.roughConcrete, tx1 - tx0 + 0.4, 0.2, tw + 0.6, { x: (tx0 + tx1) / 2, y: top + 0.1, z: tz }, 0, 1.5);
  sb.box(M.yellow, 0.42, 0.16, tw + 0.1, { x: tx1 + 0.02, y: top + 0.08, z: tz }, 0, 1, false);
  sb.box(M.yellow, 0.42, 0.16, tw + 0.1, { x: tx0 - 0.02, y: top + 0.08, z: tz }, 0, 1, false); // hazard lintel
  sign(sb, 'MIND YOUR HEAD · 低头', { bg: '#f2c14e', fg: '#1b1b1b' }, tx0 - 0.25, top + 0.6, tz, -Math.PI / 2, 2.2, 0.35);

  // 04 search yard: three containers, a safe, a couple of shipping containers as backdrop
  stationSign(sb, '04  搜索 SEARCH', 'E 搜索 · 双击收起 · 拼写开锁', X1, 17, -Math.PI / 2);
  ctx.lootAt('crate', 'Boot Camp', 30, 22, 0.2);
  const crate = ctx.loot[ctx.loot.length - 1].id;
  ctx.lootAt('weaponcrate', 'Boot Camp', 35, 23, -0.1);
  ctx.lootAt('medbox', 'Boot Camp', 25.5, 26, 0, 0.9);
  sb.box(M.darkWood, 1.6, 0.9, 0.8, { x: 25.5, y: 0.45, z: 26.2 }, 0, 1); // table under the med box
  const extra = ctx.loot.slice(-2).map((s) => s.id);
  ctx.lootAt('safe', 'Boot Camp', 43.2, 11, -Math.PI / 2);
  const safe = ctx.loot[ctx.loot.length - 1].id;
  container(sb, M.containers[1], M.planks, 41.5, 0.05, 25.5, Math.PI / 2, { brand: 2 });
  shelter(sb, M, 23.5, 19, 37.5, 29.8);
  for (let i = 0; i < 3; i++) pallet(sb, rng, 22 + i * 1.5, 0.05, 3, 0.1 * i, i < 2);

  // 05 firing line: a counter with lane numbers, the range beyond it
  stationSign(sb, '05  射击 SHOOT', '右键瞄准 · 左键射击 · R 换弹', X1, -9, -Math.PI / 2);
  sb.box(M.darkWood, 0.7, 0.08, 21, { x: 36, y: 1.02, z: -13.5 }, 0, 1);
  sb.box(M.planks, 0.5, 0.98, 21, { x: 36.1, y: 0.49, z: -13.5 }, 0, 1.2);
  for (let k = 0; k < 4; k++) {
    const z = -6 - k * 5;
    sign(sb, `${k + 1}`, { bg: '#f2efe6', fg: '#1d2a3a' }, 36.4, 0.6, z, Math.PI / 2, 0.45, 0.45);
  }
  // range: lane lines, distance boards, dummy stands, a sand berm against the far wall
  for (const z of [-3.5, -26]) roadLine(sb, 35, z, X0 + 2, z, 0.06, 0.15, 0xf2f2ee);
  for (const [x, label] of [[24, '15 m'], [14, '25 m'], [2, '35 m']] as const) {
    roadLine(sb, x, -3.6, x, -25.9, 0.06, 0.1, 0xf2c14e, 0.5, 0.5);
    sign(sb, label, { bg: '#1d2a3a', fg: '#f2c14e' }, Math.min(x, 23), 2.2, -0.25, Math.PI, 1.0, 0.4);
  }
  // sand berm along the far wall behind the targets
  const prof = new THREE.Shape();
  prof.moveTo(0, 0); prof.lineTo(3.8, 0); prof.quadraticCurveTo(2.2, 2.3, 0.5, 2.9); prof.lineTo(0, 2.9); prof.closePath();
  const berm = new THREE.ExtrudeGeometry(prof, { depth: 27, bevelEnabled: false, curveSegments: 8 });
  const buv = berm.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < buv.count; i++) buv.setXY(i, buv.getX(i) * 0.4, buv.getY(i) * 0.4);
  berm.translate(X0, 0, -28.5);
  sb.add(berm, M.sand, true);
  const targets = [
    { pos: V(24, -10), yaw: -Math.PI / 2 },
    { pos: V(14, -19), yaw: -Math.PI / 2 },
    { pos: V(2, -8), yaw: -Math.PI / 2 },
  ];
  for (const t of targets) {
    sb.box(M.roughConcrete, 1.2, 0.08, 1.2, { x: t.pos.x, y: 0.04, z: t.pos.z }, 0, 1, false);
    for (const s of [-1, 1]) sb.box(M.darkWood, 0.1, 2.3, 0.1, { x: t.pos.x - 0.3, y: 1.15, z: t.pos.z + s * 0.75 }, 0, 1);
    sb.box(M.darkWood, 0.1, 0.1, 1.6, { x: t.pos.x - 0.3, y: 2.3, z: t.pos.z }, 0, 1, false);
  }
  jersey(sb, 18, 0.04, -24, 0, 0xd8d0c0);
  jersey(sb, 8, 0.04, -4.5, 0.2, 0xd8d0c0);

  // 06 melee: a dummy facing the wall behind the firing line (walk up behind it)
  stationSign(sb, '06  近战 MELEE', '3 / V 掏刀 · F 检视 · 背后一刀', X1, -21.5, -Math.PI / 2);
  const melee = { pos: V(41, -26.5), yaw: 0 };
  sb.box(M.roughConcrete, 1.4, 0.08, 1.4, { x: melee.pos.x, y: 0.04, z: melee.pos.z }, 0, 1, false);

  // 07 extraction pad at the far end of the range
  stationSign(sb, '07  撤离 EXTRACT', '站进绿圈 7 秒', -30, -0.2, Math.PI);

  // floodlights and clutter
  for (const [x, z, r] of [[-44.5, 6, 0], [-10, 28.8, -Math.PI / 2], [20, 28.8, -Math.PI / 2], [44.5, 2, Math.PI], [44.5, -20, Math.PI], [0, -28.8, Math.PI / 2], [-30, -28.8, Math.PI / 2]] as const)
    streetLight(sb, x, 0.05, z, r, 6.5);
  for (let i = 0; i < 4; i++) pallet(sb, rng, -44 + i * 1.5, 0.05, 27.5, 0, true);
  ctx.prop('wooden_crate_01', -20, 27.8, 0.3);
  ctx.prop('wooden_crate_02', -18.6, 28, -0.2);
  ctx.prop('metal_jerrycan', -17.5, 27.6, 0.5);
  ctx.prop('Barrel_01', 44.4, -2.5, 0);
  ctx.prop('barrel_03', 43.6, -1.6, 0.6);
  ctx.prop('old_military_crate', 20, -28.6, 0);
  ctx.prop('portable_generator', -44, -27.5, Math.PI / 2);

  // sandbag nests: around the firing point and the extraction pad, and a tyre run along the divider
  sandbags(sb, 41.0, -2.6, 45.6, -2.6, 3);
  sandbags(sb, -43, -10.6, -36.5, -10.6, 2);
  sandbags(sb, -43, -19.4, -36.5, -19.4, 2);
  for (let i = 0; i < 7; i++) for (const dz of [0, 0.75]) ctx.prop('old_tyre', -32 + i * 1.6 + (dz ? 0.8 : 0), 3.2 + dz, 0, undefined, 1, true);
  ctx.prop('ammo_box', 43.5, -4.4, 0.4);
  ctx.prop('ammo_box', 43.9, -5.2, -0.2);
  ctx.prop('wooden_military_crate', 44.5, -7.2, Math.PI / 2);
  // watchtowers at two corners, standing outside the wall
  watchtower(sb, M, X0 - 3.5, Z1 + 3.5);
  watchtower(sb, M, X1 + 3.5, Z0 - 3.5);

  // outside: lawns and a ring of trees so the horizon is not empty
  const pines: TreePoint[] = [], broad: TreePoint[] = [];
  for (let i = 0; i < 320; i++) {
    const a = rng() * Math.PI * 2, r = 62 + rng() * 120;
    const x = Math.cos(a) * r * 1.15, z = Math.sin(a) * r * 0.85;
    (rng() < 0.6 ? pines : broad).push({ x, y: hills(x, z) - 0.1, z, s: 0.8 + rng() * 0.6, rot: rng() * 6.28 });
  }
  const grassPts: { x: number; y: number; z: number }[] = [];
  while (grassPts.length < 26000) {
    const x = (rng() - 0.5) * 170, z = (rng() - 0.5) * 140;
    if (x > X0 - 1.5 && x < X1 + 1.5 && z > Z0 - 1.5 && z < Z1 + 1.5) continue;
    grassPts.push({ x, y: 0, z });
  }
  const grass = buildGrass(grassPts);
  root.add(grass.mesh);
  const trees = buildTrees(pines, broad);
  root.add(trees.group);
  // invisible border so nobody wanders off over the wall
  for (const [x, z, w, d] of [[0, Z0 - 0.6, 100, 0.4], [0, Z1 + 0.6, 100, 0.4], [X0 - 0.6, 0, 0.4, 70], [X1 + 0.6, 0, 0.4, 70]] as const)
    sb.colliderBox(w, 30, d, new THREE.Matrix4().setPosition(x, 15, z));

  sb.build(root);
  props.build(root);
  root.add(ctx.dyn);
  const collision = new CollisionWorld(sb.colliders);
  const exit = V(-38, -15, 0.06);
  const flags = ctx.dyn.children.filter((o) => o.name === 'flag') as THREE.Mesh[];
  const flagBase = flags.map((f) => (f.geometry.getAttribute('position') as THREE.BufferAttribute).array.slice());
  return {
    root, collision, navGeos: sb.colliders, loot: ctx.loot, doors: [], zones: [], lights: [],
    extractions: [{ id: 'bootcamp', name: 'Training Exit', cn: '训练场出口', pos: exit, radius: 4 }],
    spawns: [V(-40, 14, 0.2)], terminal: V(0, 14, -60), keycardSpot: V(0, 0, -60),
    view: { cx: 0, cz: 0, half: 54, name: 'BOOT CAMP', cn: '新兵训练场' },
    course: {
      spawn: V(-40, 14, 0.2), spawnYaw: -Math.PI / 2,
      walk: V(-28, 14), sprint: V(-7, 14), jump: V(4, 14), crawl: V(19, 14),
      crate, extra, safe,
      firingLine: V(39.5, -14), targets, melee, exit,
    },
    update: (t) => {
      grass.update(t);
      trees.update(t);
      flags.forEach((f, i) => {
        const pos = f.geometry.getAttribute('position') as THREE.BufferAttribute;
        const b = flagBase[i];
        for (let k = 0; k < pos.count; k++) {
          const x = b[k * 3];
          pos.setZ(k, Math.sin(x * 2.2 - t * 5 + i) * 0.12 * (x / 2.4) + Math.sin(x * 4.1 - t * 7.3) * 0.04 * (x / 2.4));
        }
        pos.needsUpdate = true;
        f.geometry.computeVertexNormals();
      });
    },
  };
}

/** Flat around the camp, low wooded hills further out (so the horizon is not a flat edge). */
function hills(x: number, z: number) {
  const d = Math.max(Math.abs(x) / 100, Math.abs(z) / 84);
  const rise = THREE.MathUtils.smoothstep(d, 1, 2.2);
  return rise * (6 + 16 * fbm(x * 0.012 + 3.1, z * 0.012 - 1.7, 4)) - 0.02;
}

/** Grassland mesh with world-scaled UVs. */
function landscape() {
  const geo = new THREE.PlaneGeometry(600, 600, 150, 150);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, hills(pos.getX(i), pos.getZ(i)));
    uv.setXY(i, pos.getX(i) / 4, pos.getZ(i) / 4);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, terrainMaterial());
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

/** Station board on a wall face (x, z on the face): number + name, and what to press. rotY 0 faces +z, PI faces -z, -PI/2 faces -x. */
function stationSign(sb: StaticBuilder, title: string, sub: string, x: number, z: number, rotY: number) {
  sign(sb, title, { bg: '#1d2a3a', fg: '#f2c14e', sub, border: '#f2c14e' }, x + Math.sin(rotY) * 0.03, 1.75, z + Math.cos(rotY) * 0.03, rotY, 3.4, 1.1);
}

/** Open shed against a wall: steel posts, a sloped corrugated roof (keeps the search yard from looking empty). */
function shelter(sb: StaticBuilder, M: ReturnType<typeof makeMaterials>, x0: number, z0: number, x1: number, z1: number) {
  const steel = flat(0x3c4146, 0.45, 0.8);
  const hf = 3.3, hb = 3.9;
  for (const x of [x0, (x0 + x1) / 2, x1]) {
    sb.box(steel, 0.16, hf, 0.16, { x, y: hf / 2, z: z0 }, 0, 1);
    sb.box(steel, 0.16, hb, 0.16, { x, y: hb / 2, z: z1 - 0.2 }, 0, 1);
    sb.box(steel, 0.1, 0.18, z1 - z0, { x, y: (hf + hb) / 2, z: (z0 + z1) / 2 }, 0, 1, false);
  }
  const roof = new THREE.BoxGeometry(x1 - x0 + 0.8, 0.06, Math.hypot(z1 - z0, hb - hf) + 0.6);
  const uv = roof.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) / 2, uv.getY(i) * (z1 - z0) / 2);
  roof.rotateX(-Math.atan2(hb - hf, z1 - z0));
  roof.translate((x0 + x1) / 2, (hf + hb) / 2 + 0.12, (z0 + z1) / 2);
  sb.add(roof, M.corrugated, false);
  sb.box(steel, x1 - x0 + 0.3, 0.2, 0.12, { x: (x0 + x1) / 2, y: hf, z: z0 }, 0, 1, false);
  sign(sb, 'SUPPLY · 补给', { bg: '#1d2a3a', fg: '#ffffff' }, (x0 + x1) / 2, hf - 0.35, z0 - 0.08, Math.PI, 2.4, 0.42);
}

/** Row of stacked sandbags from (x0,z0) to (x1,z1), `rows` bags high (staggered, slightly irregular). */
function sandbags(sb: StaticBuilder, x0: number, z0: number, x1: number, z1: number, rows: number) {
  const mat = flat(0x9a8a66, 0.95, 0);
  const len = Math.hypot(x1 - x0, z1 - z0), rot = -Math.atan2(z1 - z0, x1 - x0);
  const n = Math.max(1, Math.round(len / 0.56));
  let seed = Math.round(x0 * 7 + z0 * 13);
  const rnd = () => ((seed = (seed * 16807 + 11) % 2147483647) / 2147483647);
  for (let r = 0; r < rows; r++)
    for (let i = 0; i < n - (r % 2); i++) {
      const t = (i + 0.5 + (r % 2) * 0.5) / n;
      const g = new RoundedBoxGeometry(0.56, 0.17, 0.36, 2, 0.06);
      g.rotateY(rot + (rnd() - 0.5) * 0.12);
      g.translate(x0 + (x1 - x0) * t, 0.09 + r * 0.16, z0 + (z1 - z0) * t);
      sb.add(g, mat, false);
    }
  sb.colliderBox(len, rows * 0.16 + 0.04, 0.4, new THREE.Matrix4().makeRotationY(rot).setPosition((x0 + x1) / 2, (rows * 0.16) / 2, (z0 + z1) / 2));
}

/** Timber watchtower: four legs with braces, a planked platform with rails and a tin roof. */
function watchtower(sb: StaticBuilder, M: ReturnType<typeof makeMaterials>, x: number, z: number) {
  const h = 6.5, w = 3;
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    sb.box(M.darkWood, 0.22, h + 2.4, 0.22, { x: x + dx * w / 2, y: (h + 2.4) / 2, z: z + dz * w / 2 }, 0, 1);
  }
  for (const y of [2.2, 4.4]) for (const [dx, dz, rot] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]] as const)
    sb.box(M.darkWood, w, 0.12, 0.12, { x: x + dx * w / 2, y, z: z + dz * w / 2 }, rot, 1, false);
  sb.box(M.planks, w + 0.6, 0.16, w + 0.6, { x, y: h, z }, 0, 1.5);
  for (const [dx, dz, rot] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]] as const) {
    sb.box(M.planks, w + 0.6, 0.9, 0.06, { x: x + dx * (w + 0.6) / 2, y: h + 0.53, z: z + dz * (w + 0.6) / 2 }, rot, 1.5, false);
  }
  const roof = new THREE.ConeGeometry((w + 1.4) * 0.72, 1.0, 4, 1);
  roof.rotateY(Math.PI / 4);
  roof.translate(x, h + 2.9, z);
  sb.add(roof, M.rust, false);
}

/** Painted arrow on the floor pointing along +x rotated by rotY. */
function arrow(sb: StaticBuilder, x: number, z: number, rotY: number) {
  const s = new THREE.Shape();
  s.moveTo(-0.9, -0.22); s.lineTo(0.2, -0.22); s.lineTo(0.2, -0.55); s.lineTo(0.95, 0); s.lineTo(0.2, 0.55); s.lineTo(0.2, 0.22); s.lineTo(-0.9, 0.22); s.closePath();
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  g.rotateY(rotY);
  g.translate(x, 0.065, z);
  sb.add(g, KM.white(), false, false);
}
