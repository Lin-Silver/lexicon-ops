import * as THREE from 'three';
import { Pass } from 'postprocessing';

/*
 * Screen-space ray-traced reflections.
 * Hardware ray tracing (and DLSS) cannot be reached from WebGL, so reflections are traced through the depth buffer:
 * every glossy pixel casts a ray (GGX-sampled by its roughness), marches it across the screen and, where it hits,
 * swaps the sky/environment reflection the material already shaded for the reflected scene colour. Where the ray
 * leaves the screen the environment reflection simply stays, so nothing pops.
 * Every opaque standard material also writes a small G-buffer to a second colour attachment (see injectGbuffer): its
 * shaded view-space normal (normal maps included, so ripples bend the reflection) and roughness / metalness.
 * TAA accumulates the per-frame ray noise.
 */

export type SSRMode = 'off' | 'low' | 'high';

/**
 * Adds the G-buffer output to a built-in material's fragment shader (from onBeforeCompile).
 * WebGL refuses to draw into a two-attachment target with a shader that lacks the second output, so every material
 * in the scene gets it. Opaque standard materials write xyz = shaded view-space normal, w = 1 + roughness (+2 for
 * metals); everything else writes zero, which means "no reflection" and, with alpha 0, leaves the G-buffer under
 * blended (transparent / additive) surfaces untouched. Draws into single-attachment targets simply drop it.
 */
export function injectGbuffer(frag: string, standard: boolean) {
  if (frag.includes('gSurface')) return frag;
  const write = standard
    ? `#ifdef OPAQUE
  gSurface = vec4(normalize(normal), 1.0 + clamp(roughnessFactor, 0.02, 1.0) + (metalnessFactor > 0.5 ? 2.0 : 0.0));
#else
  gSurface = vec4(0.0);
#endif`
    : 'gSurface = vec4(0.0);';
  return frag
    .replace('#include <common>', '#include <common>\nlayout(location = 1) out highp vec4 gSurface;')
    .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>\n${write}`);
}

/** Scene colour plus the G-buffer attachment, for composer A's input when reflections are on. */
export function gbufferTarget() {
  const rt = new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false });
  rt.textures[1].minFilter = rt.textures[1].magFilter = THREE.NearestFilter;
  rt.textures[1].generateMipmaps = false;
  return rt;
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

const FRAG = /* glsl */ `
uniform sampler2D tColor, tSurface, tDepth;
uniform samplerCube tEnv;
uniform float envMaxLod, envIntensity, hasEnv;
uniform mat4 proj, invProj, camWorld;
uniform vec2 size;
uniform float near, far, maxDist, maxRough, frame, temporal, fogDensity;
varying vec2 vUv;

#define PI 3.14159265

float viewZ(float d) { // perspective depth [0,1] → positive view distance
  float z = d * 2.0 - 1.0;
  return 2.0 * near * far / (far + near - z * (far - near));
}
vec3 viewPos(vec2 uv, float d) {
  vec4 p = invProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
// geometric normal from depth: per axis, take the neighbour on the same surface (smaller depth step)
vec3 depthNormal(vec2 uv, vec3 P) {
  vec2 t = 1.0 / size;
  vec3 l = viewPos(uv - vec2(t.x, 0.0), texture2D(tDepth, uv - vec2(t.x, 0.0)).r);
  vec3 r = viewPos(uv + vec2(t.x, 0.0), texture2D(tDepth, uv + vec2(t.x, 0.0)).r);
  vec3 b = viewPos(uv - vec2(0.0, t.y), texture2D(tDepth, uv - vec2(0.0, t.y)).r);
  vec3 u = viewPos(uv + vec2(0.0, t.y), texture2D(tDepth, uv + vec2(0.0, t.y)).r);
  vec3 dx = abs(r.z - P.z) < abs(P.z - l.z) ? r - P : P - l;
  vec3 dy = abs(u.z - P.z) < abs(P.z - b.z) ? u - P : P - b;
  return normalize(cross(dx, dy));
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 ggxDir(vec3 N, vec3 V, float a, vec2 xi) {
  float phi = 2.0 * PI * xi.x;
  float ct = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  float st = sqrt(1.0 - ct * ct);
  vec3 up = abs(N.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tx = normalize(cross(up, N)), ty = cross(N, tx);
  vec3 H = normalize(tx * st * cos(phi) + ty * st * sin(phi) + N * ct);
  return reflect(-V, H);
}
// Karis' analytic fit of the split-sum environment BRDF
vec3 envBRDF(vec3 F0, float r, float NoV) {
  vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 rr = r * c0 + c1;
  float a004 = min(rr.x * rr.x, exp2(-9.28 * NoV)) * rr.x + rr.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + rr.zw;
  return F0 * ab.x + ab.y;
}

void main() {
  vec4 src = texture2D(tColor, vUv);
  gl_FragColor = vec4(src.rgb, 1.0);
  vec4 surf = texture2D(tSurface, vUv);
  if (surf.w < 0.5) return; // not a standard material
  float metal = step(2.5, surf.w);
  float rough = surf.w - 1.0 - 2.0 * metal;
  if (rough >= maxRough) return;
  float d = texture2D(tDepth, vUv).r;
  if (d >= 1.0) return;

  vec3 P = viewPos(vUv, d);
  vec3 V = normalize(-P);
  // half of the normal-map detail: ripples bend the reflection without shattering it
  vec3 Ng = depthNormal(vUv, P);
  if (dot(Ng, V) < 0.0) Ng = -Ng;
  vec3 N = normalize(mix(Ng, normalize(surf.xyz), 0.5));
  float nv = dot(N, V);
  if (nv < 0.02) N = normalize(N + V * (0.02 - nv)); // a normal map can tip a grazing normal past the eye
  float NoV = max(dot(N, V), 1e-3);

  vec2 pix = gl_FragCoord.xy + (temporal > 0.5 ? frame * vec2(5.588238, 7.31) : vec2(0.0));
  vec2 xi = vec2(ign(pix), ign(pix + vec2(17.3, 41.9)));
  xi.y *= 0.75; // drop the far GGX tail: few rays, many fireflies
  float a = rough * rough;
  vec3 R = temporal > 0.5 ? ggxDir(N, V, a, xi) : reflect(-V, N);
  if (dot(R, N) <= 0.0) R = reflect(-V, N);

  // ---- trace: linear in screen space, depth interpolated perspective-correctly (1/w is linear on screen)
  float dist = -P.z;
  vec3 P0 = P + N * (0.02 + 0.003 * dist);
  float len = maxDist;
  if (R.z > 0.0) len = min(len, (-near * 1.05 - P0.z) / R.z); // stop at the near plane
  vec3 P1 = P0 + R * len;
  vec4 H0 = proj * vec4(P0, 1.0), H1 = proj * vec4(P1, 1.0);
  float k0 = 1.0 / H0.w, k1 = 1.0 / H1.w;
  vec2 S0 = H0.xy * k0, S1 = H1.xy * k1;
  vec2 dS = S1 - S0;
  // clip the screen-space segment to the viewport
  float tEnd = 1.0;
  if (S1.x > 1.0) tEnd = min(tEnd, (1.0 - S0.x) / dS.x);
  if (S1.x < -1.0) tEnd = min(tEnd, (-1.0 - S0.x) / dS.x);
  if (S1.y > 1.0) tEnd = min(tEnd, (1.0 - S0.y) / dS.y);
  if (S1.y < -1.0) tEnd = min(tEnd, (-1.0 - S0.y) / dS.y);
  float pixels = length(dS * tEnd * 0.5 * size);
  float steps = clamp(pixels / 4.0, 8.0, float(STEPS));
  float jit = temporal > 0.5 ? ign(pix + 3.7) : 0.5;

  float hitT = -1.0, tPrev = 0.0;
  float zPrev = 1.0 / k0;
  for (int i = 1; i <= STEPS; i++) {
    if (float(i) > steps) break;
    // slightly denser near the start, where contact reflections need the precision
    float f = (float(i) - 1.0 + jit) / steps;
    float t = tEnd * f * f * 0.35 + tEnd * f * 0.65;
    vec2 uv = (S0 + dS * t) * 0.5 + 0.5;
    float rayZ = 1.0 / mix(k0, k1, t);
    float sceneZ = viewZ(texture2D(tDepth, uv).r);
    float thick = abs(rayZ - zPrev) + 0.15 + 0.015 * rayZ;
    if (rayZ > sceneZ && rayZ - sceneZ < thick) { hitT = t; break; }
    tPrev = t; zPrev = rayZ;
  }
  if (hitT < 0.0) return;
  // refine the crossing
  float lo = tPrev, hi = hitT;
  for (int j = 0; j < 5; j++) {
    float m = 0.5 * (lo + hi);
    vec2 uv = (S0 + dS * m) * 0.5 + 0.5;
    if (1.0 / mix(k0, k1, m) > viewZ(texture2D(tDepth, uv).r)) hi = m; else lo = m;
  }
  vec2 huv = (S0 + dS * hi) * 0.5 + 0.5;
  if (texture2D(tDepth, huv).r >= 1.0) return; // sky: the environment reflection is already right

  vec3 hit = texture2D(tColor, huv).rgb;
  vec2 e = smoothstep(0.0, 0.07, huv) * smoothstep(0.0, 0.07, 1.0 - huv);
  float travelled = length(viewPos(huv, texture2D(tDepth, huv).r) - P0);
  float conf = e.x * e.y * (1.0 - smoothstep(0.75, 1.0, travelled / maxDist));
  conf *= 1.0 - smoothstep(maxRough * 0.6, maxRough, rough);
  conf *= 1.0 - smoothstep(0.55, 0.95, R.z); // rays back at the camera mostly miss what they should show

  vec3 Rw = normalize(mat3(camWorld) * R);
  float lod = envMaxLod * rough * (2.0 - rough);
  vec3 env = hasEnv > 0.5 ? textureLod(tEnv, Rw, lod).rgb * envIntensity : vec3(0.0);
  vec3 tint = src.rgb / max(max(src.r, max(src.g, src.b)), 1e-4);
  vec3 F0 = mix(vec3(0.04), 0.65 * tint, metal);
  float fog = exp(-fogDensity * fogDensity * dist * dist); // fog hides the material's own reflection too
  vec3 delta = envBRDF(F0, rough, NoV) * (min(hit, vec3(64.0)) - env) * conf * fog;
  gl_FragColor = vec4(max(src.rgb + delta, src.rgb * 0.15), 1.0);
}`;

/**
 * Reflections are resolved into the pass's own target and then copied back over the scene colour, so the composer's
 * ping-pong buffers keep their roles: the two-attachment input buffer is never handed to a later pass as its output
 * (WebGL would reject those passes' single-output shaders). The copy fills both attachments for the same reason.
 */
export class SSRPass extends Pass {
  private mat: THREE.ShaderMaterial;
  private copyBack: THREE.ShaderMaterial;
  private target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private depth: THREE.Texture | null = null;
  private frame = 0;
  /** True when TAA accumulates the result (rays are then jittered for glossy blur). */
  temporal = true;

  constructor(private cam: THREE.PerspectiveCamera, private scene3: THREE.Scene, mode: Exclude<SSRMode, 'off'>) {
    super('SSRPass');
    this.needsDepthTexture = true;
    this.needsSwap = false;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      defines: { STEPS: mode === 'high' ? 48 : 24 },
      uniforms: {
        tColor: { value: null }, tSurface: { value: null }, tDepth: { value: null }, tEnv: { value: null },
        envMaxLod: { value: 0 }, envIntensity: { value: 1 }, hasEnv: { value: 0 },
        proj: { value: new THREE.Matrix4() }, invProj: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() },
        size: { value: new THREE.Vector2(1, 1) }, near: { value: 0.1 }, far: { value: 1000 },
        maxDist: { value: mode === 'high' ? 90 : 50 }, maxRough: { value: mode === 'high' ? 0.62 : 0.4 },
        frame: { value: 0 }, temporal: { value: 1 }, fogDensity: { value: 0 },
      },
      depthWrite: false, depthTest: false,
    });
    this.copyBack = new THREE.ShaderMaterial({
      vertexShader: VERT,
      uniforms: { tSrc: { value: null } },
      fragmentShader: /* glsl */ `
        layout(location = 1) out highp vec4 gSurface;
        uniform sampler2D tSrc;
        varying vec2 vUv;
        void main() { gl_FragColor = texture2D(tSrc, vUv); gSurface = vec4(0.0); }`,
      depthWrite: false, depthTest: false,
    });
    this.fullscreenMaterial = this.mat;
  }

  setDepthTexture(t: THREE.Texture) { this.depth = t; }
  setSize(w: number, h: number) { this.mat.uniforms.size.value.set(w, h); this.target.setSize(w, h); }

  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const u = this.mat.uniforms, cam = this.cam;
    u.tColor.value = inputBuffer.textures[0];
    u.tSurface.value = inputBuffer.textures[1] ?? null;
    u.tDepth.value = this.depth;
    // the camera carries this frame's TAA jitter here, matching the depth buffer
    u.proj.value.copy(cam.projectionMatrix);
    u.invProj.value.copy(cam.projectionMatrixInverse);
    u.camWorld.value.copy(cam.matrixWorld);
    u.near.value = cam.near;
    u.far.value = cam.far;
    const env = this.scene3.environment as THREE.CubeTexture | null;
    const ok = !!(env && (env as THREE.CubeTexture).isCubeTexture);
    u.hasEnv.value = ok ? 1 : 0;
    u.tEnv.value = ok ? env : null;
    u.envMaxLod.value = ok ? Math.max(0, (env!.mipmaps?.length ?? 1) - 1) : 0;
    u.envIntensity.value = this.scene3.environmentIntensity;
    u.fogDensity.value = (this.scene3.fog as THREE.FogExp2 | null)?.density ?? 0;
    u.temporal.value = this.temporal ? 1 : 0;
    u.frame.value = this.frame++ % 64;
    this.fullscreenMaterial = this.mat;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    this.copyBack.uniforms.tSrc.value = this.target.texture;
    this.fullscreenMaterial = this.copyBack;
    renderer.setRenderTarget(inputBuffer);
    renderer.render(this.scene, this.camera);
  }

  dispose() { this.mat.dispose(); this.copyBack.dispose(); this.target.dispose(); super.dispose(); }
}
