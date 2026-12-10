import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Models built in Blender by the scripts in tools/blender/models (`npm run models`), exported as GLB into
 * public/assets/models/blender. They are loaded once at start-up; materials are swapped by name at runtime.
 */
const loader = new GLTFLoader();
const scenes = new Map<string, THREE.Group>();
export const BLENDER_MODELS = ['hand', 'knife_edge', 'knife_crescent', 'soldier_kit', 'soldier_body'] as const;
export type BlenderModel = (typeof BLENDER_MODELS)[number];

export async function loadBlenderModels() {
  await Promise.all(BLENDER_MODELS.map(async (name) => {
    const gltf = await loader.loadAsync(`/assets/models/blender/${name}.glb`);
    scenes.set(name, gltf.scene);
  }));
}

/** The loaded scene (one instance: callers own it). */
export function blenderScene(name: BlenderModel): THREE.Group {
  const s = scenes.get(name);
  if (!s) throw new Error(`Blender model ${name} is not loaded`);
  return s;
}

/** Replaces every mesh material by the one `pick` returns for its Blender material name. */
export function swapMaterials(root: THREE.Object3D, pick: (name: string) => THREE.Material) {
  const cache = new Map<string, THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const name = (m.material as THREE.Material).name;
    let mat = cache.get(name);
    if (!mat) cache.set(name, (mat = pick(name)));
    m.material = mat;
  });
}
