import * as THREE from 'three';
import { pbr, noiseNormalMap, canvasTexture } from '../render/materials';
import { mulberry32 } from '../core/rng';
import { isBuilt } from './layout';

export const WATER_LEVEL = -0.9;
export const BASE = { minX: -158, maxX: 142, minZ: -150, maxZ: 150 };

// --- smooth value noise ---
const perm = (() => {
  const r = mulberry32(1337);
  const p = Array.from({ length: 256 }, (_, i) => i).sort(() => r() - 0.5);
  return [...p, ...p];
})();
const grad = (h: number) => (h & 1 ? 1 : -1) * ((h >> 1) & 1 ? 0.5 : 1);
function noise2(x: number, y: number) {
  const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x), yf = y - Math.floor(y);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = grad(perm[perm[xi] + yi]), b = grad(perm[perm[xi + 1] + yi]);
  const c = grad(perm[perm[xi] + yi + 1]), d = grad(perm[perm[xi + 1] + yi + 1]);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
export function fbm(x: number, y: number, oct = 4) {
  let s = 0, a = 1, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += noise2(x * f, y * f) * a; n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Analytic terrain height: flat base, hills to the W/N/S, sea to the east, a flat road corridor to the north gate. */
export function terrainHeight(x: number, z: number): number {
  const n = fbm(x * 0.011 + 3.1, z * 0.011 - 7.4);
  const outside = Math.max(BASE.minX - x, z - BASE.maxZ, BASE.minZ - z, 0);
  let h = smooth(0, 70, outside) * (16 + 14 * n) + n * 0.28 * (1 - smooth(0, 10, outside));
  // flatten under roads, plazas and buildings (slightly below their surfaces)
  if (outside < 1) {
    if (isBuilt(x, z, 0.8)) h = -0.04;
    else if (isBuilt(x, z, 4)) h = THREE.MathUtils.lerp(-0.04, h, 0.55);
  }
  // north road corridor stays flat
  const corridor = 1 - smooth(7, 14, Math.abs(x - 20));
  h *= 1 - corridor * smooth(BASE.minZ + 5, BASE.minZ - 5, z);
  // radio hill plateau
  const dHill = Math.hypot(x + 172, z - 45);
  h = THREE.MathUtils.lerp(h, 7.5, 1 - smooth(9, 18, dHill));
  // sea
  const sea = smooth(BASE.maxX, BASE.maxX + 22, x);
  return h * (1 - sea) - sea * (7 + 2 * n);
}

export function buildTerrain(size = 680, seg = 340): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 4, pos.getZ(i) / 4);

  const mesh = new THREE.Mesh(geo, terrainMaterial());
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

let terrainMat: THREE.MeshStandardMaterial | null = null;
/** Grass blended with sand near the water and rock on steep slopes (world-space UVs: x, z / 4). Shared by every map. */
export function terrainMaterial(): THREE.MeshStandardMaterial {
  if (terrainMat) return terrainMat;
  const mat = pbr('leafy_grass', { normalScale: 1 }).clone();
  const rock = pbr('rock_face');
  const sand = pbr('coast_sand_01');
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.rockMap = { value: rock.map };
    sh.uniforms.sandMap = { value: sand.map };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D rockMap;\nuniform sampler2D sandMap;\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace('#include <map_fragment>', `
        vec4 gC = texture2D(map, vMapUv);
        vec4 gF = texture2D(map, vWPos.xz / 23.0);
        vec4 rC = texture2D(rockMap, vWPos.xz / 7.0 + vWPos.y / 9.0);
        vec4 sC = texture2D(sandMap, vWPos.xz / 5.0);
        float slope = 1.0 - clamp(vWNorm.y, 0.0, 1.0);
        float rockW = smoothstep(0.16, 0.32, slope);
        float sandW = (1.0 - smoothstep(-0.9, -0.25, vWPos.y)) * (1.0 - rockW);
        vec4 grass = mix(gC, gF, 0.35);
        grass.rgb *= mix(0.78, 1.12, smoothstep(0.2, 0.7, gF.g * 1.6)) * vec3(0.82, 0.98, 0.7);
        vec4 col = mix(mix(grass, sC, sandW), rC, rockW);
        diffuseColor *= col;
      `);
  };
  return (terrainMat = mat);
}

export function buildWater(): { mesh: THREE.Group; update: (t: number) => void } {
  const group = new THREE.Group();
  // bake terrain height around the coast so the shader knows the water depth
  const N = 256, EXT = 340;
  const hdata = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -EXT + (i / (N - 1)) * EXT * 2, z = -EXT + (j / (N - 1)) * EXT * 2;
    hdata[j * N + i] = terrainHeight(x, z);
  }
  const htex = new THREE.DataTexture(hdata, N, N, THREE.RedFormat, THREE.FloatType);
  htex.magFilter = THREE.LinearFilter; htex.minFilter = THREE.LinearFilter;
  htex.needsUpdate = true;
  const nmap = noiseNormalMap(256, 6, 3.0, 7);
  const uTime = { value: 0 };
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x0c3442, roughness: 0.07, metalness: 0, normalMap: nmap, envMapIntensity: 1.15, clearcoat: 0.5, clearcoatRoughness: 0.1,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.uniforms.uHeight = { value: htex };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos2;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWPos2 = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos2;
        uniform float uTime;
        uniform sampler2D uHeight;
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }
        float waterDepth() {
          vec2 uv = (vWPos2.xz + ${EXT.toFixed(1)}) / ${(EXT * 2).toFixed(1)};
          float h = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? -12.0 : texture2D(uHeight, uv).r;
          return ${WATER_LEVEL.toFixed(2)} - h;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wDepth = waterDepth();
        float camDist = length(vWPos2 - cameraPosition);
        vec3 shallowC = vec3(0.07, 0.25, 0.24), midC = vec3(0.022, 0.1, 0.12), deepC = vec3(0.008, 0.045, 0.07);
        vec3 wCol = mix(shallowC, midC, smoothstep(0.0, 3.0, wDepth));
        wCol = mix(wCol, deepC, smoothstep(2.5, 9.0, wDepth));
        float fn = wNoise(vWPos2.xz * 0.9 + vec2(uTime * 0.25, uTime * 0.1)) * 0.6 + wNoise(vWPos2.xz * 2.7 - uTime * 0.3) * 0.4;
        float shore = 1.0 - smoothstep(0.0, 0.9, wDepth);
        float bands = 0.5 + 0.5 * sin(wDepth * 9.0 - uTime * 1.6 + fn * 3.0);
        float foam = clamp(shore * (0.55 + 0.45 * bands) * smoothstep(0.35, 0.65, fn + shore * 0.4), 0.0, 1.0);
        diffuseColor.rgb = mix(wCol, vec3(0.86, 0.9, 0.9), foam);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.8, foam);`)
      .replace('#include <normal_fragment_maps>', `
        vec2 wuv1 = vWPos2.xz * 0.045 + vec2(uTime * 0.012, uTime * 0.007);
        vec2 wuv2 = vWPos2.xz * 0.11 + vec2(-uTime * 0.009, uTime * 0.016);
        vec3 n1 = texture2D(normalMap, wuv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(normalMap, wuv2).xyz * 2.0 - 1.0;
        vec3 wn = n1 + n2 * 0.7;
        float strength = mix(0.55, 0.12, smoothstep(30.0, 600.0, camDist)) * (1.0 - foam * 0.7);
        vec3 worldN = normalize(vec3(wn.x * strength, 1.0, -wn.y * strength));
        normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);`);
  };
  mat.customProgramCacheKey = () => 'sea-water';
  const geo = new THREE.PlaneGeometry(3000, 3000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = WATER_LEVEL;
  mesh.receiveShadow = true;
  mesh.name = 'water';
  group.add(mesh);

  // distant islands and ships on the horizon
  const isle = new THREE.MeshStandardMaterial({ color: 0x5d6a5a, roughness: 1 });
  const rng = mulberry32(99);
  for (const [x, z, r, h] of [[700, -380, 140, 46], [820, 120, 200, 64], [640, 480, 120, 34], [880, -120, 150, 48], [560, -640, 170, 56]] as const) {
    const g = new THREE.SphereGeometry(1, 64, 20, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      const ang = Math.atan2(v.z, v.x);
      const k = 0.8 + 0.2 * Math.sin(ang * 3 + x) + 0.1 * Math.sin(ang * 7 + z);
      const ridge = 0.75 + 0.35 * Math.sin(ang * 2 + r) * Math.sin(ang * 5);
      p.setXYZ(i, v.x * r * k, v.y * h * ridge, v.z * r * 0.6 * k);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, isle);
    m.position.set(x, WATER_LEVEL - 2, z);
    m.rotation.y = rng() * 3;
    group.add(m);
  }
  const hullM = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.7 });
  const boxM = new THREE.MeshStandardMaterial({ color: 0x8a4a3a, roughness: 0.8 });
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.6 });
  for (const [x, z, rot] of [[420, -260, 0.3], [560, 300, -0.2], [380, 520, 1.2]] as const) {
    const s = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 150), hullM); hull.position.y = 2; s.add(hull);
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 100), boxM); cargo.position.set(0, 11, 10); s.add(cargo);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(18, 14, 10), whiteM); bridge.position.set(0, 13, -62); s.add(bridge);
    s.position.set(x, WATER_LEVEL, z);
    s.rotation.y = rot;
    group.add(s);
  }
  return { mesh: group, update: (t) => { uTime.value = t; } };
}


/** Wind-animated grass clumps (three crossed alpha-tested quads per clump). */
export function buildGrass(points: { x: number; y: number; z: number }[]): { mesh: THREE.Group; update: (t: number) => void } {
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) {
      const x = 10 + Math.random() * (s - 20);
      const h = s * (0.45 + Math.random() * 0.55);
      const lean = (Math.random() - 0.5) * 40;
      const g = 105 + Math.random() * 75;
      ctx.fillStyle = `rgb(${g * 0.8},${g},${g * 0.5})`;
      ctx.beginPath();
      ctx.moveTo(x - 3, s);
      ctx.quadraticCurveTo(x + lean * 0.3, s - h * 0.6, x + lean, s - h);
      ctx.quadraticCurveTo(x + lean * 0.3 + 2, s - h * 0.6, x + 3, s);
      ctx.fill();
    }
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const quads: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const q = new THREE.PlaneGeometry(0.9, 0.36);
    q.translate(0, 0.18, 0);
    q.rotateY((i * Math.PI) / 3);
    quads.push(q);
  }
  const geo = mergeSimple(quads);
  // normals pointing up give soft, consistent lighting for foliage cards
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 1, 0);
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.95, color: 0xd8d2a8 });
  const uTime = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sway = sin(uTime * 1.7 + wp.x * 0.35 + wp.z * 0.21) * 0.5 + sin(uTime * 3.1 + wp.x * 0.9) * 0.2;
        transformed.x += sway * 0.12 * uv.y * uv.y;
        transformed.z += sway * 0.06 * uv.y * uv.y;`);
    // foliage cards: keep the upward normal on back faces instead of flipping it (avoids black blades)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  // 40 m chunks so grass behind the camera is culled
  const mesh = new THREE.Group() as THREE.Group & { name: string };
  const cells = new Map<string, typeof points>();
  for (const p of points) {
    const key = `${Math.floor(p.x / 48)},${Math.floor(p.z / 48)}`;
    let a = cells.get(key);
    if (!a) cells.set(key, (a = []));
    a.push(p);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (const pts of cells.values()) {
    const im = new THREE.InstancedMesh(geo, mat, pts.length);
    pts.forEach((p, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2);
      const s = 0.6 + Math.random() * 0.6;
      m.compose(new THREE.Vector3(p.x, p.y - 0.03, p.z), q, new THREE.Vector3(s, s * (0.7 + Math.random() * 0.6), s));
      im.setMatrixAt(i, m);
      im.setColorAt(i, c.setHSL(0.14 + Math.random() * 0.06, 0.22 + Math.random() * 0.12, 0.38 + Math.random() * 0.14));
    });
    im.receiveShadow = true;
    im.castShadow = false;
    im.computeBoundingSphere();
    mesh.add(im);
  }
  mesh.name = 'grass';
  return { mesh, update: (t) => { uTime.value = t; } };
}

function mergeSimple(geos: THREE.BufferGeometry[]) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (const g0 of geos) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nor.push(...(g.getAttribute('normal').array as Float32Array));
    uv.push(...(g.getAttribute('uv').array as Float32Array));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}
