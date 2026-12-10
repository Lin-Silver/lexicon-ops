import * as THREE from 'three';
import { StaticBuilder } from './builder';
import { buildTerrain, buildWater, buildGrass, terrainHeight } from './terrain';
import { CollisionWorld } from './collision';
import { loadProp, PropInstancer } from '../render/assets';
import { outlineProxy } from '../render/highlight';
import { mulberry32 } from '../core/rng';
import type { ContainerType } from '../items/loot';
import { makeCtx, makeMaterials } from './ctx';
import { buildRoads } from './areas/roads';
import { academyHall, library, cafeteriaAndParking, dormitory, constructionSite, workshopAndSports } from './areas/campus';
import { buildPort } from './areas/port';
import { northGate, barracksAndDepot, radioTower, perimeterAndNature } from './areas/outskirts';
import { motorPool, staffHousing, pumpStation, hallGrounds, groves } from './areas/fringe';
import { buildTrees } from './vegetation';
import { isBuilt } from './layout';
import { LIGHT_POINTS } from './structures';

export interface LootSpot { id: string; type: ContainerType; pos: THREE.Vector3; zone: string; proxy?: THREE.Object3D /** outline shape */ }
export interface Extraction { id: string; name: string; cn: string; pos: THREE.Vector3; radius: number; conditional?: boolean }
export interface Door { id: string; box: THREE.Box3; mesh: THREE.Mesh; open: boolean; requires: string; slide: THREE.Vector3 }
export interface AIZone { id: string; name: string; center: THREE.Vector3; radius: number; guards: number; boss?: boolean; points: THREE.Vector3[] }
export interface MapData {
  root: THREE.Group;
  collision: CollisionWorld;
  navGeos: THREE.BufferGeometry[];
  loot: LootSpot[];
  extractions: Extraction[];
  doors: Door[];
  zones: AIZone[];
  spawns: THREE.Vector3[];
  terminal: THREE.Vector3;
  keycardSpot: THREE.Vector3;
  lights: THREE.Vector3[];
  /** Area shown by the map screen (defaults to the Harbor's) and the map's name there. */
  view?: { cx: number; cz: number; half: number; name: string; cn: string };
  update: (t: number) => void;
}

const PROPS = [
  'Barrel_01', 'GreenChair_01', 'Sofa_01', 'Television_01', 'WoodenTable_01', 'ammo_box', 'barrel_03', 'bench_vice_01',
  'cardboard_box_01', 'cement_bag', 'covered_car', 'drill_press_01', 'exterior_aircon_unit',
  'hanging_industrial_lamp', 'korean_fire_extinguisher_01', 'lateral_sea_marker', 'life_jacket', 'lifebuoy', 'medical_box', 'metal_jerrycan',
  'metal_office_desk', 'metal_tool_chest', 'metal_toolbox', 'ocean_buoy', 'office_notepads', 'old_military_crate', 'old_tyre', 'overhead_crane',
  'painted_wooden_cabinet', 'portable_generator', 'portable_welding_cart', 'propane_tank',
  'rollershutter_door', 'security_camera_01', 'security_camera_02', 'security_light', 'small_lpg_tank', 'steel_frame_shelves_02',
  'street_lamp_01', 'tool_cart', 'vintage_crutches_01', 'wall_clock', 'wheelchair_01',
  'wooden_crate_01', 'wooden_crate_02', 'wooden_military_crate', 'worn_metal_rack',
];

export async function buildHarbor(onProgress?: (p: number, label: string) => void, vegetation = 1): Promise<MapData> {
  let loaded = 0;
  await Promise.all(PROPS.map((p) => loadProp(p).then(() => onProgress?.(++loaded / PROPS.length, p))));

  const root = new THREE.Group();
  const sb = new StaticBuilder();
  const props = new PropInstancer();
  const rng = mulberry32(20261122);
  const M = makeMaterials();
  const ground = (x: number, z: number) => terrainHeight(x, z);
  const ctx = makeCtx(sb, props, rng, M, ground);
  LIGHT_POINTS.length = 0;

  const terrain = buildTerrain();
  root.add(terrain);
  sb.addCollider(terrain.geometry);
  const water = buildWater();
  root.add(water.mesh);

  // districts
  buildRoads(ctx);
  academyHall(ctx);
  library(ctx);
  cafeteriaAndParking(ctx);
  dormitory(ctx);
  constructionSite(ctx);
  workshopAndSports(ctx);
  buildPort(ctx);
  northGate(ctx);
  barracksAndDepot(ctx);
  const tower = radioTower(ctx);
  motorPool(ctx);
  staffHousing(ctx);
  pumpStation(ctx);
  hallGrounds(ctx);
  groves(ctx, vegetation);
  perimeterAndNature(ctx, vegetation);

  // grass fields everywhere that is not built on
  const grassPts: { x: number; y: number; z: number }[] = [];
  const target = Math.round(80000 * vegetation);
  for (let i = 0; i < target * 2 && grassPts.length < target; i++) {
    const x = -190 + rng() * 300, z = -190 + rng() * 380;
    if (x > 104 || isBuilt(x, z, 0.8) || ctx.bare.some(([a, b, c, d]) => x > a && x < c && z > b && z < d)) continue;
    const y = ground(x, z);
    if (y < -0.3) continue;
    const slope = Math.abs(ground(x + 1, z) - y) + Math.abs(ground(x, z + 1) - y);
    if (slope > 0.45) continue;
    grassPts.push({ x, y, z });
  }
  const grass = buildGrass(grassPts);
  root.add(grass.mesh);
  const trees = buildTrees(ctx.trees.pines, ctx.trees.broad);
  root.add(trees.group);

  // map borders
  for (const [x, z, w, d] of [[0, -245, 520, 2], [0, 245, 520, 2], [-245, 0, 2, 520], [205, 0, 2, 520]] as const)
    sb.colliderBox(w, 80, d, new THREE.Matrix4().setPosition(x, 20, z));

  // a car-trunk container outlines the vehicle it belongs to
  for (const spot of ctx.loot) {
    if (spot.proxy || spot.type !== 'car') continue;
    let best: (typeof sb.vehicles)[number] | null = null, bestD = 2.6;
    for (const v of sb.vehicles) { const d = v.box.distanceToPoint(spot.pos); if (d < bestD) { bestD = d; best = v; } }
    if (best) spot.proxy = outlineProxy(best.geos, []);
  }
  sb.vehicles.length = 0;
  sb.build(root);
  props.build(root);
  root.add(ctx.dyn);
  const collision = new CollisionWorld(sb.colliders);

  const extractions: Extraction[] = [
    { id: 'pier', name: 'Pier Boat', cn: '码头快艇', pos: new THREE.Vector3(184, 0.3, 20), radius: 4 },
    { id: 'gate', name: 'North Gate', cn: '北门', pos: new THREE.Vector3(20, 0.03, -168), radius: 5 },
    { id: 'tower', name: 'Radio Tower', cn: '无线电塔', pos: new THREE.Vector3(tower.tx + 7, tower.ty, tower.tz + 5), radius: 4.5, conditional: true },
  ];
  const spawns = [new THREE.Vector3(-150, 0, 128), new THREE.Vector3(-150, 0, -40), new THREE.Vector3(60, 0, 140), new THREE.Vector3(-150, 0, -140)]
    .map((v) => v.setY(ground(v.x, v.z) + 0.2));

  const flags = ctx.dyn.children.filter((o) => o.name === 'flag') as THREE.Mesh[];
  const flagBase = flags.map((f) => (f.geometry.getAttribute('position') as THREE.BufferAttribute).array.slice());
  const glow = ctx.dyn.getObjectByName('towerGlow') as THREE.Mesh | undefined;
  return {
    root, collision, navGeos: sb.colliders, loot: ctx.loot, extractions, doors: ctx.doors, zones: ctx.zones, spawns, terminal: tower.terminal,
    keycardSpot: new THREE.Vector3(-58, 3.6 + 0.9, -34.5),
    lights: [...LIGHT_POINTS],
    update: (t) => {
      water.update(t);
      grass.update(t);
      trees.update(t);
      if (glow) (glow.material as THREE.MeshStandardMaterial).emissiveIntensity = Math.sin(t * 3) > 0 ? 8 : 0.5;
      // flag ripple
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
