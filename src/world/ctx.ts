import * as THREE from 'three';
import { StaticBuilder } from './builder';
import { PropInstancer, getProp } from '../render/assets';
import { outlineProxy } from '../render/highlight';
import { pbr, pbrPainted, flat, canvasTexture, addMacro } from '../render/materials';
import type { Rng } from '../core/rng';
import { pick } from '../core/rng';
import type { ContainerType } from '../items/loot';
import type { LootSpot, AIZone, Door } from './harbor';
import type { TreePoint } from './vegetation';
import { filingCabinet, bookshelf, plasticCrate, laptop } from './props';

export function makeMaterials() {
  return {
    asphalt: pbr('asphalt_02'),
    road: pbr('asphalt_02', { tint: 0xd8d8d8, macro: 1.1 }),
    sidewalk: pbr('concrete_pavement', { macro: 0.7 }),
    pavers: pbr('patterned_concrete_pavers'),
    plaza: pbr('herringbone_brick', { macro: 0.6 }),
    curb: flat(0x9a968f, 0.85, 0),
    yard: pbr('brushed_concrete', { tint: 0xb7b3ab, macro: 1.2 }),
    slab: pbr('concrete_floor_worn_001', { tint: 0xc9c4bc }),
    concreteWall: pbr('concrete_wall_008', { grime: 1 }),
    roughConcrete: pbr('rough_concrete', { grime: 1 }),
    paintedConcrete: pbr('concrete_wall_008', { tint: 0xe4e0d8, grime: 0.8 }),
    plaster: pbr('painted_plaster_wall', { tint: 0xece7dc }),
    plasterExt: pbr('plastered_wall', { grime: 1, tint: 0xf6f2ea }),
    yellowPlaster: pbr('yellow_plaster', { grime: 1 }),
    plasteredWall: pbr('plastered_wall', { grime: 0.8 }),
    brick: pbr('red_brick_03', { grime: 1 }),
    factoryBrick: pbr('factory_brick', { grime: 1 }),
    tile: pbr('worn_tile_floor'),
    greyTiles: pbr('large_grey_tiles'),
    laminate: pbr('laminate_floor_02'),
    rubberFloor: pbr('rubber_tiles'),
    corrugated: pbr('corrugated_iron_02', { metalness: 0.5, grime: 0.6 }),
    shutter: pbr('painted_metal_shutter'),
    roofTiles: pbr('clay_roof_tiles'),
    roofSlate: pbr('roof_tiles'),
    deck: pbr('wooden_planks', { tint: 0xc9b9a6 }),
    planks: pbr('wooden_planks'),
    metal: pbr('metal_plate'),
    grate: pbr('metal_grate_rusty'),
    rust: pbr('rusty_metal_02'),
    rustSheet: pbr('rusty_metal_sheet'),
    greenRust: pbr('green_metal_rust'),
    gravel: pbr('gravel_floor'),
    dirt: pbr('forest_ground_04'),
    redSand: pbr('red_sand', { tint: 0xc0624a }),
    sand: pbr('coast_sand_01'),
    beige: pbr('beige_wall_001', { grime: 0.8 }),
    darkWood: pbr('dark_wood'),
    oak: pbr('oak_wood_planks'),
    stone: pbr('rough_concrete', { tint: 0xc8c2b6 }),
    containers: [0xa4322a, 0x2f5f8a, 0x2f7a4a, 0xc0702a, 0x7d7f84, 0x8a2f5e, 0xc9b23a, 0x1f2d4f, 0xd9d6cc].map((c) => pbrPainted('container_side', c, { metalness: 0.35 })),
    yellow: flat(0xd8a51c, 0.45, 0.6),
    redPaint: flat(0xb02a22, 0.5, 0.4),
    whitePaint: flat(0xe8e8e4, 0.5, 0.3),
    bluePaint: flat(0x1f3f6b, 0.45, 0.4),
    darkSteel: flat(0x2a2d31, 0.35, 0.85),
    safe: flat(0x4c5a52, 0.45, 0.55),
    trim: flat(0xd8d4cb, 0.6, 0.05),
    darkTrim: flat(0x34383c, 0.5, 0.4),
    railing: flat(0x3c3f42, 0.5, 0.7),
    ceiling: flat(0xe9e7e1, 0.9, 0),
    hullBlue: pbrPainted('metal_plate', 0x355a8f, { metalness: 0.12, macro: 1.2 }),
    tankWhite: tankPaint(),
    hullRed: pbrPainted('metal_plate', 0xa02a24, { metalness: 0.1, macro: 1.2 }),
    white: flat(0xeeeeea, 0.5, 0.1),
    grassField: flat(0x4f7a32, 0.95, 0),
    lineWhite: flat(0xf2f2ee, 0.7, 0),
  };
}
export type Mats = ReturnType<typeof makeMaterials>;

export interface Ctx {
  sb: StaticBuilder;
  props: PropInstancer;
  rng: Rng;
  M: Mats;
  dyn: THREE.Group; // non-merged objects (flags etc.)
  loot: LootSpot[];
  zones: AIZone[];
  doors: Door[];
  trees: { pines: TreePoint[]; broad: TreePoint[] };
  bare: [number, number, number, number][]; // rects with no grass / trees
  ground: (x: number, z: number) => number;
  prop: (name: string, x: number, z: number, rotY?: number, y?: number, scale?: number, collide?: boolean) => number;
  lootAt: (type: ContainerType, zone: string, x: number, z: number, rotY?: number, y?: number) => void;
  bareRect: (x0: number, z0: number, x1: number, z1: number) => void;
}

const VISUAL: Partial<Record<ContainerType, string[]>> = {
  drawer: ['@filing', 'metal_office_desk'], jacket: ['cardboard_box_01'], toolbox: ['metal_tool_chest', 'metal_toolbox'],
  crate: ['wooden_crate_01', 'old_military_crate', '@plasticCrate', 'wooden_crate_02'], filing: ['@filing'], computer: ['metal_office_desk'],
  medbox: ['medical_box'], weaponcrate: ['wooden_military_crate', 'ammo_box'], bookshelf: ['@bookshelf'], locker: [],
  car: [],
};

export function makeCtx(sb: StaticBuilder, props: PropInstancer, rng: Rng, M: Mats, ground: (x: number, z: number) => number): Ctx {
  const ctx: Ctx = {
    sb, props, rng, M, dyn: new THREE.Group(), loot: [], zones: [], doors: [], trees: { pines: [], broad: [] }, bare: [], ground,
    bareRect: (x0, z0, x1, z1) => { ctx.bare.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]); },
    prop: (name, x, z, rotY = 0, y, scale = 1, collide = true) => {
      const t = getProp(name);
      const yy = (y ?? ground(x, z)) - t.box.min.y * scale;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, yy, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)), new THREE.Vector3(scale, scale, scale));
      props.add(name, m);
      if (collide) {
        const size = t.box.getSize(new THREE.Vector3()).multiplyScalar(scale);
        const c = t.box.getCenter(new THREE.Vector3()).multiplyScalar(scale);
        const off = c.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY));
        sb.colliderBox(size.x, size.y, size.z, new THREE.Matrix4().makeRotationY(rotY).setPosition(x + off.x, yy + off.y, z + off.z));
      }
      return yy + t.box.max.y * scale;
    },
    lootAt: (type, zone, x, z, rotY = 0, y) => {
      // everything built for this container also becomes its outline proxy
      const placed: { name: string; matrix: THREE.Matrix4 }[] = [];
      props.capture = placed;
      const geos = sb.captured(() => placeLoot(type, zone, x, z, rotY, y));
      props.capture = null;
      const spot = ctx.loot[ctx.loot.length - 1];
      spot.proxy = outlineProxy(geos, placed.flatMap(({ name, matrix }) => getProp(name).batched.map((p) => ({ geometry: p.geometry, matrix: matrix.clone().multiply(p.local) }))));
    },
  };
  const placeLoot = (type: ContainerType, zone: string, x: number, z: number, rotY: number, y?: number) => {
    const yb = y ?? ground(x, z);
    if (type === 'safe' || type === 'archive') {
      const w = type === 'archive' ? 1.6 : 0.8, h = type === 'archive' ? 1.9 : 1.0;
      const fx = Math.sin(rotY), fz = Math.cos(rotY);
      sb.box(M.safe, w, h, 0.7, { x, y: yb + h / 2, z }, rotY, 1);
      sb.box(M.darkSteel, w - 0.12, h - 0.12, 0.04, { x: x + fx * 0.36, y: yb + h / 2, z: z + fz * 0.36 }, rotY, 1, false);
      const dial = new THREE.CylinderGeometry(0.07, 0.07, 0.05, 20);
      dial.rotateX(Math.PI / 2);
      dial.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY).setPosition(x + fx * 0.4, yb + h * 0.62, z + fz * 0.4));
      sb.add(dial, M.trim, false);
      sb.box(M.trim, 0.05, 0.22, 0.05, { x: x + fx * 0.41 + fz * w * 0.3, y: yb + h * 0.55, z: z + fz * 0.41 - fx * w * 0.3 }, rotY, 1, false);
      if (type === 'archive') sb.box(M.redPaint, w - 0.2, 0.08, 0.02, { x: x + fx * 0.385, y: yb + h - 0.15, z: z + fz * 0.385 }, rotY, 1, false);
      ctx.loot.push({ id: `L${ctx.loot.length}`, type, pos: new THREE.Vector3(x + fx * 0.75, yb + h * 0.6, z + fz * 0.75), zone });
      return;
    }
    if (type === 'locker') {
      const fx = Math.sin(rotY), fz = Math.cos(rotY);
      sb.box(M.bluePaint, 0.6, 1.9, 0.5, { x, y: yb + 0.95, z }, rotY, 1);
      for (let k = 0; k < 4; k++) sb.box(M.darkSteel, 0.3, 0.02, 0.01, { x: x + fx * 0.255, y: yb + 1.6 + k * 0.05, z: z + fz * 0.255 }, rotY, 1, false);
      sb.box(M.darkSteel, 0.03, 0.12, 0.03, { x: x + fx * 0.26 + fz * 0.2, y: yb + 1.0, z: z + fz * 0.26 - fx * 0.2 }, rotY, 1, false);
      ctx.loot.push({ id: `L${ctx.loot.length}`, type, pos: new THREE.Vector3(x + fx * 0.6, yb + 1.1, z + fz * 0.6), zone });
      return;
    }
    const vis = VISUAL[type] ?? [];
    let top = yb + 1;
    if (vis.length) {
      const v = pick(rng, vis);
      if (v === '@filing') top = yb + filingCabinet(sb, x, yb, z, rotY);
      else if (v === '@bookshelf') top = yb + bookshelf(sb, x, yb, z, rotY);
      else if (v === '@plasticCrate') top = yb + plasticCrate(sb, x, yb, z, rotY);
      else top = ctx.prop(v, x, z, rotY, yb);
      if (type === 'computer') laptop(sb, x, top, z, rotY + Math.PI);
      if (type === 'medbox' && top - yb < 0.5) top = yb + 0.4;
    }
    ctx.loot.push({ id: `L${ctx.loot.length}`, type, pos: new THREE.Vector3(x, Math.max(top - 0.25, yb + 0.35), z), zone });
  };
  return ctx;
}

/** White painted steel for storage tanks: plate seams and faint weathering streaks running down from the top. */
function tankPaint() {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const map = canvasTexture(512, (c, s) => {
    c.fillStyle = '#e6e9e5';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) {
      const x = rnd() * s, w = 2 + rnd() * 9, len = s * (0.15 + rnd() * 0.6);
      const gr = c.createLinearGradient(0, 0, 0, len);
      gr.addColorStop(0, `rgba(112,98,78,${0.05 + rnd() * 0.12})`);
      gr.addColorStop(1, 'rgba(112,98,78,0)');
      c.fillStyle = gr;
      c.fillRect(x, 0, w, len);
    }
    c.fillStyle = 'rgba(70,74,72,0.35)';
    for (let k = 0; k < 4; k++) c.fillRect(0, (k * s) / 4, s, 2);
    for (let k = 0; k < 4; k++) c.fillRect(((k + (k % 2) * 0.5) * s) / 4, 0, 2, s);
  });
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.08 });
  addMacro(m, 0.6, 0.7);
  return m;
}
