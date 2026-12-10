import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Accumulates static geometry grouped by material and merges it into few draw calls.
 * Also collects collision triangles for the BVH.
 */
export class StaticBuilder {
  /** Geometry is merged per material, shadow flag and spatial cell so frustum culling still works (camera and shadow cascades). */
  private groups = new Map<string, { mat: THREE.Material; shadow: boolean; geos: THREE.BufferGeometry[] }>();
  readonly colliders: THREE.BufferGeometry[] = [];
  static CELL = 96;

  private vcMats = new Map<string, THREE.MeshStandardMaterial>();
  /** While set, every geometry added is also recorded here (shapes for the container outlines). */
  private capture: THREE.BufferGeometry[] | null = null;
  /** Vehicles placed so far, so a car-trunk container can outline its car. */
  readonly vehicles: { box: THREE.Box3; geos: THREE.BufferGeometry[] }[] = [];

  /** Runs `fn` and returns the geometry it added (an enclosing capture gets it too). */
  captured(fn: () => void): THREE.BufferGeometry[] {
    const outer = this.capture, list: THREE.BufferGeometry[] = [];
    this.capture = list;
    try { fn(); } finally { this.capture = outer; }
    outer?.push(...list);
    return list;
  }

  /** Records what `fn` builds as one vehicle. */
  vehicle(fn: () => void) {
    const geos = this.captured(fn);
    const box = new THREE.Box3();
    for (const g of geos) { if (!g.boundingBox) g.computeBoundingBox(); box.union(g.boundingBox!); }
    this.vehicles.push({ box, geos });
  }

  /** Plain untextured opaque standard materials are folded into shared vertex-colour materials (fewer draw calls). */
  private fold(geo: THREE.BufferGeometry, mat: THREE.Material): [THREE.BufferGeometry, THREE.Material] {
    const m = mat as THREE.MeshStandardMaterial;
    const plain = m.isMeshStandardMaterial && !(m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial && !m.map && !m.normalMap && !m.transparent
      && !m.alphaTest && m.emissive.getHex() === 0 && m.side === THREE.FrontSide && !m.vertexColors && m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile;
    if (!plain) return [geo, mat];
    // painted lines and other markings keep their depth offset, or they flicker against the surface they lie on
    const po = m.polygonOffset ? `|po${m.polygonOffsetFactor},${m.polygonOffsetUnits}` : '';
    const key = `${Math.round(m.roughness * 10)}|${Math.round(m.metalness * 10)}|${m.envMapIntensity}${po}`;
    let vm = this.vcMats.get(key);
    if (!vm) {
      vm = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: Math.round(m.roughness * 10) / 10, metalness: Math.round(m.metalness * 10) / 10, envMapIntensity: m.envMapIntensity,
        polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits,
      });
      vm.name = `vc:${key}`;
      this.vcMats.set(key, vm);
    }
    const g = geo.index ? geo.toNonIndexed() : geo;
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return [g, vm];
  }

  add(geo0: THREE.BufferGeometry, mat0: THREE.Material, collide = true, castShadow = true) {
    this.capture?.push(geo0);
    const [geo, mat] = this.fold(geo0, mat0);
    if (!geo.boundingBox) geo.computeBoundingBox();
    const c = geo.boundingBox!.getCenter(new THREE.Vector3());
    const key = `${mat.uuid}|${castShadow ? 1 : 0}|${Math.floor(c.x / StaticBuilder.CELL)},${Math.floor(c.z / StaticBuilder.CELL)}`;
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = { mat, shadow: castShadow, geos: [] }));
    g.geos.push(geo);
    if (collide) this.addCollider(geo);
  }

  addCollider(geo: THREE.BufferGeometry) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', geo.getAttribute('position').clone());
    if (geo.index) g.setIndex(geo.index.clone());
    this.colliders.push(g.index ? g.toNonIndexed() : g);
  }

  /** Invisible collision box (e.g. for props, map borders). */
  colliderBox(w: number, h: number, d: number, m: THREE.Matrix4) {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g.applyMatrix4(m);
    this.colliders.push(g);
  }

  /**
   * Box with world-scaled UVs so textures keep a constant texel density.
   * texSize: metres covered by one texture repeat.
   */
  box(mat: THREE.Material, w: number, h: number, d: number, pos: THREE.Vector3Like, rotY = 0, texSize = 2, collide = true, castShadow = true) {
    const g = worldBox(w, h, d, texSize, pos.x + pos.z * 0.37);
    const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(pos.x, pos.y, pos.z);
    g.applyMatrix4(m);
    this.add(g, mat, collide, castShadow);
    return g;
  }

  build(parent: THREE.Object3D) {
    for (const { mat, shadow, geos } of this.groups.values()) {
      const merged = mergeGeometries(geos.map(normalizeAttrs), false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
    this.groups.clear();
  }
}

function normalizeAttrs(g: THREE.BufferGeometry) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) out.deleteAttribute(name);
  if (!out.getAttribute('uv')) out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((out.getAttribute('position').count) * 2), 2));
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  return out;
}

/** BoxGeometry whose UVs are scaled by the face size in metres. */
export function worldBox(w: number, h: number, d: number, texSize = 2, offset = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const spans: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * spans[f][0]) / texSize + offset * 0.13, (uv.getY(i) * spans[f][1]) / texSize);
    }
  }
  return g;
}

export interface Opening { at: number; width: number; bottom: number; top: number }

/**
 * Builds a straight wall from (x0,z0) to (x1,z1) with rectangular openings (doors / windows).
 * `at` is the opening centre distance from the wall start.
 */
export function wall(sb: StaticBuilder, mat: THREE.Material, x0: number, z0: number, x1: number, z1: number,
  y0: number, height: number, thick: number, openings: Opening[] = [], texSize = 2.5) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const dirX = (x1 - x0) / len, dirZ = (z1 - z0) / len;
  const rot = -Math.atan2(dirZ, dirX);
  const piece = (a: number, b: number, yb: number, yt: number) => {
    if (b - a < 0.01 || yt - yb < 0.01) return;
    const c = (a + b) / 2, cy = y0 + (yb + yt) / 2;
    // Texture coordinates come from the distance along the wall and the world height, so the pattern (corrugation,
    // brick courses) runs on unbroken from piece to piece round the openings and from floor to floor.
    const g = worldBox(b - a, yt - yb, thick, texSize);
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const f = Math.floor(i / 4); // BoxGeometry faces: +x, -x, +y, -y, +z, -z
      const s = c + pos.getX(i), h = cy + pos.getY(i), d = pos.getZ(i);
      if (f === 4) uv.setXY(i, s / texSize, h / texSize);
      else if (f === 5) uv.setXY(i, -s / texSize, h / texSize);
      else if (f === 2 || f === 3) uv.setXY(i, s / texSize, d / texSize);
      else uv.setXY(i, (f === 0 ? -d : d) / texSize, h / texSize);
    }
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition(x0 + dirX * c, cy, z0 + dirZ * c));
    sb.add(g, mat);
  };
  const ops = [...openings].sort((p, q) => p.at - q.at);
  let cursor = 0;
  for (const o of ops) {
    const a = o.at - o.width / 2, b = o.at + o.width / 2;
    piece(cursor, a, 0, height);
    piece(a, b, 0, o.bottom);
    piece(a, b, o.top, height);
    cursor = b;
  }
  piece(cursor, len, 0, height);
}
