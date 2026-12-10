import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
let maxAniso = 8;
export const setMaxAnisotropy = (n: number) => { maxAniso = n; };

let pending = 0;
let waiters: (() => void)[] = [];
const settle = () => { if (--pending === 0) { waiters.forEach((w) => w()); waiters = []; } };
/** Resolves once every texture requested so far has finished loading. */
export const texturesReady = () => (pending === 0 ? Promise.resolve() : new Promise<void>((r) => waiters.push(r)));

function tex(path: string, srgb: boolean): THREE.Texture {
  let t = texCache.get(path);
  if (!t) {
    pending++;
    t = loader.load(path, settle, undefined, settle);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(path, t);
  }
  return t;
}

export interface MatOpts {
  tint?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  normalScale?: number;
  envIntensity?: number;
  /** strength of world-space macro variation (0 disables) */
  macro?: number;
  /** darken vertical surfaces near the ground (dirt splash) */
  grime?: number;
}

/** Texture sets that ship a 2K colour + normal map in `<name>/2k/`. */
const HERO_2K = new Set([
  'leafy_grass', 'asphalt_02', 'concrete_wall_008', 'painted_plaster_wall', 'worn_tile_floor', 'corrugated_iron_02',
  'red_brick_03', 'container_side', 'concrete_pavement', 'herringbone_brick', 'laminate_floor_02', 'factory_brick',
  'yellow_plaster', 'white_plaster_02', 'clay_roof_tiles', 'brushed_concrete', 'road_damaged',
]);
let hiRes = true;
/** Choose 2K textures for hero surfaces (High / Ultra). Call before materials are created. */
export const setTextureQuality = (hi: boolean) => { hiRes = hi; };

const matCache = new Map<string, THREE.MeshStandardMaterial>();

const MACRO_PARS = /* glsl */ `
varying vec3 vMacroPos;
varying vec3 vMacroNrm;
uniform float uMacro;
uniform float uGrime;
float mHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float mNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1.0, 0.0)), f.x), mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float macroField() {
  vec3 n = abs(vMacroNrm);
  vec2 p = n.y > 0.6 ? vMacroPos.xz : (n.x > n.z ? vMacroPos.zy : vMacroPos.xy);
  return mNoise(p * 0.09) * 0.55 + mNoise(p * 0.37 + 7.1) * 0.3 + mNoise(p * 1.7 - 3.3) * 0.15;
}`;

/** Adds world-space macro variation (breaks texture tiling) and ground grime to a standard material. */
export function addMacro(m: THREE.MeshStandardMaterial, strength = 1, grime = 0) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uMacro = { value: strength };
    sh.uniforms.uGrime = { value: grime };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vMacroPos;
varying vec3 vMacroNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 macroP = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          macroP = instanceMatrix * macroP;
        #endif
        vMacroPos = (modelMatrix * macroP).xyz;
        vMacroNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
${MACRO_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float macroN = macroField();
        diffuseColor.rgb *= mix(1.0 - 0.2 * uMacro, 1.0 + 0.12 * uMacro, macroN);
        float wallness = 1.0 - abs(vMacroNrm.y);
        float grimeK = uGrime * wallness * (1.0 - smoothstep(0.0, 1.3 + macroN * 0.6, vMacroPos.y));
        diffuseColor.rgb *= 1.0 - grimeK * 0.45;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (macroN - 0.5) * 0.16 * uMacro + grimeK * 0.1, 0.03, 1.0);`);
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}|macro`;
  return m;
}

/** PBR material from a Poly Haven texture set (diff / nor_gl / arm). UVs are expected in metres / texture size. */
export function pbr(name: string, opts: MatOpts = {}): THREE.MeshStandardMaterial {
  const key = name + JSON.stringify(opts) + hiRes;
  let m = matCache.get(key);
  if (m) return m;
  const base = `/assets/textures/${name}`;
  const hi = hiRes && HERO_2K.has(name) ? `${base}/2k` : base;
  const arm = tex(`${base}/arm.jpg`, false);
  m = new THREE.MeshStandardMaterial({
    map: tex(`${hi}/diff.jpg`, true),
    normalMap: tex(`${hi}/nor.jpg`, false),
    aoMap: arm,
    roughnessMap: arm,
    metalnessMap: arm,
    roughness: opts.roughness ?? 1,
    metalness: opts.metalness ?? 1,
    color: opts.tint ?? 0xffffff,
    envMapIntensity: opts.envIntensity ?? 1,
  });
  m.aoMapIntensity = 0.8;
  m.normalScale.setScalar(opts.normalScale ?? 1);
  m.name = name;
  if ((opts.macro ?? 1) > 0) addMacro(m, opts.macro ?? 1, opts.grime ?? 0);
  matCache.set(key, m);
  return m;
}

/** PBR material whose (coloured) albedo texture is converted to luminance so `tint` sets the paint colour. */
export function pbrPainted(name: string, tint: THREE.ColorRepresentation, opts: MatOpts = {}) {
  const m = pbr(name, { ...opts, macro: 0 }).clone();
  m.color.set(tint);
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      float lum = dot( sampledDiffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
      diffuseColor.rgb *= vec3( lum * 1.8 );`);
  };
  m.customProgramCacheKey = () => 'painted';
  return addMacro(m, opts.macro ?? 0.8, opts.grime ?? 0);
}

/** Plain coloured PBR material (for painted metal, plastics, glass etc.). */
export function flat(color: THREE.ColorRepresentation, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) {
  const key = `flat:${color}:${roughness}:${metalness}:${JSON.stringify(extra)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
    m.name = key;
    matCache.set(key, m);
  }
  return m;
}

/** Procedural canvas texture helper. */
export function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Tileable value-noise normal map, used for water and fabric. */
export function noiseNormalMap(size = 256, scale = 8, strength = 2.5, seed = 1) {
  const h = new Float32Array(size * size);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const octaves = [scale, scale * 2, scale * 4];
  const grids = octaves.map((n) => Array.from({ length: n * n }, rnd));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let v = 0, amp = 1;
      octaves.forEach((n, oi) => {
        const fx = (x / size) * n, fy = (y / size) * n;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = fx - x0, ty = fy - y0;
        const g = grids[oi];
        const at = (a: number, b: number) => g[((b % n) + n) % n * n + (((a % n) + n) % n)];
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const top = at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx;
        const bot = at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx;
        v += (top * (1 - sy) + bot * sy) * amp;
        amp *= 0.5;
      });
      h[y * size + x] = v;
    }
  return canvasTexture(size, (ctx) => {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const hx = h[y * size + ((x + 1) % size)] - h[y * size + ((x - 1 + size) % size)];
        const hy = h[((y + 1) % size) * size + x] - h[((y - 1 + size) % size) * size + x];
        const n = new THREE.Vector3(-hx * strength, -hy * strength, 1).normalize();
        const i = (y * size + x) * 4;
        img.data[i] = (n.x * 0.5 + 0.5) * 255;
        img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
        img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  }, false);
}
