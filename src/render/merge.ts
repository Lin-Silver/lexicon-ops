import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Merges the direct Mesh children of a group that share a material into one mesh each
 * (children keep their local transforms baked in). Sub-groups are merged recursively.
 */
const vcCache = new Map<string, THREE.MeshStandardMaterial>();
/** Plain untextured materials become vertex colours on a shared material so more parts merge. */
function foldPlain(m: THREE.Mesh, single: boolean) {
  const mat = m.material as THREE.MeshStandardMaterial;
  if (!mat.isMeshStandardMaterial || mat.map || mat.transparent || mat.emissive.getHex() !== 0 || (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return;
  // `single`: one shared satin material for everything plain (characters seen from a distance)
  const rough = single ? 0.7 : Math.round(mat.roughness * 5) / 5, metal = single ? 0.1 : Math.round(mat.metalness * 5) / 5;
  const key = `${rough}|${metal}`;
  let vm = vcCache.get(key);
  if (!vm) { vm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal }); vcCache.set(key, vm); }
  const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  m.geometry = g;
  m.material = vm;
}

export function mergeChildren(group: THREE.Object3D, fold = false, single = false) {
  for (const c of [...group.children]) if (!(c as THREE.Mesh).isMesh && c.children.length) mergeChildren(c, fold, single);
  if (fold) for (const c of group.children) if ((c as THREE.Mesh).isMesh && !(c as THREE.InstancedMesh).isInstancedMesh) foldPlain(c as THREE.Mesh, single);
  const byMat = new Map<THREE.Material, THREE.Mesh[]>();
  for (const c of group.children) {
    const m = c as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || (m as unknown as THREE.Sprite).isSprite) continue;
    let arr = byMat.get(m.material as THREE.Material);
    if (!arr) byMat.set(m.material as THREE.Material, (arr = []));
    arr.push(m);
  }
  for (const [mat, meshes] of byMat) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => {
      if (m.matrixAutoUpdate) m.updateMatrix(); // props carry a baked matrix with matrixAutoUpdate off
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
      if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
      g.applyMatrix4(m.matrix);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const out = new THREE.Mesh(merged, mat);
    out.castShadow = meshes.some((m) => m.castShadow);
    out.receiveShadow = true;
    out.renderOrder = meshes[0].renderOrder;
    for (const m of meshes) group.remove(m);
    group.add(out);
  }
}

/**
 * Frees the GPU resources skinRig created for one character: its merged geometries and the bone texture.
 * The renderer keeps every uploaded geometry until it is disposed, so a rig removed without this leaks.
 */
export function disposeRig(root: THREE.Object3D) {
  root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    sm.geometry.dispose();
    sm.skeleton.dispose();
  });
}

/**
 * Turns a rig made of rigid parts under animated Object3D "bones" into skinned meshes
 * (one per material, every vertex 100% bound to its bone). Animation keeps rotating the
 * same Object3Ds, but the GPU draws the whole character in one or two calls.
 * A mesh may bring its own smooth weights instead: `skinIndex`/`skinWeight` attributes indexing
 * `mesh.userData.skinBones` (Object3Ds of this rig), with its geometry already in the current pose.
 */
export function skinRig(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const bones: THREE.Object3D[] = [];
  const index = new Map<THREE.Object3D, number>();
  root.traverse((o) => { if (!(o as THREE.Mesh).isMesh) { index.set(o, bones.length); bones.push(o); } });
  const rootInv = root.matrixWorld.clone().invert();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const m of meshes) {
    let p = m.parent;
    while (p && !index.has(p)) p = p.parent;
    const bi = index.get(p!) ?? 0;
    const own = m.userData.skinBones as THREE.Object3D[] | undefined;
    const ownIndex = own && m.geometry.getAttribute('skinIndex'), ownWeight = own && m.geometry.getAttribute('skinWeight');
    // stays indexed (a third of the vertices of a triangle soup); uv only where a texture reads it
    const g = m.geometry.clone();
    if (!g.index) g.setIndex([...Array(g.getAttribute('position').count).keys()]);
    const keep = ['position', 'normal', 'color', 'kind'];
    if ((m.material as THREE.MeshStandardMaterial).map) keep.push('uv');
    for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
    if (keep.includes('uv') && !g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    g.applyMatrix4(rootInv.clone().multiply(m.matrixWorld));
    const n = g.getAttribute('position').count;
    const si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
    if (ownIndex && ownWeight) {
      for (let i = 0; i < n; i++) {
        let left = 255, top = 0;
        for (let k = 0; k < 4; k++) {
          const w = Math.round(ownWeight.getComponent(i, k) * 255);
          si[i * 4 + k] = index.get(own![ownIndex.getComponent(i, k)]) ?? bi;
          sw[i * 4 + k] = Math.min(w, left);
          left -= sw[i * 4 + k];
          if (sw[i * 4 + k] > sw[i * 4 + top]) top = k;
        }
        sw[i * 4 + top] += left; // rounding: the weights still add up to 255
      }
    } else for (let i = 0; i < n; i++) { si[i * 4] = bi; sw[i * 4] = 255; }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
    const mat = m.material as THREE.Material;
    let arr = byMat.get(mat);
    if (!arr) byMat.set(mat, (arr = []));
    arr.push(g);
    m.parent!.remove(m);
  }
  const skeleton = new THREE.Skeleton(bones as THREE.Bone[]);
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const sm = new THREE.SkinnedMesh(merged, mat);
    sm.castShadow = true;
    sm.receiveShadow = true;
    root.add(sm);
    sm.bind(skeleton, root.matrixWorld.clone());
  }
}
