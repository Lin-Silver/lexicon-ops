import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SHADOW_CLOSE_LAYER, SHADOW_NEAR_LAYER } from './renderer';

const gltfLoader = new GLTFLoader();

export interface PropPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  local: THREE.Matrix4; // part transform relative to prop root
  name: string;
}
export interface PropTemplate {
  name: string;
  parts: PropPart[];
  /** The parts merged per material (one draw call per material); used for instanced placement. */
  batched: PropPart[];
  box: THREE.Box3; // bounds in prop space
  root: THREE.Object3D;
}

const templates = new Map<string, PropTemplate>();

export async function loadProp(name: string): Promise<PropTemplate> {
  const cached = templates.get(name);
  if (cached) return cached;
  const gltf = await gltfLoader.loadAsync(`/assets/models/${name}/${name}.gltf`);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const parts: PropPart[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (mat.map) mat.map.anisotropy = 8;
    parts.push({ geometry: m.geometry, material: mat, local: m.matrixWorld.clone(), name: m.name });
  });
  const box = new THREE.Box3().setFromObject(root);
  const t = { name, parts, batched: batchParts(parts), box, root };
  templates.set(name, t);
  return t;
}

/** Merges the parts that share a material into one geometry each, with the part transforms baked in. */
function batchParts(parts: PropPart[]): PropPart[] {
  const byMat = new Map<THREE.Material, PropPart[]>();
  for (const p of parts) {
    let arr = byMat.get(p.material);
    if (!arr) byMat.set(p.material, (arr = []));
    arr.push(p);
  }
  const out: PropPart[] = [];
  for (const [material, ps] of byMat) {
    // mirrored parts would need their winding flipped: keep them (and lone parts) as they are
    const mergeable = ps.filter((p) => p.local.determinant() > 0 && !Object.keys(p.geometry.morphAttributes).length);
    const sig = (g: THREE.BufferGeometry) => `${Object.keys(g.attributes).sort().join()}|${!!g.index}`;
    const groups = new Map<string, PropPart[]>();
    for (const p of mergeable) {
      const k = sig(p.geometry);
      let arr = groups.get(k);
      if (!arr) groups.set(k, (arr = []));
      arr.push(p);
    }
    const merged = new Set<PropPart>();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const geo = mergeGeometries(g.map((p) => p.geometry.clone().applyMatrix4(p.local)), false);
      if (!geo) continue;
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      out.push({ geometry: geo, material, local: new THREE.Matrix4(), name: g.map((p) => p.name).join('+') });
      for (const p of g) merged.add(p);
    }
    for (const p of ps) if (!merged.has(p)) out.push(p);
  }
  return out;
}

export const getProp = (name: string) => {
  const t = templates.get(name);
  if (!t) throw new Error(`Prop not loaded: ${name}`);
  return t;
};

/** Collects prop placements and turns them into one InstancedMesh per prop part. */
/** Props that only appear indoors: they never receive direct sun, so they skip the shadow passes. */
const INDOOR = new Set([
  'metal_office_desk', 'GreenChair_01', 'Sofa_01', 'painted_wooden_cabinet', 'Television_01', 'wall_clock', 'office_notepads',
  'korean_fire_extinguisher_01', 'wheelchair_01', 'vintage_crutches_01', 'worn_metal_rack', 'steel_frame_shelves_02', 'tool_cart',
  'drill_press_01', 'portable_welding_cart', 'bench_vice_01', 'hanging_industrial_lamp', 'overhead_crane', 'WoodenTable_01', 'medical_box',
]);

export class PropInstancer {
  /** placements per prop, bucketed into spatial cells so instanced meshes can be culled */
  private placements = new Map<string, THREE.Matrix4[]>();
  static CELL = 64;

  /** While set, every placement is also recorded here (shapes for the container outlines). */
  capture: { name: string; matrix: THREE.Matrix4 }[] | null = null;

  add(name: string, matrix: THREE.Matrix4) {
    this.capture?.push({ name, matrix: matrix.clone() });
    const p = new THREE.Vector3().setFromMatrixPosition(matrix);
    const key = `${name}|${Math.floor(p.x / PropInstancer.CELL)},${Math.floor(p.z / PropInstancer.CELL)}`;
    let arr = this.placements.get(key);
    if (!arr) this.placements.set(key, (arr = []));
    arr.push(matrix.clone());
  }

  build(parent: THREE.Object3D, shadows = true) {
    const tmp = new THREE.Matrix4();
    for (const [key, mats] of this.placements) {
      const name = key.split('|')[0];
      const t = getProp(name);
      // small props do not need to cast shadows into the far cascades
      const size = t.box.getSize(new THREE.Vector3()).length();
      for (const part of t.batched) {
        const im = new THREE.InstancedMesh(part.geometry, part.material, mats.length);
        mats.forEach((m, i) => im.setMatrixAt(i, tmp.multiplyMatrices(m, part.local)));
        im.castShadow = shadows && size > 0.35 && !INDOOR.has(name);
        im.receiveShadow = true;
        im.userData.indoor = INDOOR.has(name);
        // shadow detail: small props only cast into the nearest cascades, where their shadows are visible
        if (im.castShadow && size < 3) im.layers.set(size < 0.9 ? SHADOW_CLOSE_LAYER : SHADOW_NEAR_LAYER);
        im.computeBoundingSphere();
        im.name = `prop:${name}`;
        parent.add(im);
      }
    }
  }
}

/** Clones a prop as a regular object (for dynamic things like weapons or interactables). */
export function cloneProp(name: string): THREE.Object3D {
  const t = getProp(name);
  const g = new THREE.Group();
  for (const p of t.batched) {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.matrixAutoUpdate = false;
    m.matrix.copy(p.local);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}
