import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasTexture } from '../render/materials';
import { leafMaterial, needleMaterial } from './signs';
import { mulberry32 } from '../core/rng';

/** Keeps foliage normals on back faces (no flip) so cards are lit softly from both sides. */
function foliageShader(m: THREE.MeshStandardMaterial, wind: { value: number }, sway = 0.08) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 fw = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          fw = instanceMatrix * fw;
        #endif
        float fh = max(0.0, position.y - 1.5);
        float fs = sin(uTime * 1.3 + fw.x * 0.21 + fw.z * 0.17) * 0.6 + sin(uTime * 2.7 + fw.x * 0.5 + position.y) * 0.25;
        transformed.x += fs * ${sway.toFixed(3)} * fh * 0.15;
        transformed.z += fs * ${(sway * 0.6).toFixed(3)} * fh * 0.15;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  m.customProgramCacheKey = () => `foliage${sway}`;
}

function card(w: number, l: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, l, 1, 2);
  g.translate(0, -l / 2, 0); // hangs from origin along -y (texture top = branch base)
  return g;
}

/** Sets normals pointing away from a centre (soft volumetric foliage lighting). */
function sphericalNormals(g: THREE.BufferGeometry, center: THREE.Vector3, upBias = 0.5) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(center);
    v.y += upBias * Math.max(0.5, v.length());
    v.normalize();
    nor.set([v.x, v.y, v.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
}

function pineGeometry(seed: number) {
  const rng = mulberry32(seed);
  const H = 10 + rng() * 4;
  const trunk = new THREE.CylinderGeometry(0.05, 0.28, H, 8, 4);
  trunk.translate(0, H / 2, 0);
  const cards: THREE.BufferGeometry[] = [];
  const base = 2 + rng() * 0.8;
  let rot = rng() * 6;
  for (let y = base; y < H - 0.3; y += 0.5 + rng() * 0.15) {
    const t = (y - base) / (H - base);
    const L = 0.5 + 2.6 * Math.pow(1 - t, 0.95) * (0.85 + rng() * 0.3);
    const k = t > 0.8 ? 4 : 7;
    rot += 0.6 + rng() * 0.4;
    for (let i = 0; i < k; i++) {
      const a = rot + (i / k) * Math.PI * 2;
      for (const twist of [0, Math.PI / 2]) {
        const c = card(L * 0.55, L);
        c.rotateY(twist);
        c.rotateZ(Math.PI / 2 - 0.3 - rng() * 0.25); // branch points outward and droops
        c.rotateY(a);
        c.translate(0, y, 0);
        cards.push(c);
      }
    }
  }
  // top tuft
  for (let i = 0; i < 3; i++) { const c = card(0.6, 1.2); c.rotateY((i * Math.PI) / 3); c.rotateX(Math.PI); c.translate(0, H - 0.4, 0); cards.push(c); }
  const foliage = mergeGeometries(cards.map((c) => c.toNonIndexed()))!;
  sphericalNormals(foliage, new THREE.Vector3(0, H * 0.45, 0), 0.6);
  return { trunk, foliage, height: H };
}

function broadleafGeometry(seed: number) {
  const rng = mulberry32(seed);
  const H = 4.5 + rng() * 2;
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, H, 8, 3);
  trunk.translate(0, H / 2, 0);
  parts.push(trunk);
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.05, 0.12, 2.6, 6);
    b.translate(0, 1.3, 0);
    b.rotateZ(0.6 + rng() * 0.3);
    b.rotateY((i / 4) * Math.PI * 2 + rng());
    b.translate(0, H * 0.7, 0);
    parts.push(b);
  }
  const wood = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  const center = new THREE.Vector3(0, H + 1.6, 0);
  const cards: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 26; i++) {
    const u = rng() * Math.PI * 2, v = Math.acos(2 * rng() - 1);
    const r = 0.55 + rng() * 0.45;
    const p = new THREE.Vector3(Math.sin(v) * Math.cos(u) * 3.0 * r, Math.cos(v) * 2.3 * r, Math.sin(v) * Math.sin(u) * 3.0 * r).add(center);
    const size = 1.8 + rng() * 1.2;
    for (let k = 0; k < 3; k++) {
      const c = new THREE.PlaneGeometry(size, size);
      c.rotateX(k === 0 ? -Math.PI / 2 : 0);
      c.rotateY(k * (Math.PI / 3) + rng());
      c.translate(p.x, p.y, p.z);
      cards.push(c);
    }
  }
  const foliage = mergeGeometries(cards.map((c) => c.toNonIndexed()))!;
  sphericalNormals(foliage, center, 0.35);
  return { trunk: wood, foliage, height: H + 4 };
}

const barkTex = () => canvasTexture(256, (ctx, s) => {
  ctx.fillStyle = '#4a3b2d'; ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(${15 + Math.random() * 50},${12 + Math.random() * 35},${8 + Math.random() * 20},0.55)`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 4, 8 + Math.random() * 40);
  }
});

export interface TreePoint { x: number; y: number; z: number; s: number; rot?: number }

/** Builds instanced conifers and broadleaf trees; returns the group and a wind-update hook. */
export function buildTrees(pines: TreePoint[], broad: TreePoint[]) {
  const group = new THREE.Group();
  const wind = { value: 0 };
  const bark = new THREE.MeshStandardMaterial({ map: barkTex(), roughness: 0.95 });
  bark.map!.repeat.set(2, 4);
  const needles = needleMaterial().clone();
  needles.color.set(0xb4c2a0);
  foliageShader(needles, wind, 0.05);
  const leaves = leafMaterial().clone();
  leaves.color.set(0xc8d0a8);
  foliageShader(leaves, wind, 0.09);

  const addSet = (pts: TreePoint[], variants: { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry }[], fol: THREE.Material, hueBase: number) => {
    // bucket by variant and 80 m cell so instanced trees are frustum-culled per chunk
    const buckets = new Map<string, { v: number; pts: TreePoint[] }>();
    pts.forEach((p, i) => {
      const v = i % variants.length;
      const key = `${v}|${Math.floor(p.x / 120)},${Math.floor(p.z / 120)}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { v, pts: [] }));
      b.pts.push(p);
    });
    for (const { v, pts: mine } of buckets.values()) {
      const vr = variants[v];
      const tm = new THREE.InstancedMesh(vr.trunk, bark, mine.length);
      const fm = new THREE.InstancedMesh(vr.foliage, fol, mine.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      mine.forEach((p, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rot ?? Math.random() * Math.PI * 2);
        m.compose(new THREE.Vector3(p.x, p.y - 0.15, p.z), q, new THREE.Vector3(p.s, p.s * (0.9 + Math.random() * 0.2), p.s));
        tm.setMatrixAt(i, m);
        fm.setMatrixAt(i, m);
        fm.setColorAt(i, c.setHSL(hueBase + Math.random() * 0.05, 0.3 + Math.random() * 0.2, 0.55 + Math.random() * 0.2));
      });
      for (const im of [tm, fm]) { im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); group.add(im); }
    }
  };
  addSet(pines, [pineGeometry(1), pineGeometry(2), pineGeometry(3)], needles, 0.24);
  addSet(broad, [broadleafGeometry(11), broadleafGeometry(12), broadleafGeometry(13)], leaves, 0.2);
  return { group, update: (t: number) => { wind.value = t; } };
}

let hedgeMat: THREE.MeshStandardMaterial | null = null;
/** Opaque dense-leaf material for clipped hedges. */
export function hedgeMaterial() {
  if (hedgeMat) return hedgeMat;
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#24361c'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = `hsl(${88 + Math.random() * 30},${35 + Math.random() * 25}%,${14 + Math.random() * 26}%)`;
      ctx.save(); ctx.translate(Math.random() * s, Math.random() * s); ctx.rotate(Math.random() * 6);
      ctx.beginPath(); ctx.ellipse(0, 0, 6, 3, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  });
  hedgeMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
  return hedgeMat;
}
