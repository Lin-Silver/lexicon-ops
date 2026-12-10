import * as THREE from 'three';
import { Pass } from 'postprocessing';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * Edge highlight for searchable containers (and whatever the player is aiming at).
 * Each highlighted thing has an invisible "proxy" (same shape, positions only). The proxies are drawn into a small
 * mask (coverage, strength, view depth) with 4x MSAA; a full-screen pass then draws a soft ring just outside the
 * silhouette onto the screen-resolution HDR image, before the viewmodel. Ring pixels where the world depth shows
 * something in front of the container are dropped, so walls and cover hide the outline instead of it shining through.
 */

/** Strength of a highlight: 0..0.6 = a nearby searchable container (fades with distance), 1 = aimed at. */
export const FOCUS = 1;
export interface Highlight { obj: THREE.Object3D; strength: number }

/** Taps composer A's stable world depth texture (and forces the composer to keep one even without AO/TAA). */
export class DepthTap extends Pass {
  texture: THREE.Texture | null = null;
  constructor() {
    super('DepthTap');
    this.needsDepthTexture = true;
    this.needsSwap = false;
  }
  setDepthTexture(t: THREE.Texture) { this.texture = t; }
  render() { /* the composer blits the depth; nothing to draw */ }
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

export class HighlightPass extends Pass {
  /** Set by the game every frame. */
  items: Highlight[] = [];
  private maskScene = new THREE.Scene();
  private mask = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });
  private maskMat: THREE.ShaderMaterial;
  private comp: THREE.ShaderMaterial;
  private clear = new THREE.Color();

  constructor(private cam: THREE.PerspectiveCamera, private depth: DepthTap) {
    super('HighlightPass');
    this.needsSwap = false;
    this.maskMat = new THREE.ShaderMaterial({
      uniforms: { strength: { value: 1 } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <skinning_pars_vertex>
        varying float vViewZ;
        void main() {
          #include <skinbase_vertex>
          #include <begin_vertex>
          #include <skinning_vertex>
          vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
          vViewZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float strength;
        varying float vViewZ;
        void main() { gl_FragColor = vec4(strength, 1.0, vViewZ, 1.0); }`,
      side: THREE.DoubleSide,
    });
    // each proxy carries its strength; upload it per draw
    this.maskMat.onBeforeRender = (_r, _s, _c, _g, obj) => {
      this.maskMat.uniforms.strength.value = obj.userData.hs ?? FOCUS;
      this.maskMat.uniformsNeedUpdate = true;
    };
    this.maskScene.overrideMaterial = this.maskMat;
    this.maskScene.matrixWorldAutoUpdate = true;
    this.comp = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        tMask: { value: this.mask.texture }, tDepth: { value: null }, texel: { value: new THREE.Vector2(1, 1) }, px: { value: 1 },
        cameraNear: { value: 0.1 }, cameraFar: { value: 1000 }, time: { value: 0 },
      },
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tMask;
        uniform sampler2D tDepth;
        uniform vec2 texel;
        uniform float px, cameraNear, cameraFar, time;
        varying vec2 vUv;
        void main() {
          vec4 c = texture2D(tMask, vUv);
          float s = 0.0, zp = 1e5, r1 = 0.0, r2 = 0.0;
          if (c.g > 0.02) { s = c.r / c.g; zp = c.b / c.g; }
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 0.5235988 + 0.26;
            vec2 d = vec2(cos(a), sin(a)) * texel * px;
            vec4 m1 = texture2D(tMask, vUv + d * 1.7);
            vec4 m2 = texture2D(tMask, vUv + d * 3.6);
            r1 = max(r1, m1.g);
            r2 = max(r2, m2.g);
            if (m1.g > 0.02) { s = max(s, m1.r / m1.g); zp = min(zp, m1.b / m1.g); }
            if (m2.g > 0.02) { s = max(s, m2.r / m2.g); zp = min(zp, m2.b / m2.g); }
          }
          float focus = step(0.9, s);
          // a crisp core just outside the silhouette and a fainter halo beyond it
          float edge = max(r1, r2 * 0.45) * (1.0 - c.g);
          float fill = c.g * focus * 0.035;
          if (edge + fill < 0.004) discard;
          // hidden where something stands in front of the container (the floor right at its base still counts as visible)
          float zs = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).r, cameraNear, cameraFar);
          float bias = 0.3 + zp * 0.04;
          float vis = smoothstep(zp - bias - 0.15, zp - bias, zs);
          float pulse = 0.85 + 0.15 * sin(time * 4.5);
          // nearby: warm white; aimed at: pulsing gold, bright enough to catch a little bloom
          vec3 col = mix(vec3(1.0, 0.86, 0.55) * 1.5, vec3(1.0, 0.66, 0.18) * 2.6 * pulse, focus);
          float a = edge * mix(clamp(s / 0.6, 0.0, 1.0), 1.0, focus) + fill * pulse;
          gl_FragColor = vec4(col, a * vis);
        }`,
      transparent: true, depthWrite: false, depthTest: false,
    });
    this.fullscreenMaterial = this.comp;
  }

  setSize(width: number, height: number) {
    this.mask.setSize(width, height);
    this.comp.uniforms.texel.value.set(1 / width, 1 / height);
    this.comp.uniforms.px.value = Math.max(1, height / 900);
  }

  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const depth = this.depth.texture;
    if (!this.items.length || !depth) return;
    // proxies of this frame
    this.maskScene.clear();
    for (const { obj, strength } of this.items) {
      obj.traverse((o) => { o.userData.hs = strength; });
      this.maskScene.add(obj);
    }
    const prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    renderer.setRenderTarget(this.mask);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.maskScene, this.cam);
    renderer.setClearColor(this.clear, prevAlpha);
    const u = this.comp.uniforms;
    u.tDepth.value = depth;
    u.cameraNear.value = this.cam.near;
    u.cameraFar.value = this.cam.far;
    u.time.value = performance.now() / 1000;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.render(this.scene, this.camera);
  }
}

/** Positions-only proxy: geometry added by the world builder for one container plus the props placed for it. */
export function outlineProxy(geos: THREE.BufferGeometry[], props: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]): THREE.Object3D | undefined {
  if (!geos.length && !props.length) return undefined;
  const g = new THREE.Group();
  g.matrixAutoUpdate = false;
  if (geos.length) {
    const parts = geos.map((src) => {
      const p = new THREE.BufferGeometry();
      p.setAttribute('position', src.getAttribute('position'));
      if (src.index) p.setIndex(src.index);
      return p.index ? p.toNonIndexed() : p.clone();
    });
    const merged = mergeGeometries(parts, false);
    if (merged) g.add(fixed(new THREE.Mesh(merged), new THREE.Matrix4()));
  }
  for (const p of props) g.add(fixed(new THREE.Mesh(p.geometry), p.matrix));
  g.updateMatrixWorld(true);
  return g;
}

/** Proxy of a skinned character (a body to loot): shares its geometry and skeleton, so it follows the pose. */
export function skinnedProxy(root: THREE.Object3D): THREE.Object3D {
  const g = new THREE.Group();
  root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const p = new THREE.SkinnedMesh(sm.geometry);
    p.bind(sm.skeleton, sm.bindMatrix);
    p.frustumCulled = false;
    g.add(p);
  });
  return g;
}

/** Proxy of a single world mesh at its current place (door, keycard). */
export function meshProxy(mesh: THREE.Mesh): THREE.Object3D {
  mesh.updateWorldMatrix(true, false);
  const g = new THREE.Group();
  g.add(fixed(new THREE.Mesh(mesh.geometry), mesh.matrixWorld));
  g.updateMatrixWorld(true);
  return g;
}

function fixed(m: THREE.Mesh, matrix: THREE.Matrix4) {
  m.matrixAutoUpdate = false;
  m.matrix.copy(matrix);
  return m;
}
