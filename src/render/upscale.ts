import * as THREE from 'three';
import { Pass, Effect, EffectAttribute } from 'postprocessing';

/*
 * Resolution scaling, temporal anti-aliasing and sharpening for the WebGL renderer.
 *  - TAAUPass: temporal upscaling. The world is rendered with a sub-pixel camera jitter every frame; at screen
 *    resolution the pass reprojects its history through the depth buffer and accumulates the jittered samples.
 *  - UpscalePass: clamped Catmull-Rom (bicubic) reconstruction from the internal resolution to the screen
 *    (used when TAA is off).
 *  - RCASEffect: contrast-adaptive sharpening after tone mapping (same idea as AMD FidelityFX RCAS).
 * DLSS itself is not reachable from a browser; this is the portable equivalent (temporal upscaling + sharpening).
 */

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

/** 9-tap Catmull-Rom using bilinear fetches (MJP / Jimenez). */
const CATMULL_ROM = /* glsl */ `
vec3 catmullRom(sampler2D tex, vec2 uv, vec2 size) {
  vec2 p = uv * size;
  vec2 t1 = floor(p - 0.5) + 0.5;
  vec2 f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (t1 - 1.0) / size, t3 = (t1 + 2.0) / size, t12 = (t1 + w2 / w12) / size;
  vec3 r = texture2D(tex, vec2(t0.x, t0.y)).rgb * w0.x * w0.y;
  r += texture2D(tex, vec2(t12.x, t0.y)).rgb * w12.x * w0.y;
  r += texture2D(tex, vec2(t3.x, t0.y)).rgb * w3.x * w0.y;
  r += texture2D(tex, vec2(t0.x, t12.y)).rgb * w0.x * w12.y;
  r += texture2D(tex, vec2(t12.x, t12.y)).rgb * w12.x * w12.y;
  r += texture2D(tex, vec2(t3.x, t12.y)).rgb * w3.x * w12.y;
  r += texture2D(tex, vec2(t0.x, t3.y)).rgb * w0.x * w3.y;
  r += texture2D(tex, vec2(t12.x, t3.y)).rgb * w12.x * w3.y;
  r += texture2D(tex, vec2(t3.x, t3.y)).rgb * w3.x * w3.y;
  return r;
}`;

/** Halton(2,3) jitter in pixels, in [-0.5, 0.5]. */
export function jitter(i: number): [number, number] {
  const h = (n: number, b: number) => { let f = 1, r = 0; while (n > 0) { f /= b; r += f * (n % b); n = Math.floor(n / b); } return r; };
  return [h(i + 1, 2) - 0.5, h(i + 1, 3) - 0.5];
}

// ---------------------------------------------------------------- temporal upscaling (TAAU)

/**
 * Temporal anti-aliasing and upscaling in one resolve, at screen resolution (the approach of DLSS 2 / FSR 2, without
 * the neural network). The world is drawn at the internal resolution with a different sub-pixel jitter every frame;
 * each screen pixel keeps a history, reprojected through the depth buffer, and blends in the current samples that
 * landed close to its centre. Over a few frames the jittered low-resolution samples fill in real screen-resolution
 * detail instead of a bicubic stretch. History is clipped to the current neighbourhood to stop ghosting; where it is
 * missing (screen edge, camera cut) the pixel falls back to clamped bicubic.
 */
export class TAAUPass extends Pass {
  private history: THREE.WebGLRenderTarget[];
  private read = 0;
  private resolveMat: THREE.ShaderMaterial;
  private copyMat: THREE.ShaderMaterial;
  private resetNext = true;
  private prevViewProj = new THREE.Matrix4();
  private prevCamPos = new THREE.Vector3();
  /** This frame's un-jittered inverse projection: history is fetched for the pixel centre, not the jittered sample. */
  private invProj = new THREE.Matrix4();
  private phases = 8;
  frame = 0;

  constructor(private cam: THREE.PerspectiveCamera, private depth: { texture: THREE.Texture | null }) {
    super('TAAUPass');
    this.needsSwap = false;
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.history = [rt(), rt()];
    this.resolveMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        tCurrent: { value: null }, tHistory: { value: null }, tDepth: { value: null },
        inSize: { value: new THREE.Vector2(1, 1) }, outSize: { value: new THREE.Vector2(1, 1) }, jit: { value: new THREE.Vector2() },
        invProj: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, prevViewProj: { value: new THREE.Matrix4() },
        reset: { value: 1 },
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D tCurrent, tHistory, tDepth;
        uniform vec2 inSize, outSize, jit;
        uniform mat4 invProj, camWorld, prevViewProj;
        uniform float reset;
        varying vec2 vUv;
        ${CATMULL_ROM}
        // a reversible tone curve keeps bright pixels from dominating the blend (Karis)
        vec3 tm(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
        vec3 itm(vec3 c) { return c / max(1e-4, 1.0 - max(c.r, max(c.g, c.b))); }
        vec3 toYCoCg(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
        vec3 toRGB(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
        vec3 clipBox(vec3 lo, vec3 hi, vec3 q) {
          vec3 c = 0.5 * (hi + lo), e = 0.5 * (hi - lo) + 1e-5, v = q - c;
          vec3 u = abs(v / e);
          float m = max(u.x, max(u.y, u.z));
          return m > 1.0 ? c + v / m : q;
        }
        vec3 spatial(vec2 uv) { // clamped bicubic of the current frame
          vec3 c = catmullRom(tCurrent, uv, inSize);
          vec2 t = (floor(uv * inSize - 0.5) + 0.5) / inSize, s = 1.0 / inSize;
          vec3 a = texture2D(tCurrent, t).rgb, b = texture2D(tCurrent, t + vec2(s.x, 0.0)).rgb;
          vec3 e = texture2D(tCurrent, t + vec2(0.0, s.y)).rgb, d = texture2D(tCurrent, t + s).rgb;
          return clamp(c, min(min(a, b), min(e, d)), max(max(a, b), max(e, d)));
        }
        void main() {
          vec2 q = vUv * inSize;              // this screen pixel's centre, in internal pixels
          float px = inSize.x / outSize.x;    // internal pixels per screen pixel (<= 1)
          ivec2 ci = ivec2(floor(q));
          ivec2 hiI = ivec2(inSize) - 1;
          vec3 acc = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
          float wsum = 0.0, wmax = 0.0, dmin = 1.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            ivec2 t = clamp(ci + ivec2(x, y), ivec2(0), hiI);
            vec3 c = tm(texelFetch(tCurrent, t, 0).rgb);
            // where this internal pixel really sampled the scene this frame, in screen pixels from our centre
            vec2 dp = (vec2(t) + 0.5 + jit - q) / px;
            float w = exp(-2.5 * dot(dp, dp)); // Gaussian, sigma ~0.45 screen pixel
            acc += c * w; wsum += w; wmax = max(wmax, w);
            vec3 yc = toYCoCg(c);
            m1 += yc; m2 += yc * yc;
            dmin = min(dmin, texelFetch(tDepth, t, 0).r); // nearest depth: edges reproject with the foreground
          }
          m1 /= 9.0; m2 /= 9.0;
          vec3 sigma = sqrt(max(m2 - m1 * m1, 0.0));
          vec3 cur = acc / max(wsum, 1e-5);
          vec3 spat = tm(spatial(vUv));
          if (reset > 0.5) { gl_FragColor = vec4(itm(spat), 1.0); return; }

          vec4 view = invProj * vec4(vUv * 2.0 - 1.0, dmin * 2.0 - 1.0, 1.0);
          view /= view.w;
          vec4 prev = prevViewProj * (camWorld * view);
          vec2 puv = prev.xy / prev.w * 0.5 + 0.5;
          if (puv.x < 0.0 || puv.y < 0.0 || puv.x > 1.0 || puv.y > 1.0) { gl_FragColor = vec4(itm(spat), 1.0); return; }

          vec3 hist = toYCoCg(tm(max(catmullRom(tHistory, puv, outSize), 0.0)));
          hist = toRGB(clipBox(m1 - sigma, m1 + sigma, hist));
          // a sample right on the centre counts fully; far-off ones barely (they mostly steer the clamp)
          float motion = length((vUv - puv) * outSize);
          float a = clamp(wmax * 0.22, 0.02, 0.22); // tuned against a supersampled reference
          a = mix(a, 0.35, clamp(motion / 40.0, 0.0, 1.0));
          // while moving fast lean on the smooth spatial estimate rather than one sharp sample
          vec3 now = mix(cur, spat, clamp(motion / 20.0, 0.0, 0.6) * (1.0 - wmax));
          gl_FragColor = vec4(itm(mix(hist, now, a)), 1.0);
        }`,
      depthWrite: false, depthTest: false,
    });
    this.copyMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: { tSrc: { value: null } },
      fragmentShader: 'uniform sampler2D tSrc; varying vec2 vUv; void main() { gl_FragColor = texture2D(tSrc, vUv); }',
      depthWrite: false, depthTest: false,
    });
    this.fullscreenMaterial = this.resolveMat;
  }

  /** The internal-resolution image to resolve (stage A's output). */
  setSource(tex: THREE.Texture, width: number, height: number) {
    const u = this.resolveMat.uniforms;
    u.tCurrent.value = tex;
    u.inSize.value.set(width, height);
    // more jitter phases the fewer internal pixels each screen pixel has (8 at native, up to 32 at 50 %)
    const ratio = (u.outSize.value as THREE.Vector2).x / Math.max(1, width);
    this.phases = Math.min(32, Math.max(8, Math.ceil(8 * ratio * ratio)));
    this.resetNext = true;
  }

  setSize(width: number, height: number) {
    for (const h of this.history) h.setSize(width, height);
    this.resolveMat.uniforms.outSize.value.set(width, height);
    this.resetNext = true;
  }

  /** Forget the accumulated history (camera cut, resize, settings change). */
  reset() { this.resetNext = true; }

  /** Sub-pixel jitter for this frame, in internal-resolution pixels (call before the camera is jittered). */
  jitterOffset(): [number, number] {
    this.invProj.copy(this.cam.projectionMatrixInverse);
    const [jx, jy] = jitter(this.frame % this.phases);
    // setViewOffset moves the view window right and down: pixel centres then sample (+jx, -jy) in texture space
    this.resolveMat.uniforms.jit.value.set(jx, -jy);
    return [jx, jy];
  }

  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const cam = this.cam;
    // a big camera jump (spawn, teleport) invalidates the history
    if (cam.position.distanceTo(this.prevCamPos) > 3) this.resetNext = true;
    const u = this.resolveMat.uniforms;
    u.tHistory.value = this.history[this.read].texture;
    u.tDepth.value = this.depth.texture;
    u.invProj.value.copy(this.invProj);
    u.camWorld.value.copy(cam.matrixWorld);
    u.prevViewProj.value.copy(this.prevViewProj);
    u.reset.value = this.resetNext ? 1 : 0;
    const write = this.history[1 - this.read];
    this.fullscreenMaterial = this.resolveMat;
    renderer.setRenderTarget(write);
    renderer.render(this.scene, this.camera);
    this.copyMat.uniforms.tSrc.value = write.texture;
    this.fullscreenMaterial = this.copyMat;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.render(this.scene, this.camera);
    this.read = 1 - this.read;
    this.resetNext = false;
  }

  /** Call after the frame with the un-jittered camera: remembers where things were for the next reprojection. */
  endFrame() {
    this.prevViewProj.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse);
    this.prevCamPos.copy(this.cam.position);
    this.frame++;
  }

  dispose() { for (const h of this.history) h.dispose(); this.resolveMat.dispose(); this.copyMat.dispose(); super.dispose(); }
}

// ---------------------------------------------------------------- upscaling

/** Writes the internal-resolution image into the screen-sized buffer with clamped bicubic reconstruction. */
export class UpscalePass extends Pass {
  private mat: THREE.ShaderMaterial;
  constructor() {
    super('UpscalePass');
    this.needsSwap = false;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: { tSrc: { value: null }, srcSize: { value: new THREE.Vector2(1, 1) } },
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc;
        uniform vec2 srcSize;
        varying vec2 vUv;
        ${CATMULL_ROM}
        void main() {
          vec3 c = catmullRom(tSrc, vUv, srcSize);
          // anti-ringing: stay within the 2x2 source neighbourhood (bicubic overshoots on hard edges)
          vec2 t = (floor(vUv * srcSize - 0.5) + 0.5) / srcSize, s = 1.0 / srcSize;
          vec3 a = texture2D(tSrc, t).rgb, b = texture2D(tSrc, t + vec2(s.x, 0.0)).rgb;
          vec3 e = texture2D(tSrc, t + vec2(0.0, s.y)).rgb, d = texture2D(tSrc, t + s).rgb;
          gl_FragColor = vec4(clamp(c, min(min(a, b), min(e, d)), max(max(a, b), max(e, d))), 1.0);
        }`,
      depthWrite: false, depthTest: false,
    });
    this.fullscreenMaterial = this.mat;
  }

  setSource(tex: THREE.Texture, width: number, height: number) {
    this.mat.uniforms.tSrc.value = tex;
    this.mat.uniforms.srcSize.value.set(width, height);
  }

  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.render(this.scene, this.camera);
  }
}

// ---------------------------------------------------------------- sharpening

/** Robust contrast-adaptive sharpening on the tone-mapped image (limits itself near edges to avoid halos). */
export class RCASEffect extends Effect {
  constructor(sharpness = 0.5) {
    super('RCASEffect', /* glsl */ `
      uniform float sharpness;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 e = inputColor.rgb;
        vec3 b = texture2D(inputBuffer, uv + vec2(0.0, -texelSize.y)).rgb;
        vec3 d = texture2D(inputBuffer, uv + vec2(-texelSize.x, 0.0)).rgb;
        vec3 f = texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb;
        vec3 h = texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb;
        vec3 mn = min(min(b, d), min(min(f, h), e));
        vec3 mx = max(max(b, d), max(max(f, h), e));
        vec3 hitMin = mn / (4.0 * mx + 1e-5);
        vec3 hitMax = (1.0 - mx) / (4.0 * mn - 4.0 - 1e-5);
        vec3 lobeRGB = max(-hitMin, hitMax);
        float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sharpness;
        outputColor = vec4((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), inputColor.a);
      }`, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['sharpness', new THREE.Uniform(sharpness)]]),
    });
  }
  set sharpness(v: number) { this.uniforms.get('sharpness')!.value = v; }
}
