import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, CopyPass, FXAAEffect,
  SMAAEffect, SMAAPreset, VignetteEffect, BrightnessContrastEffect, HueSaturationEffect, Selection,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { TAAUPass, UpscalePass, RCASEffect } from './upscale';
import { SSRPass, injectGbuffer, gbufferTarget, type SSRMode } from './ssr';
import { DepthTap, HighlightPass, type Highlight } from './highlight';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export interface QualityCfg {
  pixelRatio: number; shadow: number; shadowFar: number; ao: boolean; bloom: boolean; smaa: boolean;
  aoQuality: string; vegetation: number; shadows: boolean;
  aoHalfRes: boolean; msaa: number; // viewmodel MSAA samples on the screen-resolution stage
}
export const QUALITY_PRESETS: Record<Quality, QualityCfg> = {
  low: { pixelRatio: 0.75, shadow: 1024, shadowFar: 90, ao: false, bloom: false, smaa: false, aoQuality: 'Performance', vegetation: 0.35, shadows: true, aoHalfRes: true, msaa: 0 },
  medium: { pixelRatio: 1, shadow: 1024, shadowFar: 160, ao: true, bloom: true, smaa: true, aoQuality: 'Low', vegetation: 0.6, shadows: true, aoHalfRes: true, msaa: 2 },
  high: { pixelRatio: 1, shadow: 2048, shadowFar: 260, ao: true, bloom: true, smaa: true, aoQuality: 'Medium', vegetation: 0.85, shadows: true, aoHalfRes: true, msaa: 4 },
  ultra: { pixelRatio: 1.5, shadow: 4096, shadowFar: 360, ao: true, bloom: true, smaa: true, aoQuality: 'High', vegetation: 1, shadows: true, aoHalfRes: false, msaa: 4 },
};

/** Internal render scale presets (same ratios as the DLSS / FSR quality modes). */
export type Upscale = 'native' | 'ultra' | 'quality' | 'balanced' | 'performance';
export const UPSCALE_SCALE: Record<Upscale, number> = { native: 1, ultra: 0.77, quality: 0.67, balanced: 0.59, performance: 0.5 };
export type AAMode = 'off' | 'fxaa' | 'smaa' | 'taa';
export interface PipelineOpts { upscale: Upscale; aa: AAMode; sharpen: number; ssr: SSRMode }
export const DEFAULT_PIPELINE: PipelineOpts = { upscale: 'quality', aa: 'taa', sharpen: 0.5, ssr: 'high' };

const SUN_INTENSITY = 3.6;

/** Render layer of the first-person viewmodel (gun and arms). */
export const VIEWMODEL_LAYER = 1;
/**
 * Near planes. The world never comes closer than the player's capsule allows (the eye is 0.13 m below its top),
 * and depth precision falls with the near plane: at 0.1 m two surfaces 2 cm apart stay apart to ~180 m (at
 * 0.03 m they started to flicker past ~100 m). Only the viewmodel, drawn on its own depth buffer, needs to be closer.
 */
const WORLD_NEAR = 0.1;
const VIEWMODEL_NEAR = 0.03;
/**
 * Shadow detail layers. Objects moved onto them (instead of layer 0) are still drawn by the main camera but
 * only cast into the nearer shadow cascades: NEAR = every cascade except the farthest, CLOSE = the first one.
 */
export const SHADOW_NEAR_LAYER = 2;
export const SHADOW_CLOSE_LAYER = 3;
/** Enabled on every cascade so three.js filters shadow casters by the cascade's own layers. */
const SHADOW_ALL_LAYER = 4;

/**
 * Draws only the viewmodel over the finished (ambient-occluded) world image with a fresh depth
 * buffer: the gun never clips into walls and screen-space AO never darkens it.
 */
class ViewmodelPass extends RenderPass {
  constructor(private vmScene: THREE.Scene, private vmCamera: THREE.PerspectiveCamera) {
    super(vmScene, vmCamera);
    this.selection = new Selection([], VIEWMODEL_LAYER);
    this.ignoreBackground = true;
    this.skipShadowMapUpdate = true; // sample this frame's shadow maps, don't redraw them
    this.clearPass.color = false;
    this.clearPass.depth = true;
  }
  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget, outputBuffer: THREE.WebGLRenderTarget, dt?: number, stencil?: boolean) {
    const auto = this.vmScene.matrixWorldAutoUpdate;
    this.vmScene.matrixWorldAutoUpdate = false; // matrices were updated by the world pass
    const cam = this.vmCamera, near = cam.near;
    cam.near = VIEWMODEL_NEAR; // the gun and the knife hand come closer to the eye than any wall can
    cam.updateProjectionMatrix();
    super.render(renderer, inputBuffer, outputBuffer, dt, stencil);
    cam.near = near;
    cam.updateProjectionMatrix();
    this.vmScene.matrixWorldAutoUpdate = auto;
  }
}

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(75, 1, WORLD_NEAR, 1000);
  readonly hemi = new THREE.HemisphereLight(0xcfe0ff, 0x8f7f62, 0.6);
  readonly sunColor = new THREE.Color().setHSL(0.1, 0.45, 0.95);
  sunDir = new THREE.Vector3(0.4, 0.6, 0.3).normalize();
  csm!: CSM;
  private csmMaterials = new WeakSet<THREE.Material>();
  private gbufferMaterials = new WeakSet<THREE.Material>();
  /** Equirectangular sky (drawn by the sky dome, prefiltered into the environment map). */
  private skyHdr: THREE.Texture | null = null;
  private lastFov = 0;
  private lastAspect = 0;
  /** Stage A (internal resolution): world, reflections, AO. Stage B (screen): temporal upscaling, viewmodel, post effects, AA, sharpening. */
  private composerA!: EffectComposer;
  private composerB!: EffectComposer;
  private copyA!: CopyPass;
  private worldOutput!: THREE.WebGLRenderTarget;
  private compatibility = new URLSearchParams(window.location.search).has('safe-graphics');
  private remainingWorldChecks = 2;
  private blankWorldFrames = 0;
  /** The fallback uses an ordinary byte colour buffer and no multi-target or temporal effects. */
  get graphicsCompatibility() { return this.compatibility; }
  /** Brings stage A's image to the screen: temporal upscaling with TAA, clamped bicubic without. */
  private upscalePass!: UpscalePass | TAAUPass;
  private taa: TAAUPass | null = null;
  private ssr: SSRPass | null = null;
  private rcas: RCASEffect | null = null;
  private highlightPass!: HighlightPass;
  /** Outlined objects this frame (searchable containers nearby, the interaction target). Set by the game. */
  highlights: Highlight[] = [];
  private quality: Quality = 'high';
  private cfg = QUALITY_PRESETS.high;
  private pipe: PipelineOpts = { ...DEFAULT_PIPELINE };
  /** Menus behind the UI render at half resolution (and the app caps them at 30 fps). */
  private idle = false;
  private internalSize = new THREE.Vector2(1, 1);
  /** Extra exposure/contrast tweaks (e.g. damage flash). */
  readonly vignette = new VignetteEffect({ offset: 0.32, darkness: 0.55 });
  toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });

  constructor(readonly canvas: HTMLCanvasElement, private readonly recoverBlankWorld = window.location.protocol === 'lexicon:') {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(this.hemi);
    this.scene.fog = new THREE.FogExp2(0xc4ccd2, 0.0011);
    this.camera.layers.enable(SHADOW_NEAR_LAYER);
    this.camera.layers.enable(SHADOW_CLOSE_LAYER);
    window.addEventListener('resize', () => this.resize());
  }

  async loadSky(url: string) {
    const loader = new HDRLoader();
    loader.setDataType(THREE.FloatType);
    const tex = await loader.loadAsync(url);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    this.sunDir = findSunDirection(tex);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    this.skyHdr = tex;
    this.scene.add(skyDome(tex));
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.85;
    this.fogFromSky(tex);
    this.createCsm();
  }

  /**
   * After a lost WebGL context comes back, three.js re-uploads textures and buffers by itself, but data that was
   * rendered on the GPU is gone: rebuild the prefiltered environment map and redraw every shadow cascade.
   */
  restoreContext() {
    const sky = this.skyHdr;
    if (sky) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromEquirectangular(sky).texture;
      pmrem.dispose();
    }
    this.csm?.lights.forEach((l) => { l.shadow.needsUpdate = true; });
    this.resize();
  }

  /** Matches the fog colour to the sky near the horizon. */
  private fogFromSky(tex: THREE.DataTexture) {
    const { data, width, height } = tex.image as { data: Float32Array; width: number; height: number };
    const row = Math.floor(height * 0.47);
    let r = 0, g = 0, b = 0;
    for (let x = 0; x < width; x += 4) { const i = (row * width + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; }
    const n = width / 4;
    const c = new THREE.Color(r / n, g / n, b / n);
    const max = Math.max(c.r, c.g, c.b, 1e-4);
    c.multiplyScalar(0.82 / max);
    (this.scene.fog as THREE.FogExp2).color.copy(c);
  }

  private createCsm() {
    this.csm?.remove();
    this.csm?.dispose();
    this.csm = new CSM({
      camera: this.camera, parent: this.scene, cascades: this.quality === 'ultra' ? 4 : this.quality === 'low' ? 2 : 3, mode: 'practical',
      maxFar: this.cfg.shadowFar, shadowMapSize: this.cfg.shadow, lightDirection: this.sunDir.clone().negate(),
      lightIntensity: SUN_INTENSITY, lightNear: 1, lightFar: 1200, lightMargin: 160, shadowBias: -0.00015,
    });
    this.csm.fade = true;
    const n = this.csm.lights.length;
    this.csm.lights.forEach((l, i) => {
      l.color.copy(this.sunColor);
      l.shadow.normalBias = 0.04 + i * 0.02;
      const layers = l.shadow.camera.layers;
      layers.set(0);
      layers.enable(SHADOW_ALL_LAYER);
      if (i < n - 1) layers.enable(SHADOW_NEAR_LAYER);
      if (i === 0) layers.enable(SHADOW_CLOSE_LAYER);
    });
    this.csm.updateFrustums();
  }

  /** Registers every lit material below `root` with the cascaded shadow maps (idempotent). */
  setupCsm(root: THREE.Object3D) {
    root.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(VIEWMODEL_LAYER); // world lights also light the viewmodel
      const mesh = o as THREE.Mesh;
      if (!mesh.material) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) { this.setupCsmMaterial(m); this.setupGbufferMaterial(m); }
    });
  }

  /** Gives a scene material the reflection G-buffer output (idempotent; see injectGbuffer). */
  private setupGbufferMaterial(m: THREE.Material) {
    if (this.gbufferMaterials.has(m)) return;
    this.gbufferMaterials.add(m);
    const prev = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    const standard = !!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      if (!this.compatibility) sh.fragmentShader = injectGbuffer(sh.fragmentShader, standard);
    };
    m.customProgramCacheKey = () => this.compatibility ? `${key}|gb-safe` : `${key}|gb`;
    m.needsUpdate = true;
  }

  setupCsmMaterial(m: THREE.Material) {
    if (this.csmMaterials.has(m)) return;
    const lit = (m as THREE.MeshStandardMaterial).isMeshStandardMaterial || (m as THREE.MeshLambertMaterial).isMeshLambertMaterial || (m as THREE.MeshPhongMaterial).isMeshPhongMaterial;
    if (!lit) return;
    this.csmMaterials.add(m);
    const prev = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    this.csm.setupMaterial(m);
    const hook = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); hook.call(m, sh, r); };
    m.customProgramCacheKey = () => `${key}|csm`;
    m.needsUpdate = true;
  }

  /** Cascades redrawn every frame; the farther ones are redrawn one per frame in turn. */
  private get liveCascades() { return this.quality === 'ultra' ? 2 : 1; }

  setQuality(q: Quality) {
    this.quality = q;
    this.cfg = QUALITY_PRESETS[q];
    if (this.csm) {
      this.csm.maxFar = this.cfg.shadowFar;
      this.csm.shadowMapSize = this.cfg.shadow;
      for (const l of this.csm.lights) {
        l.shadow.mapSize.set(this.cfg.shadow, this.cfg.shadow);
        l.shadow.map?.dispose();
        l.shadow.map = null as never;
      }
      this.csm.updateFrustums();
    }
    this.buildComposer();
    this.resize();
  }

  /** Upscaling, anti-aliasing and sharpening. */
  setPipeline(opts: Partial<PipelineOpts>) {
    const next = { ...this.pipe, ...opts };
    const rebuild = next.aa !== this.pipe.aa || next.ssr !== this.pipe.ssr;
    this.pipe = next;
    if (this.rcas) this.rcas.sharpness = next.sharpen;
    if (!this.compatibility && (rebuild || (next.sharpen > 0) !== !!this.rcas)) this.buildComposer();
    this.resize();
  }
  get pipeline() { return this.pipe; }

  /** Menus: render the backdrop cheaply. */
  setIdle(on: boolean) {
    if (on === this.idle) return;
    this.idle = on;
    this.resizeInternal();
  }

  get settings() { return this.cfg; }
  get qualityName() { return this.quality; }

  private buildComposer() {
    this.composerA?.dispose();
    this.composerB?.dispose();
    const safe = this.compatibility;
    const aa = safe ? 'fxaa' : this.pipe.aa, ssr = safe ? 'off' : this.pipe.ssr;
    const frameBufferType = safe ? THREE.UnsignedByteType : THREE.HalfFloatType;
    // ---- stage A: internal resolution (never resized through the composer: that would resize the canvas)
    const a = new EffectComposer(this.renderer, { frameBufferType });
    a.autoRenderToScreen = false;
    if (ssr !== 'off') { a.inputBuffer.dispose(); a.inputBuffer = gbufferTarget(); } // world + G-buffer in one draw
    a.addPass(new RenderPass(this.scene, this.camera));
    const depthTap = new DepthTap(); // keeps a world depth copy for the container outlines (AO and TAA share it)
    a.addPass(depthTap);
    // reflections go before AO, so occlusion also darkens what is reflected
    this.ssr = ssr !== 'off' ? new SSRPass(this.camera, this.scene, ssr) : null;
    if (this.ssr) { this.ssr.temporal = aa === 'taa'; a.addPass(this.ssr); }
    if (this.cfg.ao && !safe) {
      const ao = new N8AOPostPass(this.scene, this.camera, 1, 1);
      ao.configuration.aoRadius = 1.4;
      ao.configuration.distanceFalloff = 0.7;
      ao.configuration.intensity = 2.0;
      ao.configuration.gammaCorrection = false;
      ao.configuration.halfRes = this.cfg.aoHalfRes;
      ao.setQualityMode(this.cfg.aoQuality);
      a.addPass(ao);
    }
    this.worldOutput = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
    this.copyA = new CopyPass(this.worldOutput);
    a.addPass(this.copyA);
    // ---- stage B: screen resolution
    const b = new EffectComposer(this.renderer, { frameBufferType, multisampling: aa === 'taa' ? this.cfg.msaa : 0 });
    this.taa = aa === 'taa' ? new TAAUPass(this.camera, depthTap) : null;
    this.upscalePass = this.taa ?? new UpscalePass();
    b.addPass(this.upscalePass);
    this.highlightPass = new HighlightPass(this.camera, depthTap);
    b.addPass(this.highlightPass); // outlines go under the viewmodel and through bloom and tone mapping
    b.addPass(new ViewmodelPass(this.scene, this.camera));
    const effects: any[] = [];
    if (this.cfg.bloom && !safe) effects.push(new BloomEffect({ intensity: 0.35, luminanceThreshold: 1.1, luminanceSmoothing: 0.25, mipmapBlur: true, radius: 0.7 }));
    effects.push(new HueSaturationEffect({ saturation: 0.04 }));
    effects.push(new BrightnessContrastEffect({ contrast: 0.07 }));
    effects.push(this.toneMapping);
    effects.push(this.vignette);
    b.addPass(new EffectPass(this.camera, ...effects));
    if (aa === 'smaa') b.addPass(new EffectPass(this.camera, new SMAAEffect({ preset: SMAAPreset.HIGH })));
    if (aa === 'fxaa') b.addPass(new EffectPass(this.camera, new FXAAEffect()));
    this.rcas = !safe && this.pipe.sharpen > 0 ? new RCASEffect(this.pipe.sharpen) : null;
    if (this.rcas) b.addPass(new EffectPass(this.camera, this.rcas));
    this.composerA = a;
    this.composerB = b;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    // the canvas runs at display resolution; supersampling / upscaling happen in stage A
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composerB?.setSize(w, h);
    this.resizeInternal();
  }

  /** Stage A resolution = screen × preset pixel ratio × upscaling scale (× 0.5 behind menus), capped at 2× display. */
  private resizeInternal() {
    if (!this.composerA) return;
    const db = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const scale = this.internalScale() * (this.idle ? 0.5 : 1);
    const iw = Math.max(1, Math.round(db.x * scale)), ih = Math.max(1, Math.round(db.y * scale));
    this.internalSize.set(iw, ih);
    this.composerA.inputBuffer.setSize(iw, ih);
    this.composerA.outputBuffer.setSize(iw, ih);
    // the composer's stable depth copy (read by AO and TAA) is not one of its public buffers; it must match too
    (this.composerA as unknown as { depthRenderTarget: THREE.WebGLRenderTarget | null }).depthRenderTarget?.setSize(iw, ih);
    for (const pass of this.composerA.passes) pass.setSize(iw, ih);
    this.upscalePass.setSource(this.copyA.texture, iw, ih);
    this.taa?.reset();
  }

  private internalScale() { return Math.min(2 / Math.min(window.devicePixelRatio, 2), this.cfg.pixelRatio * UPSCALE_SCALE[this.pipe.upscale]); }

  /** In-game internal (stage A) and output resolution, for the settings screen (menus render at half of it). */
  get resolution() {
    const o = this.renderer.getDrawingBufferSize(new THREE.Vector2()), k = this.internalScale();
    return { internal: new THREE.Vector2(Math.max(1, Math.round(o.x * k)), Math.max(1, Math.round(o.y * k))), output: o };
  }

  /** Updates the shadow cascades for the current camera (call once per frame before render). */
  followShadow(_center?: THREE.Vector3) {
    if (!this.csm) return;
    this.camera.updateMatrixWorld();
    if (Math.abs(this.camera.fov - this.lastFov) > 0.25 || this.camera.aspect !== this.lastAspect) {
      this.lastFov = this.camera.fov;
      this.lastAspect = this.camera.aspect;
      this.csm.updateFrustums();
    }
    this.csm.update();
    this.frame++;
    // one far cascade per frame: spreads the shadow draw calls evenly instead of a heavy frame every other frame
    const live = this.liveCascades, rest = this.csm.lights.length - live;
    this.csm.lights.forEach((l, i) => {
      l.shadow.autoUpdate = i < live;
      if (i >= live && this.frame % rest === i - live) l.shadow.needsUpdate = true;
    });
  }
  private frame = 0;

  /** Objects hidden beyond a distance from the camera (small props, grass, tree chunks). */
  cullables: { obj: THREE.Object3D; center: THREE.Vector3; radius: number; max: number }[] = [];
  registerCullables(root: THREE.Object3D) {
    root.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (!m.isInstancedMesh || !m.boundingSphere) return;
      const isGrass = m.parent?.name === 'grass';
      const isProp = m.name.startsWith('prop:');
      // indoor furniture is only glimpsed through windows from afar
      const max = isGrass ? 75 : isProp ? (m.userData.indoor ? 70 : 130) : 520;
      this.cullables.push({ obj: m, center: m.boundingSphere.center.clone(), radius: m.boundingSphere.radius, max });
    });
  }
  private applyCulling() {
    const c = this.camera.position;
    for (const e of this.cullables) e.obj.visible = e.center.distanceTo(c) - e.radius < e.max;
  }

  /** Startup-only: inspect the world, not the separately rendered gun or HTML HUD. */
  private worldIsBlank() {
    const renderer = this.renderer;
    if (renderer.getContext().isContextLost()) return false;
    const target = new THREE.WebGLRenderTarget(8, 8, { depthBuffer: false });
    const copy = new CopyPass(target, false);
    const previous = renderer.getRenderTarget();
    try {
      copy.render(renderer, this.worldOutput, null);
      const pixels = new Uint8Array(8 * 8 * 4);
      renderer.readRenderTargetPixels(target, 0, 0, 8, 8, pixels);
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 2) return false;
      }
      return true;
    } catch {
      return false; // An unavailable readback is not evidence of a black frame.
    } finally {
      renderer.setRenderTarget(previous);
      copy.dispose();
    }
  }

  private setCompatibility(enabled: boolean) {
    this.compatibility = enabled;
    this.scene.traverse(object => {
      const material = (object as THREE.Mesh).material;
      for (const item of Array.isArray(material) ? material : material ? [material] : []) item.needsUpdate = true;
    });
    this.buildComposer();
    this.resize();
  }

  render(dt: number) {
    this.applyCulling();
    if (this.csm) this.setupCsm(this.scene); // newly spawned objects (enemies, weapons, decals)
    const taa = this.taa;
    if (taa) {
      // sub-pixel jitter for the world only; the viewmodel (stage B) stays steady
      const [jx, jy] = taa.jitterOffset();
      const { x: iw, y: ih } = this.internalSize;
      this.camera.setViewOffset(iw, ih, jx, jy, iw, ih);
    }
    try {
      this.composerA.render(dt);
    } finally {
      if (taa) this.camera.clearViewOffset();
    }
    if (taa) taa.endFrame();
    if (!this.compatibility && this.recoverBlankWorld && this.skyHdr && this.remainingWorldChecks > 0) {
      if (!this.worldIsBlank()) this.remainingWorldChecks = 0;
      else {
        this.remainingWorldChecks--;
        this.blankWorldFrames++;
        if (this.blankWorldFrames === 2) {
          this.setCompatibility(true);
          this.composerA.render(dt);
          if (this.worldIsBlank()) {
            // A driver reset or genuinely unlit scene is not fixed by overriding saved settings.
            this.setCompatibility(false);
            this.composerA.render(dt);
          } else console.warn('Black world frame recovery: using compatible graphics for this launch.');
        }
      }
    }
    this.highlightPass.items = this.idle ? [] : this.highlights;
    this.composerB.render(dt);
  }
}

/**
 * The sky as a camera-centred dome instead of scene.background: three.js draws the background with an internal
 * shader that cannot write the reflection G-buffer, and WebGL rejects that draw into the two-attachment target.
 * Refraction mapping with ratio 1 looks straight along the view ray, so the dome shows the HDR exactly as the
 * background did. It writes no depth, so depth-based passes still read the sky as infinitely far.
 */
function skyDome(hdr: THREE.Texture) {
  const tex = hdr.clone();
  tex.mapping = THREE.EquirectangularRefractionMapping;
  const mat = new THREE.MeshBasicMaterial({ envMap: tex, refractionRatio: 1, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), mat);
  dome.name = 'sky';
  dome.renderOrder = -1e6;
  dome.frustumCulled = false;
  dome.raycast = () => {};
  dome.onBeforeRender = (_r, _s, cam) => { dome.position.copy(cam.position); dome.updateMatrixWorld(); };
  return dome;
}

/** Finds the brightest region of an equirectangular HDR to align the directional light with the painted sun. */
function findSunDirection(tex: THREE.DataTexture): THREE.Vector3 {
  const { data, width, height } = tex.image as { data: Float32Array; width: number; height: number };
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      if (l > best) { best = l; bx = x; by = y; }
    }
  }
  const u = (bx + 0.5) / width;
  const v = tex.flipY ? 1 - (by + 0.5) / height : (by + 0.5) / height;
  const elev = Math.max(0.35, (v - 0.5) * Math.PI); // keep shadows readable
  const az = (u - 0.5) * Math.PI * 2;
  return new THREE.Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
}
