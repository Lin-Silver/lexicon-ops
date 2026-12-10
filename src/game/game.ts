import * as THREE from 'three';
import { Renderer, DEFAULT_PIPELINE } from '../render/renderer';
import { setMaxAnisotropy, texturesReady, setTextureQuality } from '../render/materials';
import { loadProp } from '../render/assets';
import { loadBlenderModels } from '../render/blender';
import { Effects } from '../render/effects';
import { Input } from '../core/input';
import { audio } from '../core/audio';
import { mulberry32, pick, randInt, uid } from '../core/rng';
import { buildHarbor, type MapData, type LootSpot } from '../world/harbor';
import { buildBootcamp, type BootcampMap } from '../world/bootcamp';
import { TUTORIAL_STEPS, TUTORIAL_REWARD, type TutorialRun } from './tutorial';
import { Nav } from '../world/nav';
import { Player } from '../player/player';
import { WeaponSystem, reserveFor, magSize } from '../player/weapons';
import { Ballistics, type Hittable } from '../combat/ballistics';
import { resolveHit, type HitZone } from '../combat/damage';
import { rayCapsule, raySphere } from '../combat/hitbox';
import { Enemy, setAIDifficulty, type Actor, type AIContext, type Loadout } from '../ai/enemy';
import type { Faction } from '../ai/soldier';
import { rollLoot, rollVocab, revealTime, PROFILES, type ContainerType } from '../items/loot';
import { newGrid, autoPlace, removeItem, type Grid } from '../items/grid';
import { makeInst, instValue } from '../items/items';
import { getDef, pools, spellTarget } from '../data/lexicon';
import type { ItemInst, Tier } from '../data/types';
import { ammoFor } from '../data/gear';
import { store, notify, toast, radio, type LootView, type RaidResult, type InteractPrompt, type TutorialHud, type RaidMode } from './store';
import { carriedGrids, saveProfile, newProfile, scratchProfile, type Profile, VAULT_SIZES } from './profile';
import { disposeRig } from '../render/merge';
import { FOCUS, meshProxy, skinnedProxy, type Highlight } from '../render/highlight';
import { spellingHint, clozeTarget } from '../learning/spelling';
import { review } from '../learning/srs';
import { speak } from '../learning/tts';

export interface ContainerState {
  id: string;
  title: string;
  type: ContainerType | 'body';
  pos: THREE.Vector3;
  zone: string;
  grid: Grid;
  revealed: number;
  locked: boolean;
  lockoutUntil: number;
  opened: boolean;
  tier: Tier; // lock difficulty
  proxy?: THREE.Object3D; // outline shape
}

interface Contract { id: string; en: string; zh: string; reward: number; check: (g: Game, extracted: boolean) => boolean; done: boolean }

const RAID_TIME = 25 * 60;
const INTERACT_DIST = 2.3;
/** Guards per Normal/Classified raid (plus one more in Classified, plus the Headmaster when he shows up). */
const GUARDS: [number, number] = [4, 7];
/** Chance that the Headmaster (the boss, who carries the Archive keycard) is on the map. */
export const BOSS_CHANCE: Record<RaidMode, number> = { normal: 0.15, classified: 0.25, topSecret: 1 };
/** Searchable containers closer than this are outlined (the one you aim at always is). */
const HIGHLIGHT_DIST = 8;

/** A loaded map with its navigation mesh and map-screen image. */
interface World { map: MapData; nav: Nav; mapImage: string }

export class Game {
  r: Renderer;
  input: Input;
  map!: MapData;
  nav!: Nav;
  fx!: Effects;
  ballistics!: Ballistics;
  player!: Player;
  weapons!: WeaponSystem;
  enemies: Enemy[] = [];
  containers = new Map<string, ContainerState>();
  profile!: Profile;
  running = false;
  time = 0;
  timeLeft = RAID_TIME;
  kills = 0;
  classified = false;
  raidMode: RaidMode = 'normal';
  /** Top Secret: rival squads that have inserted so far. */
  private rivalsSpawned = 0;
  towerUnlocked = false;
  safesUnlocked = 0;
  zonesOpened = new Set<string>();
  private noises: AIContext['noises'] = [];
  private enemyGroup = new THREE.Group();
  private keycardMesh: THREE.Mesh | null = null;
  private radioTimers: ReturnType<typeof setTimeout>[] = [];
  private keycardCode = '';
  private extractProgress = 0;
  private extractId = '';
  private hudT = 0;
  private hitAt = 0; private headAt = 0; private killAt = 0; private hurtAt = 0;
  private healing: { t: number; total: number; grid: Grid; item: ItemInst } | null = null;
  private contracts: Contract[] = [];
  private radioFlags = new Set<string>();
  private spawnUsed = 0;
  private startTime = 0;
  extractedVia = '';
  mapImage = '';
  private markers = new THREE.Group();
  private interiorLights: THREE.PointLight[] = [];
  /** Dev/testing switch: simulate without drawing frames. */
  renderEnabled = true;
  /** 'tutorial' while the Boot Camp runs (its own map, a borrowed training kit, no timer). */
  mode: 'raid' | 'tutorial' = 'raid';
  tutorial: TutorialRun | null = null;
  private harbor!: World;
  private camp: (World & { map: BootcampMap }) | null = null;
  private realProfile: Profile | null = null;
  private beacon = new THREE.Group();

  constructor(canvas: HTMLCanvasElement) {
    this.r = new Renderer(canvas);
    this.input = new Input(canvas);
    setMaxAnisotropy(this.r.renderer.capabilities.getMaxAnisotropy());
  }

  async init(onProgress: (p: number, label: string) => void) {
    onProgress(0.02, 'Loading sky…');
    this.r.setQuality(store.profile?.settings.quality ?? 'high');
    this.applyPipeline();
    await this.r.loadSky('/assets/hdri/sky.hdr');
    await Promise.all([...['service_pistol', 'bolt_action_rifle_7_62'].map(loadProp), loadBlenderModels()]);
    setTextureQuality(['high', 'ultra'].includes(this.r.qualityName));
    onProgress(0.1, 'Building Harbor Academy…');
    this.map = await buildHarbor((p, l) => onProgress(0.1 + p * 0.6, `Loading ${l}`), this.r.settings.vegetation);
    this.r.scene.add(this.map.root, this.enemyGroup, this.markers);
    this.r.registerCullables(this.map.root);
    onProgress(0.75, 'Generating navigation mesh…');
    await new Promise((res) => setTimeout(res, 20));
    const doorGeos = this.map.doors.map((d) => {
      const g = new THREE.BoxGeometry(d.box.max.x - d.box.min.x, d.box.max.y - d.box.min.y, d.box.max.z - d.box.min.z).toNonIndexed();
      g.translate(...d.box.getCenter(new THREE.Vector3()).toArray());
      return g;
    });
    this.nav = await Nav.build([...this.map.navGeos, ...doorGeos], new THREE.Box3(new THREE.Vector3(-200, -6, -175), new THREE.Vector3(195, 40, 150)));
    onProgress(0.9, 'Compiling shaders…');
    this.fx = new Effects(this.r.scene);
    this.ballistics = new Ballistics(this.map.collision, this.fx);
    this.player = new Player(this.map.collision, this.map.doors);
    this.r.scene.add(this.r.camera);
    this.weapons = new WeaponSystem(this.r.camera, () => this.profile.equip as never, () => carriedGrids(this.profile).filter((g) => g !== this.profile.vault));
    await texturesReady();
    this.mapImage = this.renderMapImage();
    this.harbor = { map: this.map, nav: this.nav, mapImage: this.mapImage };
    this.buildExtractionMarkers();
    this.buildBeacon();
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xfff1dc, 0, 14, 1.0);
      this.interiorLights.push(l);
      this.r.scene.add(l);
    }
    this.r.camera.position.set(-20, 30, 60);
    this.r.camera.lookAt(-60, 0, -40);
    this.r.renderer.compile(this.r.scene, this.r.camera);
    onProgress(1, 'Ready');
  }

  /** Area the map screen shows (the map image is rendered for exactly this square). */
  get mapView() { return this.map.view ?? { cx: -5, cz: -5, half: 210, name: 'HARBOR ACADEMY', cn: '海港学院' }; }

  /** Renders a top-down orthographic snapshot of the map for the map screen. */
  private renderMapImage(): string {
    const { cx, cz, half } = this.mapView;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 400);
    cam.position.set(cx, 200, cz);
    cam.up.set(0, 0, -1);
    cam.lookAt(cx, 0, cz);
    // render targets receive linear HDR colour, so read floats and tone-map / gamma-encode on the CPU
    const rt = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.FloatType });
    const ren = this.r.renderer;
    const prevFog = this.r.scene.fog;
    this.r.scene.fog = null;
    // seen straight down the sea mirrors the bright sky; draw it as flat deep water on the map
    const water = this.map.root.getObjectByName('water') as THREE.Mesh | undefined;
    const waterMat = water?.material;
    if (water) water.material = new THREE.MeshBasicMaterial({ color: 0x0d3550 });
    ren.setRenderTarget(rt);
    ren.render(this.r.scene, cam);
    ren.setRenderTarget(null);
    if (water) { (water.material as THREE.Material).dispose(); water.material = waterMat!; }
    this.r.scene.fog = prevFog;
    const px = new Float32Array(1024 * 1024 * 4);
    ren.readRenderTargetPixels(rt, 0, 0, 1024, 1024, px);
    rt.dispose();
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(1024, 1024);
    const tm = (v: number) => Math.round(255 * Math.pow(Math.min(1, Math.max(0, v * 0.95) / (1 + Math.max(0, v * 0.95))), 1 / 2.2));
    for (let y = 0; y < 1024; y++)
      for (let x = 0; x < 1024; x++) {
        const s = ((1023 - y) * 1024 + x) * 4, d = (y * 1024 + x) * 4;
        // slight saturation boost so lawns read green rather than beige from straight above
        const l = px[s] * 0.2126 + px[s + 1] * 0.7152 + px[s + 2] * 0.0722;
        img.data[d] = tm(l + (px[s] - l) * 1.35); img.data[d + 1] = tm(l + (px[s + 1] - l) * 1.35); img.data[d + 2] = tm(l + (px[s + 2] - l) * 1.35); img.data[d + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.85);
  }

  /** Swaps the loaded map (Harbor <-> Boot Camp): scene, collision, navigation, markers. */
  private useWorld(w: World) {
    if (this.map === w.map) return;
    this.r.scene.remove(this.map.root);
    this.r.scene.add(w.map.root);
    this.map = w.map; this.nav = w.nav; this.mapImage = w.mapImage;
    this.player.setWorld(w.map.collision, w.map.doors);
    this.ballistics.setWorld(w.map.collision);
    for (const o of [...this.markers.children]) {
      this.markers.remove(o);
      const m = o as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.buildExtractionMarkers();
    this.proxies = new WeakMap();
  }

  /** Yellow beacon (ring, light column, bobbing chevron) that marks where a tutorial step wants you to go. */
  private buildBeacon() {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.85, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.05, 6, 40), mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 24, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.22, depthWrite: false }));
    beam.position.y = 12;
    const chev = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.5, 4), mat);
    chev.rotation.x = Math.PI;
    chev.name = 'chevron';
    this.beacon.add(ring, beam, chev);
    this.beacon.visible = false;
    this.r.scene.add(this.beacon);
  }

  private buildExtractionMarkers() {
    for (const e of this.map.extractions) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(e.radius, 0.06, 6, 48), new THREE.MeshBasicMaterial({ color: e.conditional ? 0xffb020 : 0x3cff8a, transparent: true, opacity: 0.8 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.copy(e.pos).add(new THREE.Vector3(0, 0.15, 0));
      ring.name = e.id;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 60, 8, 1, true), new THREE.MeshBasicMaterial({ color: e.conditional ? 0xffb020 : 0x3cff8a, transparent: true, opacity: 0.18, depthWrite: false }));
      beam.position.copy(e.pos).add(new THREE.Vector3(0, 30, 0));
      beam.name = e.id + ':beam';
      this.markers.add(ring, beam);
    }
  }

  // ---------------------------------------------------------------- raid lifecycle
  startRaid(profile: Profile, mode: RaidMode) {
    const classified = mode === 'classified';
    const topSecret = mode === 'topSecret';
    this.profile = profile;
    this.raidMode = mode;
    this.classified = classified;
    this.rivalsSpawned = 0;
    this.time = 0;
    this.timeLeft = RAID_TIME;
    this.kills = 0;
    this.towerUnlocked = false;
    this.safesUnlocked = 0;
    this.zonesOpened.clear();
    this.noises.length = 0;
    this.extractProgress = 0;
    this.healing = null;
    this.radioFlags.clear();
    this.extractedVia = '';
    this.fx.clear();
    this.ballistics.clear();
    for (const d of this.map.doors) { d.open = false; d.mesh.position.copy(d.box.getCenter(new THREE.Vector3())); }
    const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    const rng = mulberry32(seed);

    // loot containers
    this.containers.clear();
    for (const s of this.map.loot) this.addContainer(s, rng);
    // keycard: on the boss when he is here (and sometimes on a desk too); without him the spare card is always on the
    // desk, so the Archive can still be opened
    const tut = this.mode === 'tutorial';
    const boss = !tut && rng() < BOSS_CHANCE[mode];
    this.keycardCode = pick(rng, pools.word[4]);
    this.dropKeycard();
    if (!tut && (!boss || rng() < 0.45)) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.006, 0.055), new THREE.MeshStandardMaterial({ color: 0xd23b2a, emissive: 0x551008, roughness: 0.4 }));
      m.position.copy(this.map.keycardSpot);
      this.keycardMesh = m;
      this.r.scene.add(m);
    }

    // player spawn is chosen first so no guard starts within reach of the deploying player
    this.spawnUsed = Math.floor(rng() * this.map.spawns.length);
    const sp = this.map.spawns[this.spawnUsed];
    const SAFE_SPAWN = 40;

    // enemies
    setAIDifficulty(topSecret ? 'hard' : profile.settings.aiDifficulty);
    for (const e of this.enemies) this.removeEnemy(e);
    this.enemies = [];
    // Normal/Classified: a small garrison of GUARDS guards (plus the Headmaster now and then), nobody arrives later;
    // guards go to different zones, picked with the zone's garrison size as the weight (none in the Boot Camp).
    // Top Secret: every zone gets its full garrison plus the Headmaster, and rivals insert during the raid.
    const posts: MapData['zones'] = [];
    if (topSecret) {
      for (const z of this.map.zones) for (let i = 0; i < z.guards; i++) posts.push(z);
    } else {
      const guards = tut ? 0 : randInt(rng, GUARDS[0], GUARDS[1]) + (classified ? 1 : 0);
      const pool = this.map.zones.filter((z) => z.guards > 0 && !z.boss);
      for (let i = 0; i < guards; i++) {
        const left = pool.filter((z) => !posts.includes(z));
        const from = left.length ? left : pool;
        let r = rng() * from.reduce((s, z) => s + z.guards, 0);
        posts.push(from.find((z) => (r -= z.guards) < 0) ?? from[0]);
      }
    }
    posts.forEach((z, i) => {
      let p: THREE.Vector3 | null = null;
      for (let k = 0; k < 8 && !p; k++) {
        const c = this.nav.randomAround(z.center, z.radius * 0.8);
        if (c && c.distanceTo(sp) > SAFE_SPAWN) p = c;
      }
      if (!p) {
        const far = [...z.points].sort((a, b) => b.distanceTo(sp) - a.distanceTo(sp))[i % z.points.length];
        p = this.nav.closest(far);
      }
      if (p) this.spawnEnemy('guard', z, p, rng);
    });
    const bossZone = boss ? this.map.zones.find((z) => z.boss) : undefined;
    if (bossZone) {
      const p = this.nav.closest(new THREE.Vector3(-56, 3.7, -48)) ?? this.nav.closest(bossZone.center);
      if (p) this.spawnEnemy('boss', bossZone, p, rng);
    }

    // player
    const yaw = tut ? this.camp!.map.course.spawnYaw : Math.atan2(-(-40 - sp.x), -(-20 - sp.z));
    this.player.spawn(sp, yaw);
    this.player.speedMul = 1;
    if (store.briefingBonus.ammo) this.grantBriefingAmmo();
    if (store.briefingBonus.armor) for (const it of [profile.equip.armor, profile.equip.helmet]) if (it) it.dur = getDef(it.def).gear!.armor!.dur;
    this.weapons.reset();
    this.weapons.setKnifeSkin(profile.knifeSkin);
    if (profile.equip.primary || profile.equip.secondary) this.weapons.equipSlot(profile.equip.primary ? 'primary' : 'secondary', true);
    else this.weapons.equipMelee(true); // knife run

    this.contracts = tut ? [] : this.makeContracts(rng);
    store.contracts = this.contracts.map((c) => ({ id: c.id, en: c.en, zh: c.zh, reward: c.reward, done: false }));
    this.towerMarker(false);
    this.running = true;
    this.startTime = performance.now();
    store.loot = null; store.invOpen = false; store.mapOpen = false; store.paused = false; store.spell = null;
    store.toasts = []; store.radio = [];
    if (!tut) profile.stats.raids++;
    audio.startAmbience();
    // opening radio calls belong to this raid only (a quick restart used to play the previous raid's calls again)
    this.radioTimers.forEach(clearTimeout);
    this.radioTimers = tut ? [] : [
      setTimeout(() => radio('Lexicon team, you are on the ground. The Archive is on the second floor of Academy Hall.', '词锋小队，你们已着陆。档案室位于学院大楼二楼。'), 1500),
      setTimeout(() => (boss
        ? radio('Archive access needs a keycard. The Headmaster is on campus today, and he carries one.', '进入档案室需要门禁卡。“校长”今天在学院里，他身上带着一张。')
        : radio('Archive access needs a keycard. The Headmaster is away, but a spare card was left on a desk on the second floor of Academy Hall.', '进入档案室需要门禁卡。“校长”今天不在，但学院大楼二楼的办公桌上留着一张备用卡。')), 9000),
    ];
  }

  private grantBriefingAmmo() {
    const w = this.profile.equip.primary ?? this.profile.equip.secondary;
    if (!w) return;
    const cal = getDef(w.def).gear!.weapon!.caliber;
    const it = makeInst(ammoFor(cal, 3), { count: 60 });
    for (const g of carriedGrids(this.profile)) if (g !== this.profile.vault && autoPlace(g, it)) { toast('Briefing reward: 60 rounds L3', '简报奖励：60 发 L3 弹药'); break; }
  }

  private addContainer(s: LootSpot, rng: () => number) {
    const p = PROFILES[s.type];
    const grid = newGrid(p.grid[0], p.grid[1]);
    const items = rollLoot(s.type, rng, this.richLoot || s.zone === 'Archive');
    for (const it of items) autoPlace(grid, it);
    const tier = (s.type === 'archive' ? 5 : s.type === 'safe' ? (rng() < 0.5 ? 3 : 4) : 0) as Tier;
    this.containers.set(s.id, { id: s.id, title: `${p.label} · ${p.cn}`, type: s.type, pos: s.pos, zone: s.zone, grid, revealed: 0, locked: !!p.locked, lockoutUntil: 0, opened: false, tier, proxy: s.proxy });
  }

  /** Takes a soldier out of the world and frees its GPU resources (each raid spawns ~40 new ones). */
  private removeEnemy(e: Enemy) {
    this.enemyGroup.remove(e.rig.root);
    disposeRig(e.rig.root);
  }

  private dropKeycard() {
    const m = this.keycardMesh;
    if (!m) return;
    this.r.scene.remove(m);
    m.geometry.dispose();
    (m.material as THREE.Material).dispose();
    this.keycardMesh = null;
  }

  /** Classified and Top Secret loot leans to the rarer tiers. */
  private get richLoot() { return this.raidMode !== 'normal'; }

  private spawnEnemy(faction: Faction, zone: MapData['zones'][number] | null, pos: THREE.Vector3, rng: () => number) {
    const lo = this.makeLoadout(faction, rng);
    const e = new Enemy(`E${uid()}`, faction, zone, lo, pos, this.classified);
    e.onDamaged = (en, zn, attacker, killed) => this.onEnemyDamaged(en, zn, attacker, killed);
    if (faction === 'boss') { e.carried.push('g:key_archive', pick(rng, pools.pattern[4]), pick(rng, pools.word[5])); }
    this.enemies.push(e);
    this.enemyGroup.add(e.rig.root);
    return e;
  }

  private makeLoadout(f: Faction, rng: () => number): Loadout {
    const c = this.classified ? 1 : 0;
    const lv = (lo: number, hi: number) => Math.min(6, randInt(rng, lo, hi) + c);
    const weapon = f === 'boss' ? 'g:vigilant' : f === 'rival' ? pick(rng, ['g:eloquence', 'g:vigilant', 'g:eloquence', 'g:precision']) : pick(rng, ['g:swift', 'g:eloquence', 'g:swift', 'g:verdict']);
    const cal = getDef(weapon).gear!.weapon!.caliber;
    const ammoLv = f === 'boss' ? 5 : f === 'rival' ? lv(3, 4) : lv(2, 3);
    const armorLv = f === 'boss' ? 5 : f === 'rival' ? lv(3, 4) : lv(1, 2);
    const helmLv = f === 'boss' ? 5 : f === 'rival' ? lv(2, 4) : lv(1, 2);
    const armor = `g:armor_${armorLv}`, helmet = `g:helmet_${helmLv}`;
    return {
      weapon, ammo: ammoFor(cal, ammoLv), armor, helmet,
      armorDur: getDef(armor).gear!.armor!.dur * (0.6 + rng() * 0.4), helmetDur: getDef(helmet).gear!.armor!.dur * (0.6 + rng() * 0.4),
    };
  }

  private makeContracts(rng: () => number): Contract[] {
    const T = ['White', 'Green', 'Blue', 'Purple', 'Gold', 'Red'];
    const TZ = ['白', '绿', '蓝', '紫', '金', '红'];
    const pool: (() => Contract)[] = [
      () => { const t = randInt(rng, 2, 3), n = randInt(rng, 2, 4); return { id: 'tier', en: `Extract with at least ${n} items of ${T[t]} rarity or higher.`, zh: `带出至少 ${n} 件${TZ[t]}色或更高品质的物资。`, reward: 12000 + t * 8000 + n * 3000, done: false, check: (g, ex) => ex && g.foundItems().filter((i) => getDef(i.def).tier >= t).length >= n }; },
      () => { const n = randInt(rng, 2, 4); return { id: 'kills', en: `Neutralize ${n} hostiles.`, zh: `消灭 ${n} 名敌人。`, reward: 9000 * n, done: false, check: (g) => g.kills >= n }; },
      () => { const z = pick(rng, ['Academy Hall', 'Warehouse A', 'Warehouse B', 'Container Yard', 'Workshop', 'Barracks', 'Clinic']); return { id: 'zone', en: `Search two containers in the ${z}.`, zh: `搜索「${z}」中的两个容器。`, reward: 15000, done: false, check: (g) => g.openedIn(z) >= 2 }; },
      () => ({ id: 'safe', en: 'Crack a safe by spelling its access code.', zh: '通过拼写口令打开一个保险箱。', reward: 25000, done: false, check: (g) => g.safesUnlocked >= 1 }),
      () => ({ id: 'pattern', en: 'Extract with a sentence pattern item.', zh: '带出一件句式类物资。', reward: 30000, done: false, check: (g, ex) => ex && g.foundItems().some((i) => getDef(i.def).kind === 'pattern') }),
      () => { const e = pick(rng, this.map.extractions.filter((x) => !x.conditional)); return { id: 'via', en: `Extract via the ${e.name}.`, zh: `从「${e.cn}」撤离。`, reward: 10000, done: false, check: (g, ex) => ex && g.extractedVia === e.id }; },
      () => ({ id: 'tower', en: 'Activate the Radio Tower uplink.', zh: '激活无线电塔的通讯链路。', reward: 28000, done: false, check: (g) => g.towerUnlocked }),
    ];
    const picked: Contract[] = [];
    const order = pool.map((f) => f).sort(() => rng() - 0.5);
    for (const f of order) { const c = f(); if (!picked.some((p) => p.id === c.id)) picked.push(c); if (picked.length === 3) break; }
    return picked;
  }

  foundItems(): ItemInst[] {
    const out: ItemInst[] = [];
    const visit = (it: ItemInst) => { if (it.found) out.push(it); it.grid?.items.forEach(visit); };
    for (const it of Object.values(this.profile.equip)) if (it) visit(it);
    for (const g of [this.profile.pockets, this.profile.vault]) g.items.forEach(visit);
    return out;
  }
  openedIn(zone: string) { return [...this.containers.values()].filter((c) => c.opened && c.zone === zone).length; }

  // ---------------------------------------------------------------- per-frame
  update(dt: number) {
    dt = Math.min(dt, 0.05);
    const inp = this.input;
    if (!this.running) { this.renderIdle(dt); inp.endFrame(); return; }
    this.time += dt;
    if (!this.tutorial) this.timeLeft -= dt;
    const uiOpen = store.invOpen || store.mapOpen || store.paused || !!store.spell;
    inp.enabled = !uiOpen;

    if (!uiOpen && inp.locked) this.player.look(inp, this.profile.settings.sensitivity, this.weapons.fovMul());
    this.player.speedMul = this.weapons.melee ? this.weapons.skin.speed : 1; // knife out: lighter on your feet
    this.player.update(dt, inp, this.weapons.ads > 0.5, !!this.healing);
    this.weapons.update(dt, inp, this.player, this.ballistics, this.fx, !uiOpen && !this.healing && inp.locked);
    for (const s of this.weapons.shotEvents) this.noises.push({ pos: s.pos, radius: s.radius, t: this.time, source: 'player' });
    if (this.player.noise > 0 && Math.random() < dt * 4) this.noises.push({ pos: this.player.pos.clone(), radius: this.player.noise, t: this.time, source: 'player' });
    this.noises = this.noises.filter((n) => this.time - n.t < 1);

    // AI
    const ctx = this.aiContext();
    for (const e of this.enemies) e.update(dt, ctx);
    // distant soldiers: no shadow casting beyond 70 m, hidden beyond 320 m
    const cam = this.r.camera.position;
    for (const e of this.enemies) {
      const dd = e.pos.distanceTo(cam);
      e.rig.root.visible = dd < 320;
      const sh = dd < 70;
      if ((e.rig.root.userData.sh ?? true) !== sh) { e.rig.root.userData.sh = sh; e.rig.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = sh; }); }
    }
    this.ballistics.targets = [this.playerHittable, ...this.enemies];
    this.ballistics.update(dt);
    this.fx.update(dt);
    this.map.update(this.time);

    this.updateHealing(dt);
    this.updateInteraction();
    this.updateHighlights();
    this.updateExtraction(dt);
    this.updateLootSearch(dt);
    this.updateEvents();
    if (this.tutorial) this.updateTutorial(dt);

    // camera
    const eye = this.player.eye();
    this.r.camera.position.copy(eye);
    this.r.camera.quaternion.setFromEuler(new THREE.Euler(this.player.pitch + this.player.recoilPitch, this.player.yaw + this.player.recoilYaw, this.player.lean * -0.12, 'YXZ'));
    const baseFov = this.profile.settings.fov;
    const targetFov = baseFov * this.weapons.fovMul() * (this.player.sprinting ? 1.06 : 1);
    this.r.camera.fov += (targetFov - this.r.camera.fov) * Math.min(1, dt * 14);
    this.r.camera.updateProjectionMatrix();
    this.r.followShadow(eye);
    this.updateInteriorLights(eye);
    audio.setListener(eye, this.player.yaw);
    this.r.vignette.darkness = 0.55 + (1 - this.player.hp / this.player.maxHp) * 0.35 + Math.max(0, 1 - (performance.now() - this.hurtAt) / 400) * 0.4;
    this.r.setIdle(false);
    if (this.renderEnabled) this.r.render(dt);

    if (this.player.hp <= 0) this.endRaid(false, 'Killed in action · 阵亡');
    else if (this.timeLeft <= 0) this.endRaid(false, 'Missing in action (time ran out) · 超时失联');

    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 1 / 15; this.pushHud(); }
    if (!uiOpen && inp.wasPressed('Tab')) this.openInventory(null);
    if (inp.rawPressed('KeyM') && !store.spell && !store.invOpen) { store.mapOpen = !store.mapOpen; if (store.mapOpen) inp.unlock(); else inp.lock(); notify(); }
    if (!uiOpen && inp.wasPressed('KeyH')) this.quickHeal();
    inp.endFrame();
  }

  /** Moves the pooled interior lights to the ceiling fixtures nearest the camera. */
  updateInteriorLights(cam: THREE.Vector3) {
    const pts = this.map.lights;
    const best: { d: number; p: THREE.Vector3 }[] = [];
    for (const p of pts) {
      const d = p.distanceToSquared(cam);
      if (d > 30 * 30) continue;
      if (best.length < this.interiorLights.length) { best.push({ d, p }); best.sort((a, b) => a.d - b.d); }
      else if (d < best[best.length - 1].d) { best[best.length - 1] = { d, p }; best.sort((a, b) => a.d - b.d); }
    }
    this.interiorLights.forEach((l, i) => {
      const b = best[i];
      if (b) { l.position.copy(b.p); l.intensity = 3.2 * Math.min(1, (30 - Math.sqrt(b.d)) / 8); }
      else l.intensity = 0;
    });
  }

  /** Upscaling / anti-aliasing / sharpening / reflections from the profile settings. */
  applyPipeline() {
    const s = store.profile?.settings;
    this.r.setPipeline({
      upscale: s?.upscale ?? DEFAULT_PIPELINE.upscale, aa: s?.aa ?? DEFAULT_PIPELINE.aa,
      sharpen: s?.sharpen ?? DEFAULT_PIPELINE.sharpen, ssr: s?.ssr ?? DEFAULT_PIPELINE.ssr,
    });
  }

  private renderIdle(dt: number) {
    this.r.setIdle(true);
    // slow cinematic orbit behind the lobby UI
    const t = performance.now() / 1000;
    // slow sweep over the academy plaza with the container port behind (an arc clear of masts and cranes)
    const a = Math.PI * (0.85 + 0.22 * Math.sin(t * 0.045));
    this.r.camera.fov = 55;
    this.r.camera.updateProjectionMatrix();
    this.r.camera.position.set(Math.cos(a) * 78 - 55, 30, Math.sin(a) * 78 - 20);
    this.r.camera.lookAt(-55, 4, -20);
    this.r.followShadow(new THREE.Vector3(-55, 0, -20));
    this.map.update(t);
    this.r.vignette.darkness = 0.55;
    this.weapons.view.visible = false;
    this.r.render(dt);
  }

  private aiContext(): AIContext {
    return {
      time: this.time, collision: this.map.collision, nav: this.nav, ballistics: this.ballistics, fx: this.fx,
      actors: [this.playerActor, ...this.enemies], noises: this.noises, classified: this.classified,
      extractions: this.map.extractions.filter((e) => !e.conditional).map((e) => e.pos),
      lootTargets: () => [...this.containers.values()].filter((c) => !c.opened && !c.locked && c.type !== 'body').map((c) => ({ id: c.id, pos: c.pos })),
      onRummage: (id, e) => {
        const c = this.containers.get(id);
        if (!c || c.opened) return;
        for (let i = 0; i < 2 && c.grid.items.length; i++) { const it = c.grid.items.pop()!; e.carried.push(it.def); }
      },
      onExtract: (e) => { this.removeEnemy(e); this.enemies = this.enemies.filter((x) => x !== e); },
    };
  }

  private playerActor: Actor = (() => {
    const g = this;
    return {
      id: 'player', faction: 'player' as const,
      get alive() { return g.running && g.player.hp > 0; },
      eye: () => g.player.eye(),
      chest: () => new THREE.Vector3(g.player.pos.x, g.player.pos.y + g.player.height * 0.72, g.player.pos.z),
      get crouching() { return g.player.crouching; },
      get moving() { return g.player.moving; },
    };
  })();

  private playerHittable: Hittable = {
    id: 'player', alive: true,
    testRay: (o, d, maxDist) => {
      const p = this.player.pos, h = this.player.height;
      const head = this.player.eye().add(new THREE.Vector3(0, 0.05, 0));
      const th = raySphere(o, d, head, 0.14);
      if (th !== null && th <= maxDist) return { dist: th, zone: 'head' as HitZone };
      const tb = rayCapsule(o, d, new THREE.Vector3(p.x, p.y + h * 0.5, p.z), new THREE.Vector3(p.x, p.y + h * 0.8, p.z), 0.25);
      if (tb !== null && tb <= maxDist) return { dist: tb, zone: 'body' as HitZone };
      const tl = rayCapsule(o, d, new THREE.Vector3(p.x, p.y + 0.1, p.z), new THREE.Vector3(p.x, p.y + h * 0.48, p.z), 0.2);
      if (tl !== null && tl <= maxDist) return { dist: tl, zone: 'limb' as HitZone };
      // near miss → suppression feedback
      return null;
    },
    onHit: (dmg, pen, zone, from) => {
      const eq = this.profile.equip;
      const prot = (it?: ItemInst) => (it ? { level: getDef(it.def).gear!.armor!.level, dur: it.dur ?? 0 } : null);
      const r = resolveHit(dmg, pen, zone, prot(eq.helmet), prot(eq.armor));
      if (r.protectedBy === 'helmet' && eq.helmet) eq.helmet.dur = Math.max(0, (eq.helmet.dur ?? 0) - r.armorLoss);
      if (r.protectedBy === 'armor' && eq.armor) eq.armor.dur = Math.max(0, (eq.armor.dur ?? 0) - r.armorLoss);
      this.player.hp -= r.hp;
      this.hurtAt = performance.now();
      audio.hurt();
      // flinch
      this.player.recoilPitch += (Math.random() - 0.3) * 0.03;
      this.player.recoilYaw += (Math.random() - 0.5) * 0.04;
      void from;
      if (this.healing) { this.healing = null; toast('Healing interrupted', '治疗被打断'); }
    },
  };

  private onEnemyDamaged(e: Enemy, zone: HitZone, attacker: string, killed: boolean) {
    if (attacker === 'player') {
      this.hitAt = performance.now();
      if (zone === 'head') this.headAt = this.hitAt;
      audio.hit(zone === 'head');
    }
    if (killed) {
      if (attacker === 'player') { this.kills++; this.killAt = performance.now(); this.profile.stats.kills++; }
      if (this.tutorial) { this.tutorial.kills.push({ id: e.id, melee: this.weapons.melee }); return; }
      this.makeBody(e);
      if (e.faction === 'boss') radio('The Headmaster is down. Grab the keycard from the body.', '“校长”已被击倒，从尸体上拿走门禁卡。');
    }
  }

  private makeBody(e: Enemy) {
    const grid = newGrid(7, 7);
    const rng = mulberry32(Math.floor(Math.random() * 1e9));
    const w = makeInst(e.loadout.weapon, { ammo: e.loadout.ammo });
    w.loaded = Math.floor(magSize(w) * rng());
    autoPlace(grid, w);
    autoPlace(grid, makeInst(e.loadout.armor, { dur: Math.max(1, Math.round(e.armor.dur)) }));
    autoPlace(grid, makeInst(e.loadout.helmet, { dur: Math.max(1, Math.round(e.helmet.dur)) }));
    autoPlace(grid, makeInst(e.loadout.ammo, { count: randInt(rng, 15, 45) }));
    if (rng() < 0.4) autoPlace(grid, makeInst(pick(rng, ['g:bandage', 'g:painkiller', 'g:firstaid'])));
    for (const it of rollLoot('jacket', rng, this.richLoot)) autoPlace(grid, it);
    for (const d of e.carried) {
      const it = makeInst(d);
      if (d === 'g:key_archive') it.code = this.keycardCode;
      autoPlace(grid, it);
    }
    const id = `B${e.id}`;
    const title = e.faction === 'boss' ? 'Headmaster · 校长' : e.faction === 'rival' ? 'Rival Operative · 敌对干员' : 'Guard · 守卫';
    this.containers.set(id, { id, title, type: 'body', pos: e.pos.clone().add(new THREE.Vector3(0, 0.4, 0)), zone: e.zone?.name ?? '', grid, revealed: 0, locked: false, lockoutUntil: 0, opened: false, tier: 0, proxy: skinnedProxy(e.rig.root) });
  }

  // ---------------------------------------------------------------- interaction
  private interactTarget: { kind: 'container' | 'door' | 'terminal' | 'keycard'; id: string; prompt: InteractPrompt } | null = null;

  private updateInteraction() {
    const eye = this.player.eye();
    const dir = this.player.aimDir();
    let best: typeof this.interactTarget = null, bestScore = Infinity;
    const consider = (pos: THREE.Vector3, kind: NonNullable<typeof best>['kind'], id: string, prompt: Omit<InteractPrompt, 'key'>) => {
      const d = pos.distanceTo(eye);
      if (d > INTERACT_DIST + 0.4) return;
      const to = pos.clone().sub(eye).normalize();
      const dot = to.dot(dir);
      if (dot < 0.72 && d > 1.1) return;
      const score = d * (2 - dot);
      if (score < bestScore && this.map.collision.lineOfSight(eye, pos.clone().addScaledVector(to, -0.3))) { bestScore = score; best = { kind, id, prompt: { key: 'E', ...prompt } }; }
    };
    for (const c of this.containers.values()) {
      consider(c.pos, 'container', c.id, c.locked
        ? { verb: '拼写解锁 Unlock', name: c.title, note: this.tutorial ? '拼对单词开锁 · 拼错 2 秒后可再试' : '拼对单词开锁 · 拼错会触发警报', tone: 'lock' }
        : c.opened
          ? { verb: '打开 Open', name: c.title, note: c.revealed < c.grid.items.length ? '未搜索完 · Not fully searched' : '已搜索 · Searched', tone: 'done' }
          : { verb: c.type === 'body' ? '搜索尸体 Search' : '搜索 Search', name: c.title });
    }
    for (const d of this.map.doors) if (!d.open) consider(d.box.getCenter(new THREE.Vector3()), 'door', d.id, { verb: '刷卡开门 Open', name: 'Archive door · 档案室门', note: '需要档案室门禁卡 + 拼写口令', tone: 'lock' });
    if (!this.towerUnlocked) consider(this.map.terminal, 'terminal', 'terminal', { verb: '输入口令 Uplink', name: 'Radio uplink terminal · 无线电终端', note: '拼对口令开放无线电塔撤离点' });
    if (this.keycardMesh) consider(this.keycardMesh.position, 'keycard', 'keycard', { verb: '拾取 Pick up', name: 'ARCHIVE keycard · 档案室门禁卡' });
    this.interactTarget = best;
    if (best && this.input.wasPressed('KeyE')) this.interact(best);
  }

  private proxies = new WeakMap<THREE.Mesh, THREE.Object3D>();
  /** Outlines: searchable containers nearby glow softly, whatever you would interact with glows brightly. */
  private updateHighlights() {
    const out: Highlight[] = [];
    const eye = this.player.eye();
    const t = this.healing ? null : this.interactTarget;
    for (const c of this.containers.values()) {
      if (!c.proxy) continue;
      if (t?.kind === 'container' && t.id === c.id) { out.push({ obj: c.proxy, strength: FOCUS }); continue; }
      if (c.opened && c.revealed >= c.grid.items.length) continue; // searched through: nothing new to find
      const d = c.pos.distanceTo(eye);
      if (d < HIGHLIGHT_DIST) out.push({ obj: c.proxy, strength: 0.6 * Math.min(1, (HIGHLIGHT_DIST - d) / 2.5) });
    }
    const mesh = t?.kind === 'door' ? this.map.doors.find((d) => d.id === t.id)?.mesh : t?.kind === 'keycard' ? this.keycardMesh : null;
    if (mesh) {
      let p = this.proxies.get(mesh);
      if (!p) this.proxies.set(mesh, (p = meshProxy(mesh)));
      out.push({ obj: p, strength: FOCUS });
    }
    this.r.highlights = out;
  }

  private interact(t: NonNullable<Game['interactTarget']>) {
    if (t.kind === 'container') {
      const c = this.containers.get(t.id)!;
      if (c.locked) return this.unlockContainer(c);
      this.openInventory(c);
    } else if (t.kind === 'door') this.tryDoor(t.id);
    else if (t.kind === 'terminal') this.tryTerminal();
    else if (t.kind === 'keycard') {
      const it = makeInst('g:key_archive', { code: this.keycardCode, found: true });
      if (this.stow(it)) { this.dropKeycard(); audio.ui('pick'); toast('ARCHIVE Keycard', 'archive /ɑːkaɪv/ 档案馆', 4); }
      else toast('No space', '背包已满');
    }
  }

  /** Puts an item into pockets → rig → backpack. */
  stow(it: ItemInst): boolean {
    for (const g of carriedGrids(this.profile)) if (g !== this.profile.vault && autoPlace(g, it)) return true;
    return false;
  }

  private askSpelling(title: string, defId: string, tier: Tier, onResult: (ok: boolean) => void) {
    const d = getDef(defId);
    this.input.unlock();
    if (d.kind === 'sentence' || d.kind === 'pattern') {
      const sentence = d.kind === 'pattern' ? d.example![0] : d.name;
      const { word, masked } = clozeTarget(sentence);
      store.spell = { title, prompt: d.kind === 'pattern' ? d.example![1] : d.cn, answer: word, hint: spellingHint(word, tier), tier, sentence: masked, onResult };
    } else {
      const answer = spellTarget(d);
      store.spell = { title, prompt: d.kind === 'form' ? d.cn : d.cn, answer, hint: spellingHint(answer, tier), tier, phonetic: d.phonetic, onResult };
      speak(answer, 0.85);
    }
    notify();
  }

  /** Records a spelling attempt in the spaced-repetition deck. */
  recordSpelling(defId: string, ok: boolean) {
    this.profile.srs[defId] = review(this.profile.srs[defId], ok ? 4 : 1, Date.now());
  }

  private unlockContainer(c: ContainerState) {
    if (performance.now() < c.lockoutUntil) { toast('Lock jammed — try again shortly', '锁已卡住，请稍后再试'); audio.ui('error'); return; }
    const def = rollVocab(Math.random, 'word', c.tier);
    this.askSpelling(c.type === 'archive' ? 'ARCHIVE VAULT · 档案保险柜' : 'SAFE · 保险箱', def, c.tier, (ok) => {
      this.recordSpelling(def, ok);
      if (ok) {
        c.locked = false;
        this.safesUnlocked++;
        audio.ui('ok');
        toast('Unlocked!', `${getDef(def).name} · ${getDef(def).cn}`, c.tier);
        this.openInventory(c);
      } else if (this.tutorial) {
        c.lockoutUntil = performance.now() + 2000;
        audio.ui('error');
        toast(`Not quite: it was "${getDef(def).name}"`, '拼错了，2 秒后再试一次（会换一个词）', 1);
        this.input.lock();
      } else {
        c.lockoutUntil = performance.now() + 12000;
        audio.alarm();
        this.noises.push({ pos: c.pos.clone(), radius: 70, t: this.time, source: 'alarm' });
        radio('Alarm triggered! Hostiles are converging on your position.', '警报触发！敌人正在向你的位置集结。');
        toast(`Wrong — the answer was "${getDef(def).name}"`, '拼写错误，警报已触发', 5);
        this.input.lock();
      }
    });
  }

  private tryDoor(id: string) {
    const door = this.map.doors.find((d) => d.id === id)!;
    let card: ItemInst | undefined;
    for (const g of carriedGrids(this.profile)) { card = g.items.find((i) => i.def === door.requires); if (card) break; }
    if (!card) { toast('Keycard required', '需要档案室门禁卡'); audio.ui('error'); return; }
    const code = card.code || this.keycardCode;
    this.askSpelling('ARCHIVE ACCESS CODE · 门禁口令', code, 4, (ok) => {
      this.recordSpelling(code, ok);
      if (ok) {
        door.open = true;
        door.mesh.position.add(door.slide);
        audio.ui('ok');
        toast('Archive unlocked', '档案室已开启', 5);
        radio('You are in the Archive. Collect the rarest lexicon and get out.', '你已进入档案室。拿走最稀有的词汇，然后撤离。');
      } else {
        audio.alarm();
        this.noises.push({ pos: door.box.getCenter(new THREE.Vector3()), radius: 70, t: this.time, source: 'alarm' });
        toast(`Access denied — "${getDef(code).name}"`, '口令错误，警报已触发', 5);
      }
      this.input.lock();
    });
  }

  private tryTerminal() {
    const def = rollVocab(Math.random, 'word', 4);
    this.askSpelling('RADIO UPLINK PASSCODE · 通讯口令', def, 3, (ok) => {
      this.recordSpelling(def, ok);
      if (ok) {
        this.towerUnlocked = true;
        this.towerMarker(true);
        audio.ui('level');
        radio('Uplink established. Extraction at the Radio Tower is now available. Expect company.', '通讯链路已建立。无线电塔撤离点已开放，注意敌人来袭。');
        this.noises.push({ pos: this.map.terminal.clone(), radius: 120, t: this.time, source: 'alarm' });
      } else {
        audio.ui('error');
        toast(`Wrong passcode — "${getDef(def).name}"`, '口令错误');
      }
      this.input.lock();
    });
  }

  private towerMarker(on: boolean) {
    for (const o of this.markers.children) if (o.name.startsWith('tower')) o.visible = on;
    const screen = this.map.root.getObjectByName('uplinkScreen') as THREE.Mesh | undefined;
    if (screen) screen.material = on ? screen.userData.online : screen.userData.offline;
  }

  openInventory(c: ContainerState | null) {
    this.input.unlock();
    store.invOpen = true;
    if (c) {
      if (!c.opened) { c.opened = true; this.zonesOpened.add(c.zone); audio.ui('open'); }
      store.loot = { id: c.id, title: c.title, grid: c.grid, revealed: c.revealed, searching: c.revealed < c.grid.items.length, progress: 0 } as LootView;
    } else store.loot = null;
    notify();
  }

  /** `relock` false leaves the mouse free (Esc re-locks it on key-up: see App). */
  closeInventory(relock = true) {
    this.input.clearPressed();
    this.syncLoot();
    store.invOpen = false;
    store.loot = null;
    this.weapons.refresh();
    notify();
    if (this.running && relock) this.input.lock();
  }

  /** The open view owns the search count while it is up (moving items in and out shifts it): copy it back. */
  private syncLoot() {
    const lv = store.loot;
    const c = lv && this.containers.get(lv.id);
    if (c) c.revealed = lv.revealed;
  }

  private updateLootSearch(dt: number) {
    const lv = store.loot;
    if (!lv || !store.invOpen) return;
    const c = this.containers.get(lv.id);
    if (!c) return;
    c.revealed = lv.revealed;
    if (c.pos.distanceTo(this.player.pos.clone().setY(c.pos.y)) > 4) { this.closeInventory(); return; }
    if (c.revealed >= c.grid.items.length) { if (lv.searching) { lv.searching = false; notify(); } return; }
    const it = c.grid.items[c.revealed];
    const t = revealTime(getDef(it.def).tier) * store.briefingBonus.search;
    lv.progress += dt / t;
    if (lv.progress >= 1) {
      lv.progress = 0;
      c.revealed++;
      lv.revealed = c.revealed;
      const d = getDef(it.def);
      if (d.tier >= 4) audio.ui('level'); else audio.ui('pick');
      if (d.kind === 'word' || d.kind === 'form') speak(d.name);
      notify();
    }
  }

  // ---------------------------------------------------------------- healing
  quickHeal() {
    for (const g of carriedGrids(this.profile)) {
      if (g === this.profile.vault) continue;
      const it = [...g.items].sort((a, b) => getDef(b.def).value - getDef(a.def).value).find((i) => getDef(i.def).kind === 'med');
      if (it) return this.useMed(g, it);
    }
    toast('No medical supplies', '没有医疗物品');
  }

  useMed(g: Grid, it: ItemInst) {
    if (!this.running) return;
    if (this.player.hp >= this.player.maxHp) { toast('Health is full', '生命值已满'); return; }
    const m = getDef(it.def).gear!.med!;
    this.healing = { t: 0, total: m.time, grid: g, item: it };
    this.weapons.lowered = m.time;
    toast(`Using ${getDef(it.def).name}`, getDef(it.def).cn);
  }

  private updateHealing(dt: number) {
    if (!this.healing) return;
    this.healing.t += dt;
    this.weapons.lowered = Math.max(this.weapons.lowered, 0.1);
    if (this.healing.t >= this.healing.total) {
      const m = getDef(this.healing.item.def).gear!.med!;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + m.heal);
      removeItem(this.healing.grid, this.healing.item.uid);
      this.healing = null;
      audio.ui('ok');
    }
  }

  // ---------------------------------------------------------------- extraction & events
  private updateExtraction(dt: number) {
    let inZone: MapData['extractions'][number] | null = null;
    for (const e of this.map.extractions) {
      if (e.conditional && !this.towerUnlocked) continue;
      if (this.tutorial && !this.tutorial.exitOpen) continue;
      if (Math.hypot(this.player.pos.x - e.pos.x, this.player.pos.z - e.pos.z) < e.radius && Math.abs(this.player.pos.y - e.pos.y) < 3) inZone = e;
    }
    if (inZone) {
      if (this.extractId !== inZone.id) { this.extractId = inZone.id; this.extractProgress = 0; }
      this.extractProgress += dt / 7;
      if (this.extractProgress >= 1) { this.extractedVia = inZone.id; this.endRaid(true, inZone.name); }
    } else { this.extractProgress = 0; this.extractId = ''; }
  }

  private updateEvents() {
    if (this.raidMode === 'topSecret') {
      if (this.time > 75 && this.rivalsSpawned === 0) this.spawnRivals(2);
      if (this.time > 420 && this.rivalsSpawned === 1) this.spawnRivals(2);
    }
    if (this.timeLeft < 300 && !this.radioFlags.has('5min')) { this.radioFlags.add('5min'); radio('Five minutes remaining. Head to an extraction point now.', '剩余五分钟，立即前往撤离点。'); }
    if (this.timeLeft < 60 && !this.radioFlags.has('1min')) { this.radioFlags.add('1min'); radio('One minute left! Extract or you will be left behind.', '只剩一分钟！立即撤离，否则将被遗弃。'); }
  }

  /** Top Secret: a rival squad inserts at one of the deployment points the player did not use. */
  private spawnRivals(n: number) {
    this.rivalsSpawned++;
    const rng = mulberry32(Math.floor(Math.random() * 1e9));
    const options = this.map.spawns.filter((_, i) => i !== this.spawnUsed);
    const at = pick(rng, options);
    for (let i = 0; i < n; i++) {
      const p = this.nav.randomAround(at, 6) ?? this.nav.closest(at);
      if (p) this.spawnEnemy('rival', null, p, rng);
    }
    radio('Rival operatives have inserted. They are after the same lexicon.', '敌对干员已渗透进入，他们的目标和你一样。');
  }

  private pushHud() {
    const w = this.weapons;
    const eq = this.profile.equip;
    const carried = carriedGrids(this.profile).flatMap((g) => g.items).filter((i) => i.found).reduce((s, i) => s + instValue(i), 0);
    let interact = this.interactTarget?.prompt ?? null;
    if (this.healing) interact = null;
    const ex = this.extractProgress > 0 ? { name: this.map.extractions.find((e) => e.id === this.extractId)?.name ?? '', progress: this.extractProgress } : null;
    store.hud = {
      hp: Math.max(0, this.player.hp), maxHp: this.player.maxHp, stamina: this.player.stamina, crouched: this.player.crouching,
      weapon: w.melee ? `${w.skin.name} · ${w.skin.cn}` : w.weapon ? getDef(w.weapon.def).name : 'Unarmed', melee: w.melee, meleeHeavy: w.skin.heavyName, loaded: w.weapon?.loaded ?? 0, mag: w.weapon ? magSize(w.weapon) : 0,
      reserve: w.stats ? reserveFor(w.stats.caliber, carriedGrids(this.profile).filter((g) => g !== this.profile.vault)) : 0,
      ammoName: w.ammoName, reloading: w.reloading > 0,
      helmetDur: eq.helmet?.dur ?? 0, helmetMax: eq.helmet ? getDef(eq.helmet.def).gear!.armor!.dur : 0, helmetLv: eq.helmet ? getDef(eq.helmet.def).gear!.armor!.level : 0,
      armorDur: eq.armor?.dur ?? 0, armorMax: eq.armor ? getDef(eq.armor.def).gear!.armor!.dur : 0, armorLv: eq.armor ? getDef(eq.armor.def).gear!.armor!.level : 0,
      timeLeft: this.timeLeft, yaw: this.player.yaw, interact, extract: ex,
      hitAt: this.hitAt, headAt: this.headAt, killAt: this.killAt, hurtAt: this.hurtAt,
      healing: this.healing ? this.healing.t / this.healing.total : 0,
      ads: w.ads > 0.5, scoped: w.scoped(), carriedValue: carried,
      pos: [this.player.pos.x, this.player.pos.z], enemies: [],
    };
    for (const c of this.contracts) if (!c.done && c.id !== 'tier' && c.id !== 'pattern' && c.id !== 'via' && c.check(this, false)) {
      c.done = true;
      toast(`Contract complete: ${c.en}`, c.zh, 3);
      audio.ui('coin');
    }
    store.contracts = this.contracts.map((c) => ({ id: c.id, en: c.en, zh: c.zh, reward: c.reward, done: c.done }));
    store.tutorial = this.tutorialHud();
    notify();
  }

  // ---------------------------------------------------------------- end of raid
  endRaid(extracted: boolean, cause: string) {
    if (!this.running) return;
    if (this.mode === 'tutorial') { this.endTutorial(extracted); return; }
    this.running = false;
    this.r.highlights = [];
    this.input.unlock();
    audio.stopAmbience();
    const p = this.profile;
    const now = Date.now();
    const found = this.foundItems();
    let lost: ItemInst[] = [];
    for (const c of this.contracts) if (!c.done && c.check(this, extracted)) c.done = true;
    let reward = 0;
    if (extracted) {
      p.stats.extracts++;
      reward = this.contracts.filter((c) => c.done).reduce((s, c) => s + c.reward, 0);
      p.coins += reward;
      for (const it of found) p.collected[it.def] = (p.collected[it.def] ?? 0) + 1;
    } else {
      p.stats.deaths++;
      const all: ItemInst[] = [];
      const visit = (it: ItemInst) => { all.push(it); it.grid?.items.forEach(visit); };
      for (const it of Object.values(p.equip)) if (it) visit(it);
      p.pockets.items.forEach(visit);
      lost = all;
      // lost vocabulary goes into the mistake book
      for (const it of all) {
        const d = getDef(it.def);
        if (['word', 'form', 'sentence', 'pattern'].includes(d.kind)) {
          const c = review(p.srs[it.def], 2, now);
          c.lost = (p.srs[it.def]?.lost ?? 0) + 1;
          p.srs[it.def] = c;
        }
      }
      p.equip = {};
      p.pockets.items = [];
      for (const it of p.vault.items) if (it.found) p.collected[it.def] = (p.collected[it.def] ?? 0) + 1;
    }
    const saved = extracted ? found : found.filter((i) => p.vault.items.includes(i));
    const value = saved.reduce((s, i) => s + instValue(i), 0);
    p.stats.bestHaul = Math.max(p.stats.bestHaul, value);
    const vocab = saved.filter((i) => ['word', 'form', 'sentence', 'pattern'].includes(getDef(i.def).kind)).map((i) => i.def);
    const result: RaidResult = {
      extracted, extractName: extracted ? cause : undefined, cause: extracted ? undefined : cause,
      kills: this.kills, duration: (performance.now() - this.startTime) / 1000,
      items: saved, lost, value, newWords: [...new Set(vocab)].slice(0, 12),
    };
    (result as any).contracts = this.contracts.map((c) => ({ en: c.en, zh: c.zh, reward: c.reward, done: c.done }));
    (result as any).reward = reward;
    // clear "found" flags now that the haul is settled
    const clear = (it: ItemInst) => { delete it.found; it.grid?.items.forEach(clear); };
    for (const it of Object.values(p.equip)) if (it) clear(it);
    p.pockets.items.forEach(clear); p.vault.items.forEach(clear);
    store.result = result;
    store.invOpen = false; store.loot = null; store.mapOpen = false; store.paused = false; store.spell = null;
    store.briefingBonus = { ammo: false, armor: false, value: 0, search: 1 };
    store.screen = 'result';
    this.radioTimers.forEach(clearTimeout);
    saveProfile(p);
    notify();
  }

  // ---------------------------------------------------------------- Boot Camp tutorial
  /** Builds the training ground the first time, then runs the course with a borrowed training kit. */
  async startTutorial(profile: Profile) {
    if (!this.camp) {
      const map = await buildBootcamp();
      this.r.registerCullables(map.root);
      const nav = await Nav.build(map.navGeos, new THREE.Box3(new THREE.Vector3(-50, -2, -34), new THREE.Vector3(50, 10, 34)));
      this.camp = { map, nav, mapImage: '' };
      this.useWorld(this.camp);
      await texturesReady();
      this.camp.mapImage = this.mapImage = this.renderMapImage();
    } else this.useWorld(this.camp);
    // the course is run with a fresh starter kit; the real profile (and its stash) is not touched
    const kit = newProfile();
    kit.settings = profile.settings;
    kit.knifeSkin = profile.knifeSkin;
    kit.srs = profile.srs;
    scratchProfile(kit);
    this.realProfile = profile;
    store.profile = kit;
    this.mode = 'tutorial';
    const course = this.camp.map.course;
    this.tutorial = { course, step: -1, stepT: 0, flags: new Set(), sprintT: 0, kills: [], rangeIds: [], meleeId: '', crateStart: 0, done: TUTORIAL_STEPS.map(() => false), exitOpen: false };
    this.startRaid(kit, 'normal');
    // fixed contents: the lesson crate shows every kind of find, the safe holds a prize for the vault
    const rng = mulberry32(7);
    const fill = (id: string, defs: string[]) => {
      const c = this.containers.get(id)!;
      c.grid.items = [];
      for (const d of defs) autoPlace(c.grid, makeInst(d, getDef(d).stack ? { count: 30 } : {}));
    };
    fill(course.crate, [pick(rng, pools.word[4]), pick(rng, pools.word[2]), pick(rng, pools.word[1]), pick(rng, pools.word[0]), 'g:ammo_9mm_2']);
    fill(course.extra[0], ['g:ammo_9mm_2', pick(rng, pools.word[1]), pick(rng, pools.form[1])]);
    fill(course.extra[1], ['g:bandage', 'g:painkiller', pick(rng, pools.word[0])]);
    fill(course.safe, [pick(rng, pools.word[5]), pick(rng, pools.pattern[3])]);
    this.containers.get(course.safe)!.tier = 0;
    this.tutorial.crateStart = this.containers.get(course.crate)!.grid.items.length;
    // training dummies: real soldiers that stand still and never fight back
    for (const t of course.targets) this.tutorial.rangeIds.push(this.spawnDummy(t.pos, t.yaw).id);
    this.tutorial.meleeId = this.spawnDummy(course.melee.pos, course.melee.yaw).id;
    this.setExitMarker(false);
    this.nextTutorialStep();
    radio('Welcome to Boot Camp. Follow the yellow beacon. Every drill takes less than a minute.', '欢迎来到新兵训练场。跟着黄色信标走，每项训练不到一分钟。');
  }

  private spawnDummy(pos: THREE.Vector3, yaw: number) {
    const e = this.spawnEnemy('guard', null, pos.clone(), mulberry32(1));
    e.dummy = true;
    e.yaw = yaw;
    e.armor.dur = 0; e.helmet.dur = 0;
    return e;
  }

  private setExitMarker(on: boolean) {
    for (const o of this.markers.children) if (o.name.startsWith('bootcamp')) o.visible = on;
  }

  /** Flash the screen red as if hit (the healing drill). */
  hurtFlash() { this.hurtAt = performance.now(); audio.hurt(); }

  private nextTutorialStep() {
    const r = this.tutorial!;
    if (r.step >= 0) { r.done[r.step] = true; audio.ui('ok'); }
    r.step++;
    r.stepT = 0;
    const s = TUTORIAL_STEPS[r.step];
    if (!s) return;
    s.enter?.(this, r);
    if (r.exitOpen) this.setExitMarker(true);
  }

  private updateTutorial(dt: number) {
    const r = this.tutorial!;
    r.stepT += dt;
    if (this.player.sprinting) r.sprintT += dt;
    // the melee dummy only goes down to the knife: shot down, it stands up again
    const md = this.enemies.find((e) => e.id === r.meleeId);
    if (md && !md.alive && !r.kills.some((k) => k.id === md.id && k.melee) && md.deathTime > 1.5) {
      this.removeEnemy(md);
      this.enemies = this.enemies.filter((e) => e !== md);
      const c = r.course.melee;
      r.meleeId = this.spawnDummy(c.pos, c.yaw).id;
      toast('Use the knife', '这个假人要用刀从背后放倒');
    }
    const s = TUTORIAL_STEPS[r.step];
    // checked every frame (they note quick actions such as a short look at the map), advanced after a beat
    if (s && s.check(this, r) && r.stepT > 0.4) this.nextTutorialStep();
    // beacon
    const cur = TUTORIAL_STEPS[r.step];
    const at = cur?.where?.(r.course, r, this) ?? null;
    this.beacon.visible = !!at;
    if (at) {
      this.beacon.position.set(at.x, at.y > 0.5 ? at.y - 0.6 : 0, at.z);
      const chev = this.beacon.getObjectByName('chevron')!;
      chev.position.y = 2.6 + Math.sin(this.time * 3) * 0.18;
      chev.rotation.y = this.time * 1.5;
    }
  }

  /** HUD state of the course (pushed with the rest of the HUD). */
  tutorialHud(): TutorialHud | null {
    const r = this.tutorial;
    if (!r) return null;
    const s = TUTORIAL_STEPS[r.step];
    return {
      step: r.step, total: TUTORIAL_STEPS.length, en: s?.en ?? '', zh: s?.zh ?? '', text: s?.text ?? '', progress: s?.progress?.(this, r) ?? '',
      steps: TUTORIAL_STEPS.map((x, i) => ({ zh: x.zh, done: r.done[i] })),
    };
  }

  private endTutorial(completed: boolean) {
    this.running = false;
    this.r.highlights = [];
    this.input.unlock();
    audio.stopAmbience();
    this.radioTimers.forEach(clearTimeout);
    for (const e of this.enemies) this.removeEnemy(e);
    this.enemies = [];
    this.beacon.visible = false;
    const r = this.tutorial!;
    if (completed) r.done[r.step] = true;
    const real = this.realProfile!;
    const first = completed && !real.tutorialDone;
    if (completed) real.tutorialDone = true;
    if (first) { real.coins += TUTORIAL_REWARD; real.stats.earned += TUTORIAL_REWARD; }
    this.realProfile = null;
    this.profile = real;
    store.profile = real;
    this.mode = 'raid';
    this.tutorial = null;
    store.tutorial = null;
    this.fx.clear();
    this.ballistics.clear();
    this.useWorld(this.harbor);
    const result: RaidResult = {
      extracted: completed, extractName: completed ? 'Boot Camp · 新兵训练场' : undefined, cause: completed ? undefined : 'Left the training · 退出训练',
      kills: this.kills, duration: (performance.now() - this.startTime) / 1000, items: [], lost: [], value: 0, newWords: [],
    };
    (result as any).contracts = TUTORIAL_STEPS.map((s, i) => ({ en: s.en, zh: s.zh, reward: 0, done: r.done[i] }));
    (result as any).reward = first ? TUTORIAL_REWARD : 0;
    (result as any).tutorial = true;
    store.result = result;
    store.invOpen = false; store.loot = null; store.mapOpen = false; store.paused = false; store.spell = null;
    store.screen = 'result';
    saveProfile(real);
    notify();
  }

  /** Vault grid matches the purchased level. */
  static syncVault(p: Profile) {
    const [w, h] = VAULT_SIZES[p.vaultLevel];
    p.vault.w = w; p.vault.h = h;
  }
}
